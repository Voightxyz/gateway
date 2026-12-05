import { finalToolArgs, toolSchemas, type ToolRepairOptions, type ToolSchemas } from './repair.js'
import { createSseRewriter, type StreamStats } from './sse.js'
import { readUsage, type Usage } from './usage.js'

/**
 * OpenAI Responses API ↔ OpenAI Chat Completions. Pure: no I/O.
 *
 * Codex CLI and the OpenAI SDKs' `responses.create` speak the Responses API.
 * The gateway speaks Chat Completions to every upstream, so the request is
 * translated on the way in and the answer is translated back, streaming and
 * tool calls included. Token counts come from the upstream's own usage block.
 *
 * Nothing is stored, so `previous_response_id`, `item_reference` and
 * background responses are refused: send the whole conversation each time
 * (`store: false`, which is what Codex does).
 *
 * Tools: `function` tools pass through; `custom` (freeform) tools become a
 * function with one `input` string and come back as `custom_tool_call`;
 * tools grouped in a `namespace` are flattened to `<namespace>__<name>` and
 * come back with their namespace. Hosted tools (web search, file search,
 * computer use, MCP...) are dropped.
 *
 * Input items the upstream cannot use (reasoning, hosted tool calls,
 * compaction markers...) are dropped. Reasoning the upstream generates is
 * counted in the usage but not shown.
 */

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)
const hex = () => globalThis.crypto.randomUUID().replace(/-/g, '')

// ---------------------------------------------------------------- request

/** How one upstream function maps back to a tool the caller declared. */
export type ResponsesTool = { kind: 'function' | 'custom'; name: string; namespace?: string }

/** What the answer needs from the request. Pass it from `responsesToOpenAI` to the answer builders. */
export type ResponsesContext = {
  /** Upstream function name → the caller's tool. */
  tools: Record<string, ResponsesTool>
  /** Request settings echoed in the response object. */
  echo: Obj
  /** Upstream function name → its parameters schema, for repairing broken arguments. */
  schemas?: ToolSchemas
}

export type TranslatedResponsesRequest =
  | { ok: true; body: Obj; context: ResponsesContext }
  | { ok: false; message: string; param: string }

const fail = (message: string, param: string): TranslatedResponsesRequest => ({ ok: false, message, param })

const NAME_LIMIT = 64

/** Upstream function name for a caller tool (OpenAI names: letters, digits, `_`, `-`, up to 64). */
function upstreamToolName(name: string, namespace?: string): string {
  const base = (namespace ? `${namespace}__${name}` : name).replace(/[^a-zA-Z0-9_-]/g, '_')
  return base.slice(0, NAME_LIMIT) || 'tool'
}

class ToolNames {
  readonly tools: Record<string, ResponsesTool> = {}
  private readonly byCaller = new Map<string, string>()

  private key(name: string, namespace?: string) {
    return `${namespace ?? ''}\u0000${name}`
  }

  add(tool: ResponsesTool): string {
    let upstream = upstreamToolName(tool.name, tool.namespace)
    for (let n = 2; upstream in this.tools; n++) {
      const suffix = `_${n}`
      upstream = upstreamToolName(tool.name, tool.namespace).slice(0, NAME_LIMIT - suffix.length) + suffix
    }
    this.tools[upstream] = tool
    this.byCaller.set(this.key(tool.name, tool.namespace), upstream)
    return upstream
  }

  /** Name to replay a past call under (the same one the tool was declared with, when it still is). */
  upstreamFor(name: string, namespace?: string): string {
    return this.byCaller.get(this.key(name, namespace)) ?? upstreamToolName(name, namespace)
  }
}

const INPUT_PARAM = {
  type: 'object',
  properties: { input: { type: 'string', description: 'The whole input for this tool, as plain text.' } },
  required: ['input'],
}

function customDescription(t: Obj): string {
  const parts: string[] = []
  if (typeof t.description === 'string' && t.description !== '') parts.push(t.description)
  const format = isObj(t.format) ? t.format : null
  if (format && format.type === 'grammar' && typeof format.definition === 'string') {
    const syntax = typeof format.syntax === 'string' && format.syntax !== '' ? `${format.syntax} ` : ''
    parts.push(`The input must follow this ${syntax}grammar:\n${format.definition}`)
  }
  parts.push('Pass the whole input as the `input` string.')
  return parts.join('\n\n')
}

