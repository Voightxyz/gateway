import { repairToolArguments, type ToolRepairOptions } from './repair.js'

/**
 * Tool-call repair for OpenAI Chat Completions answers that pass through
 * untouched otherwise (`/v1/chat/completions` with `toolRepair: 'all'`).
 * Pure: no I/O.
 *
 * Arguments that cannot be repaired are left exactly as the model sent them,
 * and nothing is repaired in an answer cut by the token limit.
 */

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)

/** Repairs the tool calls of a non-streaming completion. Returns the same object when nothing changed. */
export function repairChatCompletion(json: Obj, repair: ToolRepairOptions): Obj {
  if (repair.enabled === false || !Array.isArray(json.choices)) return json
  let changed = false
  const choices = json.choices.map((choice: unknown) => {
    if (!isObj(choice) || !isObj(choice.message) || choice.finish_reason === 'length') return choice
    const calls = choice.message.tool_calls
    if (!Array.isArray(calls)) return choice
    let callsChanged = false
    const fixed = calls.map((c: unknown) => {
      if (!isObj(c) || !isObj(c.function) || typeof c.function.arguments !== 'string') return c
      const name = String(c.function.name ?? '')
      const r = repairToolArguments(c.function.arguments, repair.schemas?.[name])
      if (!r || !r.repaired) return c
      repair.onRepair?.(name)
      callsChanged = true
      return { ...c, function: { ...c.function, arguments: r.json } }
    })
    if (!callsChanged) return choice
    changed = true
    return { ...choice, message: { ...choice.message, tool_calls: fixed } }
  })
  return changed ? { ...json, choices } : json
}

export type ToolCallRepairStream = {
  /** Feed decoded upstream text; returns the text to forward. */
  push(text: string): string
  /** Call once when the upstream body ended. */
  flush(): string
}

/**
 * Streaming version. Text, reasoning and every other line pass through as
 * they come. Tool-call fragments are held back instead, and each call goes
 * out whole, repaired, in one chunk just before the chunk that finishes the
 * answer. The caller therefore sees tool arguments at the end rather than
 * as they are written.
 */
export function createToolCallRepairStream(repair: ToolRepairOptions): ToolCallRepairStream {
  let buffer = ''
  let envelope: Obj = {}
  let dropBlank = false
  const calls = new Map<number, { id: string; type: string; name: string; args: string }>()
  const order: number[] = []

  const emitCalls = (finish: unknown, allowRepair: boolean): string => {
    if (order.length === 0) return ''
    const fix = allowRepair && repair.enabled !== false && finish !== 'length'
    const toolCalls = order.map((k) => {
      const c = calls.get(k)!
      let args = c.args
      if (fix) {
        const r = repairToolArguments(args, repair.schemas?.[c.name])
        if (r?.repaired) {
          args = r.json
          repair.onRepair?.(c.name)
        }
      }
      return { index: k, id: c.id, type: c.type, function: { name: c.name, arguments: args } }
    })
    calls.clear()
    order.length = 0
    const chunk = { ...envelope, choices: [{ index: 0, delta: { role: 'assistant', tool_calls: toolCalls }, finish_reason: null }] }
    return `data: ${JSON.stringify(chunk)}\n\n`
  }

  const collect = (toolCalls: unknown[]) => {
    for (const tc of toolCalls) {
      if (!isObj(tc)) continue
      const k = typeof tc.index === 'number' ? tc.index : 0
      const fn = isObj(tc.function) ? tc.function : {}
      let c = calls.get(k)
      if (!c) {
        c = { id: '', type: 'function', name: '', args: '' }
        calls.set(k, c)
        order.push(k)
      }
      if (typeof tc.id === 'string' && tc.id !== '' && c.id === '') c.id = tc.id
      if (typeof tc.type === 'string' && tc.type !== '') c.type = tc.type
      if (typeof fn.name === 'string' && fn.name !== '' && c.name === '') c.name = fn.name
      if (typeof fn.arguments === 'string') c.args += fn.arguments
    }
  }

  const handleLine = (raw: string): string => {
    const line = raw.replace(/\r$/, '')
    if (line === '' && dropBlank) {
      dropBlank = false
      return ''
    }
    dropBlank = false
    const pass = line + '\n'
    if (!line.startsWith('data:')) return pass
    const payload = line.slice(5).trim()
    if (payload === '[DONE]') return emitCalls(null, true) + pass
    let obj: unknown
    try {
      obj = JSON.parse(payload)
    } catch {
      return pass
    }
    if (!isObj(obj) || !Array.isArray(obj.choices) || obj.choices.length === 0) return pass
    const choice = obj.choices[0]
    if (!isObj(choice) || (choice.index !== undefined && choice.index !== 0)) return pass
    // The chunk that carries the calls copies the stream's id, model and so on, never the usage.
    const { choices: _choices, usage: _usage, ...rest } = obj
    envelope = rest
    const finish = choice.finish_reason ?? null
    const delta = isObj(choice.delta) ? choice.delta : null

    if (!delta || !Array.isArray(delta.tool_calls)) {
      return (finish !== null ? emitCalls(finish, true) : '') + pass
    }
    collect(delta.tool_calls)
    const { tool_calls: _tc, ...others } = delta
    const hasOther = Object.entries(others).some(([k, v]) => k !== 'role' && v !== null && v !== undefined && v !== '')
    let out = finish !== null ? emitCalls(finish, true) : ''
    if (hasOther || finish !== null || obj.usage !== undefined) {
      out += `data: ${JSON.stringify({ ...obj, choices: [{ ...choice, delta: others }] })}\n`
    } else {
      dropBlank = true // the whole chunk was tool-call fragments: drop it and its separator
    }
    return out
  }

  return {
    push(text: string): string {
      buffer += text
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      let out = ''
      for (const line of lines) out += handleLine(line)
      return out
    },
    flush(): string {
      let out = buffer === '' ? '' : handleLine(buffer)
      buffer = ''
      // The stream ended without finishing the answer: forward the calls as they came, unrepaired.
      out += emitCalls(null, false)
      return out
    },
  }
}
