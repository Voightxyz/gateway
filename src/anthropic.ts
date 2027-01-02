import { readUsage } from './usage.js'
import { createSseRewriter, type StreamStats } from './sse.js'
import { finalToolArgs, type ToolRepairOptions } from './repair.js'

/**
 * Anthropic Messages format ↔ OpenAI Chat Completions. Pure: no I/O.
 *
 * The gateway speaks OpenAI to every upstream. A caller that speaks Anthropic
 * (Claude Code, the Anthropic SDKs) is translated on the way in, and the
 * answer is translated back, streaming and tool calls included. Token counts
 * come from the upstream's own OpenAI usage block, untouched.
 *
 * Not translated (dropped on the way in): thinking blocks and the `thinking`
 * setting, metadata, top_k, server tools (web search, code execution...) and
 * any other Anthropic-only field. `cache_control` is dropped too unless
 * `keepCacheControl` is set: then each marked system, text or tool-result
 * block keeps an `{ "type": "ephemeral" }` marker on its OpenAI text part (at
 * most 4, the last ones), for upstreams that read it (Alibaba Model Studio,
 * for example). Reasoning the upstream generates is counted in the usage but
 * not shown. Cached prompt tokens the upstream reports come back as
 * `cache_read_input_tokens`.
 */

const randomUUID = () => globalThis.crypto.randomUUID()

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)

// ---------------------------------------------------------------- errors

export type AnthropicErrorType =
  | 'invalid_request_error'
  | 'authentication_error'
  | 'billing_error'
  | 'permission_error'
  | 'not_found_error'
  | 'request_too_large'
  | 'rate_limit_error'
  | 'api_error'
  | 'overloaded_error'

/** Error type Anthropic clients expect for an HTTP status. */
export function anthropicErrorType(status: number): AnthropicErrorType {
  switch (status) {
    case 400:
      return 'invalid_request_error'
    case 401:
      return 'authentication_error'
    case 402:
      return 'billing_error'
    case 403:
      return 'permission_error'
    case 404:
      return 'not_found_error'
    case 413:
      return 'request_too_large'
    case 429:
      return 'rate_limit_error'
    case 529:
      return 'overloaded_error'
    default:
      return status >= 500 ? 'api_error' : 'invalid_request_error'
  }
}

/** `{ type: 'error', error: { type, message } }`, the Anthropic error body. */
export function anthropicError(status: number, message: string) {
  return { type: 'error' as const, error: { type: anthropicErrorType(status), message } }
}

// ---------------------------------------------------------------- request

export type TranslatedRequest = { ok: true; body: Obj } | { ok: false; message: string; param: string }

/** Options of `anthropicToOpenAI`. */
export type AnthropicTranslateOptions = {
  /** Keep `cache_control` markers as `{ type: 'ephemeral' }` on the OpenAI text parts (default: dropped). */
  keepCacheControl?: boolean
}

const CACHE_MARK = { type: 'ephemeral' }
const MAX_CACHE_MARKS = 4
const marked = (b: unknown): boolean => isObj(b) && isObj(b.cache_control)

const fail = (message: string, param: string): TranslatedRequest => ({ ok: false, message, param })

/** Text of a string or of the `text` blocks in a block list. */
function textOf(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .filter((b): b is Obj => isObj(b) && b.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text as string)
    .join('\n\n')
}

/** Anthropic image block → OpenAI image part, or null when its source is unusable. */
function imagePart(block: Obj): Obj | null {
  const src = block.source
  if (!isObj(src)) return null
  if (src.type === 'base64' && typeof src.media_type === 'string' && typeof src.data === 'string') {
    return { type: 'image_url', image_url: { url: `data:${src.media_type};base64,${src.data}` } }
  }
  if (src.type === 'url' && typeof src.url === 'string') return { type: 'image_url', image_url: { url: src.url } }
  return null
}

/** OpenAI user content: a plain string when it is only unmarked text, else the part list. */
function userContent(parts: Obj[]): string | Obj[] {
  if (parts.every((p) => p.type === 'text' && !p.cache_control)) return parts.map((p) => p.text as string).join('\n\n')
  return parts
}