function translateTools(tools: unknown, names: ToolNames): Obj[] {
  if (!Array.isArray(tools)) return []
  const out: Obj[] = []
  const add = (t: Obj, namespace?: string) => {
    if (typeof t.name !== 'string' || t.name === '') return
    if (t.type === 'function') {
      const name = names.add({ kind: 'function', name: t.name, ...(namespace ? { namespace } : {}) })
      out.push({
        type: 'function',
        function: {
          name,
          ...(typeof t.description === 'string' ? { description: t.description } : {}),
          parameters: isObj(t.parameters) ? t.parameters : { type: 'object', properties: {} },
        },
      })
    } else if (t.type === 'custom') {
      const name = names.add({ kind: 'custom', name: t.name, ...(namespace ? { namespace } : {}) })
      out.push({ type: 'function', function: { name, description: customDescription(t), parameters: INPUT_PARAM } })
    }
  }
  for (const t of tools) {
    if (!isObj(t)) continue
    if (t.type === 'namespace' && typeof t.name === 'string' && Array.isArray(t.tools)) {
      for (const inner of t.tools) if (isObj(inner)) add(inner, t.name)
    } else add(t)
  }
  return out
}

function translateToolChoice(choice: unknown, names: ToolNames): unknown {
  if (choice === 'auto' || choice === 'none' || choice === 'required') return choice
  if (isObj(choice)) {
    if ((choice.type === 'function' || choice.type === 'custom') && typeof choice.name === 'string') {
      return { type: 'function', function: { name: names.upstreamFor(choice.name) } }
    }
    if (choice.type === 'allowed_tools') return choice.mode === 'required' ? 'required' : 'auto'
  }
  return undefined
}

/** Text of a string or of the text parts in a content list. */
function textOf(content: unknown, joiner: string): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .filter((p): p is Obj => isObj(p) && (p.type === 'input_text' || p.type === 'output_text' || p.type === 'text') && typeof p.text === 'string')
    .map((p) => p.text as string)
    .join(joiner)
}

/** Responses image part → Chat image part, or null when it has no usable URL. */
function imagePart(p: Obj): Obj | null {
  const raw = p.image_url
  const url = typeof raw === 'string' ? raw : isObj(raw) && typeof raw.url === 'string' ? raw.url : null
  if (!url) return null
  return { type: 'image_url', image_url: { url, ...(typeof p.detail === 'string' && p.detail !== 'auto' ? { detail: p.detail } : {}) } }
}

function userContent(content: unknown, where: string): { ok: true; content: string | Obj[] } | { ok: false; message: string; param: string } {
  if (typeof content === 'string') return { ok: true, content }
  if (!Array.isArray(content)) return { ok: false, message: `${where}.content must be a string or a list of parts.`, param: where }
  const parts: Obj[] = []
  for (let j = 0; j < content.length; j++) {
    const p = content[j]
    if (!isObj(p)) continue
    const at = `${where}.content[${j}]`
    if ((p.type === 'input_text' || p.type === 'text' || p.type === 'output_text') && typeof p.text === 'string') parts.push({ type: 'text', text: p.text })
    else if (p.type === 'input_image') {
      const img = imagePart(p)
      if (!img) return { ok: false, message: `${at}: send images as \`image_url\` (an https or data: URL); file ids are not supported.`, param: at }
      parts.push(img)
    } else if (p.type === 'input_file') return { ok: false, message: `${at}: input_file is not supported yet.`, param: at }
    else if (p.type === 'input_audio') return { ok: false, message: `${at}: input_audio is not supported.`, param: at }
    else return { ok: false, message: `${at}: content part type "${String(p.type)}" is not supported.`, param: at }
  }
  if (parts.every((p) => p.type === 'text')) return { ok: true, content: parts.map((p) => p.text as string).join('\n\n') }
  return { ok: true, content: parts }
}

/** A tool's output as text, plus any images it returned. */
function toolOutput(output: unknown): { text: string; images: Obj[] } {
  if (typeof output === 'string') return { text: output, images: [] }
  if (Array.isArray(output)) {
    const images: Obj[] = []
    for (const p of output) {
      if (isObj(p) && p.type === 'input_image') {
        const img = imagePart(p)
        if (img) images.push(img)
      }
    }
    return { text: textOf(output, '\n\n'), images }
  }
  if (output === undefined || output === null) return { text: '', images: [] }
  return { text: JSON.stringify(output), images: [] }
}

/**
 * Responses API request → Chat Completions request. Only fields with a Chat
 * meaning are carried over, so no Responses-only field reaches an upstream.
 */
export function responsesToOpenAI(body: Obj): TranslatedResponsesRequest {
  if (body.previous_response_id !== undefined && body.previous_response_id !== null) {
    return fail('`previous_response_id` is not supported: nothing is stored. Send the whole conversation in `input`.', 'previous_response_id')
  }
  if (body.background === true) return fail('Background responses are not supported.', 'background')

  const names = new ToolNames()
  const tools = translateTools(body.tools, names)

  const items: unknown[] | null =
    typeof body.input === 'string' ? [{ type: 'message', role: 'user', content: body.input }] : Array.isArray(body.input) ? body.input : null
  if (!items || items.length === 0) return fail('`input` must be a string or a non-empty list of items.', 'input')

  const messages: Obj[] = []
  if (typeof body.instructions === 'string' && body.instructions !== '') messages.push({ role: 'system', content: body.instructions })

  // System and developer text: many open models only accept a system message
  // first. Before any turn it joins the top system message; after that it
  // goes in as a user turn.
  const addSystem = (text: string) => {
    if (text === '') return
    if (messages.every((m) => m.role === 'system')) {
      if (messages.length === 0) messages.push({ role: 'system', content: text })
      else messages[0].content = `${String(messages[0].content)}\n\n${text}`
    } else messages.push({ role: 'user', content: text })
  }

  let assistant: Obj | null = null
  let toolImages: Obj[] = []
  const flushAssistant = () => {
    if (!assistant) return
    if (assistant.content === '' && Array.isArray(assistant.tool_calls)) assistant.content = null
    messages.push(assistant)
    assistant = null
  }
  // Images a tool returned cannot ride in a `tool` message: they follow the tool results as a user turn.
  const flushToolImages = () => {
    if (toolImages.length === 0) return
    messages.push({ role: 'user', content: toolImages })
    toolImages = []
  }
  const addToolCall = (call: Obj) => {
    flushToolImages()
    if (!assistant) assistant = { role: 'assistant', content: '' }
    const calls = Array.isArray(assistant.tool_calls) ? (assistant.tool_calls as Obj[]) : []
    calls.push(call)
    assistant.tool_calls = calls
  }

  for (let i = 0; i < items.length; i++) {
    const item = items[i]
    const where = `input[${i}]`
    if (!isObj(item)) return fail(`${where} must be an object.`, where)
    const type = item.type ?? (item.role !== undefined ? 'message' : undefined)
    const callId = () => (typeof item.call_id === 'string' && item.call_id !== '' ? item.call_id : `call_${hex()}`)
    const namespace = typeof item.namespace === 'string' && item.namespace !== '' ? item.namespace : undefined

    if (type === 'message') {
      const role = item.role
      if (role === 'assistant') {
        flushToolImages()
        if (assistant && Array.isArray(assistant.tool_calls)) flushAssistant()
        if (!assistant) assistant = { role: 'assistant', content: '' }
        assistant.content = String(assistant.content ?? '') + textOf(item.content, '')
        continue
      }
      flushAssistant()
      flushToolImages()
      if (role === 'system' || role === 'developer') {
        addSystem(textOf(item.content, '\n\n'))
        continue
      }
      if (role !== 'user') return fail(`${where}.role must be "user", "assistant", "system" or "developer".`, where)
      const c = userContent(item.content, where)
      if (!c.ok) return fail(c.message, c.param)
      if (c.content !== '' && !(Array.isArray(c.content) && c.content.length === 0)) messages.push({ role: 'user', content: c.content })
      continue
    }

    if (type === 'function_call') {
      const args = typeof item.arguments === 'string' ? item.arguments : JSON.stringify(item.arguments ?? {})
      addToolCall({ id: callId(), type: 'function', function: { name: names.upstreamFor(String(item.name ?? ''), namespace), arguments: args } })
      continue
    }
    if (type === 'custom_tool_call') {
      const input = typeof item.input === 'string' ? item.input : ''
      addToolCall({ id: callId(), type: 'function', function: { name: names.upstreamFor(String(item.name ?? ''), namespace), arguments: JSON.stringify({ input }) } })
      continue
    }
    if (type === 'local_shell_call') {
      addToolCall({ id: callId(), type: 'function', function: { name: 'local_shell', arguments: JSON.stringify(isObj(item.action) ? item.action : {}) } })
      continue
    }
    if (type === 'function_call_output' || type === 'custom_tool_call_output' || type === 'local_shell_call_output') {
      flushAssistant()
      const out = toolOutput(item.output)
      messages.push({ role: 'tool', tool_call_id: String(item.call_id ?? ''), content: out.text })
      toolImages.push(...out.images)
      continue
    }
    if (type === 'item_reference') {
      return fail(`${where}: item references need stored responses, which this gateway does not keep. Send the items themselves.`, where)
    }
    // reasoning, hosted tool calls, compaction markers...: nothing an upstream can use.
  }
  flushAssistant()
  flushToolImages()

  if (messages.every((m) => m.role === 'system')) return fail('`input` must contain at least one user message.', 'input')

  const out: Obj = { model: body.model, messages }
  if (body.stream === true) out.stream = true
  if (typeof body.max_output_tokens === 'number') out.max_tokens = body.max_output_tokens
  if (typeof body.temperature === 'number') out.temperature = body.temperature
  if (typeof body.top_p === 'number') out.top_p = body.top_p
  const reasoning = isObj(body.reasoning) ? body.reasoning : null
  if (reasoning && typeof reasoning.effort === 'string') out.reasoning_effort = reasoning.effort

  const format = isObj(body.text) && isObj(body.text.format) ? body.text.format : null
  if (format?.type === 'json_object') out.response_format = { type: 'json_object' }
  else if (format?.type === 'json_schema' && isObj(format.schema)) {
    out.response_format = {
      type: 'json_schema',
      json_schema: { name: typeof format.name === 'string' ? format.name : 'response', schema: format.schema, ...(typeof format.strict === 'boolean' ? { strict: format.strict } : {}) },
    }
  }

  if (tools.length > 0) {
    out.tools = tools
    const choice = translateToolChoice(body.tool_choice, names)
    if (choice !== undefined) out.tool_choice = choice
    if (typeof body.parallel_tool_calls === 'boolean') out.parallel_tool_calls = body.parallel_tool_calls
  }

  const echo: Obj = {
    tool_choice: body.tool_choice ?? 'auto',
    parallel_tool_calls: typeof body.parallel_tool_calls === 'boolean' ? body.parallel_tool_calls : true,
    temperature: typeof body.temperature === 'number' ? body.temperature : null,
    top_p: typeof body.top_p === 'number' ? body.top_p : null,
    max_output_tokens: typeof body.max_output_tokens === 'number' ? body.max_output_tokens : null,
    metadata: isObj(body.metadata) ? body.metadata : {},
    store: false,
  }
  return { ok: true, body: out, context: { tools: names.tools, echo, schemas: toolSchemas(tools) } }
}