/** One Anthropic message → one or more OpenAI messages (tool results become `tool` messages). */
function translateMessage(m: Obj, i: number, keepCache = false): { ok: true; out: Obj[] } | { ok: false; message: string; param: string } {
  const role = m.role
  const param = `messages[${i}]`
  if (role !== 'user' && role !== 'assistant' && role !== 'system') {
    return { ok: false, message: `messages[${i}].role must be "user" or "assistant".`, param }
  }
  if (role === 'system') return { ok: true, out: [{ role: 'system', content: textOf(m.content) }] }
  if (typeof m.content === 'string') return { ok: true, out: [{ role, content: m.content }] }
  if (!Array.isArray(m.content)) return { ok: false, message: `messages[${i}].content must be a string or a list of blocks.`, param }

  if (role === 'assistant') {
    const texts: string[] = []
    const toolCalls: Obj[] = []
    for (const b of m.content) {
      if (!isObj(b)) continue
      if (b.type === 'text' && typeof b.text === 'string') texts.push(b.text)
      else if (b.type === 'tool_use') {
        toolCalls.push({
          id: typeof b.id === 'string' ? b.id : `toolu_${randomUUID().replace(/-/g, '')}`,
          type: 'function',
          function: { name: String(b.name ?? ''), arguments: JSON.stringify(isObj(b.input) ? b.input : {}) },
        })
      }
      // thinking / redacted_thinking and server-tool blocks are not replayed.
    }
    const text = texts.join('')
    const msg: Obj = { role: 'assistant', content: text === '' && toolCalls.length > 0 ? null : text }
    if (toolCalls.length > 0) msg.tool_calls = toolCalls
    return { ok: true, out: [msg] }
  }

  // user: tool results first (OpenAI wants them right after the assistant turn), then the rest.
  const toolMsgs: Obj[] = []
  const toolImages: Obj[] = []
  const parts: Obj[] = []
  for (let j = 0; j < m.content.length; j++) {
    const b = m.content[j]
    if (!isObj(b)) continue
    const where = `messages[${i}].content[${j}]`
    if (b.type === 'text' && typeof b.text === 'string') parts.push({ type: 'text', text: b.text, ...(keepCache && marked(b) ? { cache_control: CACHE_MARK } : {}) })
    else if (b.type === 'image') {
      const p = imagePart(b)
      if (!p) return { ok: false, message: `${where}: unsupported image source.`, param: where }
      parts.push(p)
    } else if (b.type === 'tool_result') {
      const texts: string[] = []
      if (typeof b.content === 'string') texts.push(b.content)
      else if (Array.isArray(b.content)) {
        for (const c of b.content) {
          if (!isObj(c)) continue
          if (c.type === 'text' && typeof c.text === 'string') texts.push(c.text)
          else if (c.type === 'image') {
            const p = imagePart(c)
            if (p) toolImages.push(p)
          }
        }
      }
      const joined = texts.join('\n\n')
      // OpenAI tool messages have no error flag, so `is_error` survives as a
      // prefix; without it a failed tool reads as a successful (or empty) one.
      const toolText = b.is_error === true && !/^error\b/i.test(joined) ? (joined === '' ? 'Error' : `Error: ${joined}`) : joined
      toolMsgs.push({
        role: 'tool',
        tool_call_id: String(b.tool_use_id ?? ''),
        content: keepCache && marked(b) ? [{ type: 'text', text: toolText, cache_control: CACHE_MARK }] : toolText,
      })
    } else if (b.type === 'document') {
      const src = b.source
      if (isObj(src) && src.type === 'text' && typeof src.data === 'string') parts.push({ type: 'text', text: src.data })
      else return { ok: false, message: `${where}: PDF and file documents are not supported yet.`, param: where }
    } else if (b.type === 'thinking' || b.type === 'redacted_thinking') {
      continue
    } else {
      return { ok: false, message: `${where}: content block type "${String(b.type)}" is not supported.`, param: where }
    }
  }
  const out: Obj[] = [...toolMsgs]
  // Images a tool returned (a screenshot, an image file) cannot ride in a `tool` message.
  if (toolImages.length > 0) out.push({ role: 'user', content: toolImages })
  if (parts.length > 0) out.push({ role: 'user', content: userContent(parts) })
  return { ok: true, out }
}

/** Anthropic tools → OpenAI function tools. Server tools (no input_schema) are dropped. */
function translateTools(tools: unknown): Obj[] {
  if (!Array.isArray(tools)) return []
  return tools
    .filter((t): t is Obj => isObj(t) && isObj(t.input_schema) && typeof t.name === 'string')
    .map((t) => ({
      type: 'function',
      function: {
        name: t.name,
        ...(typeof t.description === 'string' ? { description: t.description } : {}),
        parameters: t.input_schema,
      },
    }))
}