// ---------------------------------------------------------------- response

export const newResponseId = () => `resp_${hex()}`

/** Responses usage block from Chat token counts, or null when the upstream sent none. */
export function responsesUsage(u: Usage | null): Obj | null {
  if (!u) return null
  return {
    input_tokens: u.promptTokens,
    input_tokens_details: { cached_tokens: u.cachedTokens ?? 0 },
    output_tokens: u.completionTokens,
    output_tokens_details: { reasoning_tokens: u.reasoningTokens ?? 0 },
    total_tokens: u.promptTokens + u.completionTokens,
  }
}

type Call = { id: string; name: string; args: string }

/** The `input` a model passed to a freeform tool: our `{ input }` wrapper, or the raw text. */
function customInput(args: string): string {
  try {
    const parsed: unknown = JSON.parse(args)
    if (isObj(parsed) && typeof parsed.input === 'string') return parsed.input
    if (typeof parsed === 'string') return parsed
  } catch {
    // not JSON: the model sent the input itself
  }
  return args
}

/**
 * One upstream tool call → the caller's output item (function_call or
 * custom_tool_call). Broken function arguments are repaired, with the
 * request's schemas unless `repair` gives others.
 */
function toolItem(call: Call, ctx: ResponsesContext, repair: ToolRepairOptions | undefined, truncated: boolean): Obj {
  const t = ctx.tools[call.name]
  const callId = call.id !== '' ? call.id : `call_${hex()}`
  const ns = t?.namespace ? { namespace: t.namespace } : {}
  if (t?.kind === 'custom') {
    return { type: 'custom_tool_call', id: `ctc_${hex()}`, status: 'completed', call_id: callId, name: t.name, ...ns, input: customInput(call.args) }
  }
  const withSchemas: ToolRepairOptions = { ...repair, schemas: repair?.schemas ?? ctx.schemas }
  return { type: 'function_call', id: `fc_${hex()}`, status: 'completed', call_id: callId, name: t?.name ?? call.name, ...ns, arguments: finalToolArgs(call.name, call.args, withSchemas, truncated) }
}

const messageItem = (id: string, text: string, status: 'in_progress' | 'completed'): Obj => ({
  type: 'message',
  id,
  status,
  role: 'assistant',
  content: status === 'completed' ? [{ type: 'output_text', text, annotations: [] }] : [],
})

/** Why an answer stopped early, in Responses terms (null when it finished). */
function incompleteReason(finish: unknown): string | null {
  if (finish === 'length') return 'max_output_tokens'
  if (finish === 'content_filter') return 'content_filter'
  return null
}

function responseObject(o: { id: string; createdAt: number; model: string; ctx: ResponsesContext; status: string; output: Obj[]; usage: Obj | null; extra?: Obj }): Obj {
  return {
    id: o.id,
    object: 'response',
    created_at: o.createdAt,
    status: o.status,
    background: false,
    error: null,
    incomplete_details: null,
    model: o.model,
    output: o.output,
    ...o.ctx.echo,
    usage: o.usage,
    ...o.extra,
  }
}

/** Non-streaming Chat completion → Responses object. Broken tool-call arguments are repaired (see `ToolRepairOptions`). */
export function openAIToResponses(
  json: Obj,
  opts: { publicModel: string; context: ResponsesContext; id?: string; createdAt?: number; repair?: ToolRepairOptions },
): Obj {
  const choice = Array.isArray(json.choices) && isObj(json.choices[0]) ? (json.choices[0] as Obj) : {}
  const msg = isObj(choice.message) ? choice.message : {}
  const output: Obj[] = []
  const text = typeof msg.content === 'string' ? msg.content.trim() : ''
  if (text !== '') output.push(messageItem(`msg_${hex()}`, text, 'completed'))
  const calls = Array.isArray(msg.tool_calls) ? msg.tool_calls.filter(isObj) : []
  for (const c of calls) {
    const fn = isObj(c.function) ? c.function : {}
    const call = { id: typeof c.id === 'string' ? c.id : '', name: String(fn.name ?? ''), args: typeof fn.arguments === 'string' ? fn.arguments : '' }
    output.push(toolItem(call, opts.context, opts.repair, choice.finish_reason === 'length'))
  }
  const reason = incompleteReason(choice.finish_reason)
  return responseObject({
    id: opts.id ?? newResponseId(),
    createdAt: opts.createdAt ?? Math.floor(Date.now() / 1000),
    model: opts.publicModel,
    ctx: opts.context,
    status: reason ? 'incomplete' : 'completed',
    output,
    usage: responsesUsage(readUsage(json.usage)),
    extra: reason ? { incomplete_details: { reason } } : undefined,
  })
}

// ---------------------------------------------------------------- streaming

export type ResponsesStream = {
  /** Same stats as the OpenAI rewriter: token usage and generated bytes. */
  stats: StreamStats
  /** Feed decoded upstream text; returns Responses SSE events to forward. */
  push(text: string): string
  /** Call once when the upstream body ended. */
  flush(): string
  /** Call last. Completes the response, or sends `response.failed` if the source stopped mid-answer. */
  end(failed: boolean): string
}

/**
 * Chat SSE (from the source) → Responses SSE events. Text streams as it
 * arrives. Tool calls are collected and sent whole at the end, one item each,
 * so arguments split across chunks always arrive complete. While the source
 * is only reasoning (nothing to show), a `response.in_progress` event goes out
 * every `pingEveryMs` so the caller's idle timer never fires.
 */