/**
 * Anthropic Messages request → OpenAI Chat Completions request. Only fields
 * with an OpenAI meaning are carried over; everything else is dropped so no
 * Anthropic-only field ever reaches a source.
 */
export function anthropicToOpenAI(body: Obj, opts: AnthropicTranslateOptions = {}): TranslatedRequest {
  if (!Array.isArray(body.messages) || body.messages.length === 0) return fail('`messages` must be a non-empty array.', 'messages')

  const keepCache = opts.keepCacheControl === true
  const messages: Obj[] = []
  const system = textOf(body.system)
  if (system !== '') {
    const systemMarked = keepCache && Array.isArray(body.system) && body.system.some(marked)
    messages.push({ role: 'system', content: systemMarked ? [{ type: 'text', text: system, cache_control: CACHE_MARK }] : system })
  }
  for (let i = 0; i < body.messages.length; i++) {
    const m = body.messages[i]
    if (!isObj(m)) return fail(`messages[${i}] must be an object.`, `messages[${i}]`)
    const t = translateMessage(m, i, keepCache)
    if (!t.ok) return fail(t.message, t.param)
    for (const out of t.out) {
      if (out.role !== 'system') {
        messages.push(out)
        continue
      }
      // Mid-conversation system messages (Claude Code sends them): many open
      // models only accept a system message first. Before any turn it joins
      // the top system message; after that it goes in as a user turn.
      const text = String(out.content ?? '')
      if (text === '') continue
      if (messages.every((x) => x.role === 'system')) {
        if (messages.length === 0) messages.push({ role: 'system', content: text })
        else if (Array.isArray(messages[0].content)) {
          const part = messages[0].content[0] as Obj
          part.text = `${String(part.text)}\n\n${text}`
        } else messages[0].content = `${String(messages[0].content)}\n\n${text}`
      } else messages.push({ role: 'user', content: text })
    }
  }
  if (keepCache) capCacheMarks(messages)

  const out: Obj = { model: body.model, messages }
  if (body.max_tokens !== undefined) out.max_tokens = body.max_tokens
  if (body.stream === true) out.stream = true
  if (typeof body.temperature === 'number') out.temperature = body.temperature
  if (typeof body.top_p === 'number') out.top_p = body.top_p
  if (Array.isArray(body.stop_sequences) && body.stop_sequences.length > 0) {
    out.stop = body.stop_sequences.filter((s) => typeof s === 'string')
  }

  const tools = translateTools(body.tools)
  if (tools.length > 0) {
    out.tools = tools
    const tc = body.tool_choice
    if (isObj(tc)) {
      if (tc.type === 'auto') out.tool_choice = 'auto'
      else if (tc.type === 'any') out.tool_choice = 'required'
      else if (tc.type === 'none') out.tool_choice = 'none'
      else if (tc.type === 'tool' && typeof tc.name === 'string') out.tool_choice = { type: 'function', function: { name: tc.name } }
      if (tc.disable_parallel_tool_use === true) out.parallel_tool_calls = false
    }
  }
  return { ok: true, body: out }
}

/** At most MAX_CACHE_MARKS markers, keeping the last ones (the longest cached prefixes). */
function capCacheMarks(messages: Obj[]): void {
  const parts: Obj[] = []
  for (const m of messages) if (Array.isArray(m.content)) for (const p of m.content) if (isObj(p) && p.cache_control) parts.push(p)
  for (const p of parts.slice(0, Math.max(0, parts.length - MAX_CACHE_MARKS))) delete p.cache_control
}

// ---------------------------------------------------------------- response

export const newMessageId = () => `msg_${randomUUID().replace(/-/g, '')}`
const newToolId = () => `toolu_${randomUUID().replace(/-/g, '')}`

/** OpenAI finish_reason → Anthropic stop_reason. */
export function stopReason(finish: unknown, hasToolCalls: boolean): 'end_turn' | 'max_tokens' | 'tool_use' {
  if (finish === 'length') return 'max_tokens'
  if (finish === 'tool_calls' || finish === 'function_call' || hasToolCalls) return 'tool_use'
  return 'end_turn'
}