export function createResponsesStream(opts: {
  publicModel: string
  context: ResponsesContext
  responseId?: string
  now?: () => number
  pingEveryMs?: number
  repair?: ToolRepairOptions
}): ResponsesStream {
  const rw = createSseRewriter({ publicModel: opts.publicModel, callerWantsUsage: true })
  const now = opts.now ?? Date.now
  const pingEvery = opts.pingEveryMs ?? 5000
  const id = opts.responseId ?? newResponseId()
  const createdAt = Math.floor(now() / 1000)
  const msgId = `msg_${hex()}`

  let seq = 0
  let started = false
  let finished = false
  let nextIndex = 0
  let textIndex: number | null = null
  let text = ''
  let finish: unknown = null
  let lastEmit = now()
  const output: Obj[] = []
  const tools = new Map<number, Call>()
  const toolOrder: number[] = []

  const ev = (type: string, data: Obj) => `event: ${type}\ndata: ${JSON.stringify({ type, sequence_number: seq++, ...data })}\n\n`
  const snapshot = (status: string, extra?: Obj) =>
    responseObject({ id, createdAt, model: opts.publicModel, ctx: opts.context, status, output: [...output], usage: status === 'in_progress' ? null : responsesUsage(rw.stats.usage), extra })

  const start = (): string => {
    if (started) return ''
    started = true
    return ev('response.created', { response: snapshot('in_progress') }) + ev('response.in_progress', { response: snapshot('in_progress') })
  }

  const closeText = (): string => {
    if (textIndex === null) return ''
    const output_index = textIndex
    textIndex = null
    // Trailing blank lines are noise in the final text (the deltas already went out as they came).
    text = text.replace(/\s+$/, '')
    const item = messageItem(msgId, text, 'completed')
    output.push(item)
    return (
      ev('response.output_text.done', { item_id: msgId, output_index, content_index: 0, text, logprobs: [] }) +
      ev('response.content_part.done', { item_id: msgId, output_index, content_index: 0, part: { type: 'output_text', text, annotations: [] } }) +
      ev('response.output_item.done', { output_index, item })
    )
  }

  const close = (): string => {
    if (finished) return ''
    finished = true
    let out = start() + closeText()
    for (const k of toolOrder) {
      const item = toolItem(tools.get(k)!, opts.context, opts.repair, finish === 'length')
      const output_index = nextIndex++
      const itemId = item.id as string
      if (item.type === 'custom_tool_call') {
        out += ev('response.output_item.added', { output_index, item: { ...item, status: 'in_progress', input: '' } })
        out += ev('response.custom_tool_call_input.delta', { item_id: itemId, call_id: item.call_id, output_index, delta: item.input })
        out += ev('response.custom_tool_call_input.done', { item_id: itemId, call_id: item.call_id, output_index, input: item.input })
      } else {
        out += ev('response.output_item.added', { output_index, item: { ...item, status: 'in_progress', arguments: '' } })
        out += ev('response.function_call_arguments.delta', { item_id: itemId, output_index, delta: item.arguments })
        out += ev('response.function_call_arguments.done', { item_id: itemId, output_index, arguments: item.arguments })
      }
      out += ev('response.output_item.done', { output_index, item })
      output.push(item)
    }
    const reason = incompleteReason(finish)
    if (reason) return out + ev('response.incomplete', { response: snapshot('incomplete', { incomplete_details: { reason } }) })
    return out + ev('response.completed', { response: snapshot('completed') })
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
    const piece = typeof delta.content === 'string' ? (textIndex === null && text === '' ? delta.content.replace(/^\s+/, '') : delta.content) : ''
    if (piece !== '') {
      if (textIndex === null) {
        textIndex = nextIndex++
        out += ev('response.output_item.added', { output_index: textIndex, item: messageItem(msgId, '', 'in_progress') })
        out += ev('response.content_part.added', { item_id: msgId, output_index: textIndex, content_index: 0, part: { type: 'output_text', text: '', annotations: [] } })
      }
      text += piece
      out += ev('response.output_text.delta', { item_id: msgId, output_index: textIndex, content_index: 0, delta: piece, logprobs: [] })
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
      return ev('response.in_progress', { response: snapshot('in_progress') })
    }
    return ''
  }

  return {
    stats: rw.stats,
    push(chunk: string): string {
      return withPing(run(rw.push(chunk)))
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
        ev('response.failed', {
          response: snapshot('failed', { error: { code: 'server_error', message: 'The model stopped before finishing its answer. Try again.' } }),
        })
      )
    },
  }
}