/** Tool arguments as a JSON object string; empty or unreadable arguments become `{}`. */
export function toolArgsJson(args: string): string {
  const trimmed = args.trim()
  if (trimmed === '') return '{}'
  try {
    const parsed: unknown = JSON.parse(trimmed)
    return isObj(parsed) ? trimmed : '{}'
  } catch {
    return '{}'
  }
}

/**
 * OpenAI usage → Anthropic usage. Anthropic counts cache reads apart from
 * `input_tokens`, so cached prompt tokens move to `cache_read_input_tokens`
 * (only when the upstream reported some).
 */
export function anthropicUsageOf(u: { promptTokens: number; completionTokens: number; cachedTokens?: number } | null | undefined): Obj {
  const prompt = u?.promptTokens ?? 0
  const cached = Math.min(prompt, u?.cachedTokens ?? 0)
  return cached > 0
    ? { input_tokens: prompt - cached, output_tokens: u?.completionTokens ?? 0, cache_read_input_tokens: cached }
    : { input_tokens: prompt, output_tokens: u?.completionTokens ?? 0 }
}

const anthropicUsage = (raw: unknown) => anthropicUsageOf(readUsage(raw))

/**
 * Non-streaming OpenAI completion → Anthropic message. Broken tool-call
 * arguments are repaired (see `ToolRepairOptions`); pass `repair` to give the
 * tool schemas, count repairs or turn it off.
 */
export function openAIToAnthropic(json: Obj, publicModel: string, id: string = newMessageId(), repair?: ToolRepairOptions): Obj {
  const choice = Array.isArray(json.choices) && isObj(json.choices[0]) ? (json.choices[0] as Obj) : {}
  const msg = isObj(choice.message) ? choice.message : {}
  const content: Obj[] = []
  const text = typeof msg.content === 'string' ? msg.content.replace(/^\s+/, '') : ''
  if (text !== '') content.push({ type: 'text', text })
  const calls = Array.isArray(msg.tool_calls) ? msg.tool_calls.filter(isObj) : []
  const truncated = choice.finish_reason === 'length'
  for (const c of calls) {
    const fn = isObj(c.function) ? c.function : {}
    const name = String(fn.name ?? '')
    content.push({
      type: 'tool_use',
      id: typeof c.id === 'string' && c.id !== '' ? c.id : newToolId(),
      name,
      input: JSON.parse(finalToolArgs(name, typeof fn.arguments === 'string' ? fn.arguments : '', repair, truncated)) as Obj,
    })
  }
  return {
    id,
    type: 'message',
    role: 'assistant',
    model: publicModel,
    content,
    stop_reason: stopReason(choice.finish_reason, calls.length > 0),
    stop_sequence: null,
    usage: anthropicUsage(json.usage),
  }
}

// ---------------------------------------------------------------- streaming

export type AnthropicStream = {
  /** Same stats as the OpenAI rewriter: token usage and generated bytes. */
  stats: StreamStats
  /** Feed decoded upstream text; returns Anthropic SSE events to forward. */
  push(text: string): string
  /** Call once when the upstream body ended. */
  flush(): string
  /** Call last. Closes the message, or sends an error event if the source stopped mid-answer. */
  end(failed: boolean): string
}

const sse = (type: string, data: unknown) => `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`

/**
 * OpenAI SSE (from the source) → Anthropic SSE events. Text streams as it
 * arrives. Tool calls are collected and sent whole at the end of the answer,
 * one block each, so arguments split across chunks (or interleaved between
 * parallel calls) always arrive as valid JSON. While the source is only
 * reasoning (nothing to show), a `ping` goes out every `pingEveryMs` so the
 * connection never looks idle. Broken tool-call arguments are repaired before
 * they go out (see `ToolRepairOptions`).
 */
export function createAnthropicStream(opts: {
  publicModel: string
  messageId?: string
  now?: () => number
  pingEveryMs?: number
  repair?: ToolRepairOptions
}): AnthropicStream {
  const rw = createSseRewriter({ publicModel: opts.publicModel, callerWantsUsage: true })
  const now = opts.now ?? Date.now
  const pingEvery = opts.pingEveryMs ?? 5000
  const id = opts.messageId ?? newMessageId()

  let started = false
  let finished = false
  let nextIndex = 0
  let openText: number | null = null
  let finish: unknown = null
  let lastEmit = now()
  const tools = new Map<number, { id: string; name: string; args: string }>()
  const toolOrder: number[] = []

  const start = (): string => {
    if (started) return ''
    started = true
    return sse('message_start', {
      type: 'message_start',
      message: { id, type: 'message', role: 'assistant', model: opts.publicModel, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 0, output_tokens: 0 } },
    })
  }

  const closeText = (): string => {
    if (openText === null) return ''
    const out = sse('content_block_stop', { type: 'content_block_stop', index: openText })
    openText = null
    return out
  }

  const close = (): string => {
    if (finished) return ''
    finished = true
    let out = start() + closeText()
    for (const k of toolOrder) {
      const t = tools.get(k)!
      if (t.id === '') t.id = newToolId()
      const index = nextIndex++
      out += sse('content_block_start', { type: 'content_block_start', index, content_block: { type: 'tool_use', id: t.id, name: t.name, input: {} } })
      const args = finalToolArgs(t.name, t.args, opts.repair, finish === 'length')
      out += sse('content_block_delta', { type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: args } })
      out += sse('content_block_stop', { type: 'content_block_stop', index })
    }
    const usage = rw.stats.usage
    out += sse('message_delta', {
      type: 'message_delta',
      delta: { stop_reason: stopReason(finish, toolOrder.length > 0), stop_sequence: null },
      usage: anthropicUsageOf(usage),
    })
    out += sse('message_stop', { type: 'message_stop' })
    return out
  }

  const handleLine = (line: string): string => {
    const body = line.trim()
    if (!body.startsWith('data:')) return ''
    const payload = body.slice(5).trim()
    if (payload === '[DONE]') return close()
    let obj: unknown
    try {
      obj = JSON.parse(payload)
    } catch {
      return ''
    }
    if (!isObj(obj) || finished) return ''
    let out = start()
    const choice = Array.isArray(obj.choices) && isObj(obj.choices[0]) ? (obj.choices[0] as Obj) : null
    if (!choice) return out
    const delta = isObj(choice.delta) ? choice.delta : {}
    // Reasoning models open their answer with blank lines; drop them before the first character.
    const text = typeof delta.content === 'string' ? (openText === null ? delta.content.replace(/^\s+/, '') : delta.content) : ''
    if (text !== '') {
      if (openText === null) {
        openText = nextIndex++
        out += sse('content_block_start', { type: 'content_block_start', index: openText, content_block: { type: 'text', text: '' } })
      }
      out += sse('content_block_delta', { type: 'content_block_delta', index: openText, delta: { type: 'text_delta', text } })
    }
    if (Array.isArray(delta.tool_calls)) {
      for (const tc of delta.tool_calls) {
        if (!isObj(tc)) continue
        const k = typeof tc.index === 'number' ? tc.index : 0
        const fn = isObj(tc.function) ? tc.function : {}
        let t = tools.get(k)
        if (!t) {
          t = { id: '', name: '', args: '' }
          tools.set(k, t)
          toolOrder.push(k)
        }
        if (typeof tc.id === 'string' && tc.id !== '' && t.id === '') t.id = tc.id
        if (typeof fn.name === 'string' && fn.name !== '' && t.name === '') t.name = fn.name
        if (typeof fn.arguments === 'string') t.args += fn.arguments
      }
    }
    if (choice.finish_reason !== null && choice.finish_reason !== undefined) finish = choice.finish_reason
    return out
  }

  const run = (lines: string): string => {
    let out = ''
    for (const line of lines.split('\n')) out += handleLine(line)
    return out
  }

  const withPing = (out: string): string => {
    const t = now()
    if (out !== '') {
      lastEmit = t
      return out
    }
    if (started && !finished && t - lastEmit >= pingEvery) {
      lastEmit = t
      return sse('ping', { type: 'ping' })
    }
    return ''
  }

  return {
    stats: rw.stats,
    push(text: string): string {
      return withPing(run(rw.push(text)))
    },
    flush(): string {
      return run(rw.flush())
    },
    end(failed: boolean): string {
      if (finished) return ''
      if (!failed && finish !== null) return close()
      // The source stopped before finishing the answer: tell the caller instead of a silent cut.
      finished = true
      return (
        start() +
        closeText() +
        sse('error', { type: 'error', error: { type: 'api_error', message: 'The model stopped before finishing its answer. Try again.' } })
      )
    },
  }
}
