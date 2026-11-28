/**
 * Repair of tool-call arguments that models send broken. Pure: no I/O.
 *
 * Two kinds of fixes, both conservative:
 *  - JSON syntax (`repairJson`): trailing or missing commas, raw line breaks
 *    and stray quotes inside strings, single quotes, unquoted keys, Python
 *    literals, comments, a code fence or text around the object, and closing
 *    brackets the model left out.
 *  - Values against the tool's JSON schema (`coerceToSchema`): `"true"` where a
 *    boolean is expected, `"5"` where a number is, a number where a string is,
 *    and arrays or objects sent as a JSON string.
 *
 * Nothing is ever invented: no field is added, renamed or removed, and a
 * value whose schema uses `anyOf`, `oneOf`, `allOf`, `not` or `$ref` is left
 * as it is. Text that still is not a JSON object after the fixes is refused,
 * so the caller decides what to do with it.
 */

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)

/** Upstream function name → the JSON schema of its parameters. */
export type ToolSchemas = Record<string, unknown>

/** How the answer builders handle tool-call arguments. */
export type ToolRepairOptions = {
  /** Repair broken arguments (default true). When false, unreadable arguments are handled as before the repair existed. */
  enabled?: boolean
  /** Schemas used for the value fixes, by upstream function name. */
  schemas?: ToolSchemas
  /** Called once for every tool call whose arguments were changed. */
  onRepair?: (toolName: string) => void
}

/**
 * Builds the schema map from the `tools` of an OpenAI Chat Completions
 * request (the body sent upstream), so the names match what the model answers.
 */
export function toolSchemas(tools: unknown): ToolSchemas {
  const out: ToolSchemas = {}
  if (!Array.isArray(tools)) return out
  for (const t of tools) {
    if (!isObj(t) || !isObj(t.function)) continue
    const fn = t.function
    if (typeof fn.name === 'string' && fn.name !== '' && isObj(fn.parameters)) out[fn.name] = fn.parameters
  }
  return out
}

// ------------------------------------------------------------------ syntax

const isSpace = (c: string) => c === ' ' || c === '\n' || c === '\r' || c === '\t'
const isIdentStart = (c: string) => /[A-Za-z_$]/.test(c)
const isIdent = (c: string) => /[A-Za-z0-9_$]/.test(c)
const LITERALS: Record<string, string> = { true: 'true', false: 'false', null: 'null', True: 'true', False: 'false', None: 'null', undefined: 'null' }

/**
 * Fixes the JSON syntax of one object. Returns the fixed text, or null when
 * it cannot be fixed (a string or value cut off at the end, mismatched
 * brackets, a second object after the first, a bare word).
 */
export function repairJson(input: string): string | null {
  return repairJsonDetailed(input)?.text ?? null
}

/**
 * Same as `repairJson`, and says whether the fix relied on a guess: a quote
 * inside a string read as part of the text, or a comma added between two
 * values. Those readings are usually right but can be wrong, so callers
 * should only accept them when the result can be checked (see
 * `repairToolArguments`).
 */
export function repairJsonDetailed(input: string): { text: string; guessed: boolean } | null {
  let guessed = false
  let text = input.trim()
  const first = text.indexOf('{')
  if (first < 0) return null
  // Text or a code fence before the object.
  if (first > 0) text = text.slice(first)

  let out = ''
  const stack: string[] = []
  let i = 0
  // What the last significant token was, to place commas.
  let last: 'open' | 'comma' | 'colon' | 'value' = 'open'

  const peekPast = (from: number): number => {
    let j = from
    while (j < text.length && isSpace(text[j])) j++
    return j
  }

  const dropTrailingComma = () => {
    const trimmed = out.replace(/\s+$/, '')
    if (trimmed.endsWith(',')) out = trimmed.slice(0, -1)
  }

  const startValue = () => {
    // Two values in a row inside an object or array: the comma is missing.
    if (last === 'value' && stack.length > 0) {
      out += ','
      guessed = true
    }
  }

  /** Whether a quote at `j` closes the string, judged by what follows it. */
  const closesString = (j: number): boolean => {
    const k = peekPast(j + 1)
    if (k >= text.length) return true
    const c = text[k]
    if (c === '}' || c === ']' || c === ':') return true
    if (c !== ',') return false
    const n = peekPast(k + 1)
    if (n >= text.length) return true
    const d = text[n]
    if (d === '"' || d === "'" || d === '{' || d === '[' || d === '}' || d === ']' || d === '-' || /[0-9]/.test(d)) return true
    if (isIdentStart(d)) {
      let e = n
      while (e < text.length && isIdent(text[e])) e++
      const word = text.slice(n, e)
      return word in LITERALS || text[peekPast(e)] === ':'
    }
    return false
  }

  const readString = (quote: string): boolean => {
    out += '"'
    i++ // opening quote
    while (i < text.length) {
      const c = text[i]
      if (c === '\\') {
        const n = text[i + 1]
        if (n === undefined) return false
        if (n === 'u' && /^[0-9a-fA-F]{4}$/.test(text.slice(i + 2, i + 6))) {
          out += text.slice(i, i + 6)
          i += 6
          continue
        }
        if ('"\\/bfnrt'.includes(n)) out += c + n
        else if (n === "'") out += "'"
        else out += '\\\\' + n
        i += 2
        continue
      }
      if (c === quote) {
        if (closesString(i)) {
          out += '"'
          i++
          return true
        }
        guessed = true // a quote read as part of the text
      }
      if (c === '"') out += '\\"'
      else if (c === '\n') out += '\\n'
      else if (c === '\r') out += '\\r'
      else if (c === '\t') out += '\\t'
      else if (c < ' ') out += '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')
      else out += c
      i++
    }
    return false // the string never closed: likely cut off
  }

  while (i < text.length) {
    const c = text[i]
    if (stack.length === 0 && out !== '') {
      // The object is complete. Trailing prose or a closing fence is dropped;
      // a second object is not, since merging or dropping it would be a guess.
      return text.slice(i).includes('{') ? null : { text: out, guessed }
    }
    if (isSpace(c)) {
      out += c
      i++
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2)
      if (end < 0) return null
      i = end + 2
    } else if (c === '{' || c === '[') {
      startValue()
      stack.push(c)
      out += c
      last = 'open'
      i++
    } else if (c === '}' || c === ']') {
      const open = stack.pop()
      if ((c === '}' && open !== '{') || (c === ']' && open !== '[')) return null
      if (last === 'colon') return null
      dropTrailingComma()
      out += c
      last = 'value'
      i++
    } else if (c === ',') {
      if (last === 'value') out += ','
      last = 'comma'
      i++
    } else if (c === ':') {
      if (last !== 'value' || stack[stack.length - 1] !== '{') return null
      out += ':'
      last = 'colon'
      i++
    } else if (c === '"' || c === "'") {
      startValue()
      if (!readString(c)) return null
      last = 'value'
    } else if (c === '-' || c === '+' || c === '.' || /[0-9]/.test(c)) {
      startValue()
      let j = i
      while (j < text.length && /[-+0-9.eE]/.test(text[j])) j++
      let num = text.slice(i, j)
      if (num.startsWith('+')) num = num.slice(1)
      if (num.startsWith('.')) num = '0' + num
      if (num.startsWith('-.')) num = '-0' + num.slice(1)
      if (!/^-?\d+(\.\d+)?([eE][-+]?\d+)?$/.test(num)) return null
      out += num
      last = 'value'
      i = j
    } else if (isIdentStart(c)) {
      let j = i
      while (j < text.length && isIdent(text[j])) j++
      const word = text.slice(i, j)
      const isKey = stack[stack.length - 1] === '{' && last !== 'colon' && text[peekPast(j)] === ':'
      startValue()
      if (isKey) out += JSON.stringify(word)
      else if (word in LITERALS) out += LITERALS[word]
      else return null // a bare word as a value: quoting it would be a guess
      last = 'value'
      i = j
    } else {
      return null
    }
  }

  if (stack.length === 0) return { text: out, guessed }
  if (last === 'colon') return null // a key with its value cut off
  // Closing brackets the model left out.
  dropTrailingComma()
  while (stack.length > 0) out += stack.pop() === '{' ? '}' : ']'
  return { text: out, guessed }
}

// ------------------------------------------------------------------ schema

const NUMBER = /^-?\d+(\.\d+)?([eE][-+]?\d+)?$/
const INTEGER = /^-?\d+$/

function schemaTypes(schema: Obj): string[] | null {
  if (typeof schema.type === 'string') return [schema.type]
  if (Array.isArray(schema.type)) return schema.type.filter((t): t is string => typeof t === 'string')
  if (isObj(schema.properties)) return ['object']
  return null
}

function matches(value: unknown, type: string): boolean {
  switch (type) {
    case 'string':
      return typeof value === 'string'
    case 'number':
      return typeof value === 'number'
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value)
    case 'boolean':
      return typeof value === 'boolean'
    case 'array':
      return Array.isArray(value)
    case 'object':
      return isObj(value)
    case 'null':
      return value === null
    default:
      return true // unknown type: never touch it
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

function convert(value: unknown, type: string): { ok: true; value: unknown } | { ok: false } {
  if (typeof value === 'string') {
    const s = value.trim()
    if (type === 'boolean' && /^(true|false)$/i.test(s)) return { ok: true, value: s.toLowerCase() === 'true' }
    // Only numbers that survive the conversion exactly: a long id would lose digits.
    if (type === 'integer' && INTEGER.test(s) && Number.isSafeInteger(Number(s))) return { ok: true, value: Number(s) }
    if (type === 'number' && NUMBER.test(s) && Number.isFinite(Number(s)) && (!INTEGER.test(s) || Number.isSafeInteger(Number(s)))) {
      return { ok: true, value: Number(s) }
    }
    if (type === 'array' && s.startsWith('[')) {
      const parsed = parseJson(s)
      if (Array.isArray(parsed)) return { ok: true, value: parsed }
    }
    if (type === 'object' && s.startsWith('{')) {
      const parsed = parseJson(s)
      if (isObj(parsed)) return { ok: true, value: parsed }
    }
  } else if (type === 'string' && (typeof value === 'number' || typeof value === 'boolean')) {
    return { ok: true, value: String(value) }
  }
  return { ok: false }
}

const UNSAFE = ['anyOf', 'oneOf', 'allOf', 'not', '$ref']

/**
 * Fixes values whose type does not match the schema, recursively. Returns the
 * (possibly new) value and whether anything changed. Never adds, renames or
 * removes fields.
 */
export function coerceToSchema(value: unknown, schema: unknown, depth = 0): { value: unknown; changed: boolean } {
  if (depth > 16 || !isObj(schema) || UNSAFE.some((k) => k in schema)) return { value, changed: false }
  let changed = false
  const types = schemaTypes(schema)
  if (types && types.length > 0 && !types.some((t) => matches(value, t))) {
    for (const t of types) {
      const c = convert(value, t)
      if (c.ok) {
        value = c.value
        changed = true
        break
      }
    }
  }
  if (isObj(value) && isObj(schema.properties)) {
    const props = schema.properties
    let copy: Obj | null = null
    for (const [k, v] of Object.entries(value)) {
      if (!(k in props)) continue
      const r = coerceToSchema(v, props[k], depth + 1)
      if (r.changed) {
        copy ??= { ...value }
        copy[k] = r.value
      }
    }
    if (copy) {
      value = copy
      changed = true
    }
  } else if (Array.isArray(value) && isObj(schema.items)) {
    let copy: unknown[] | null = null
    for (let idx = 0; idx < value.length; idx++) {
      const r = coerceToSchema(value[idx], schema.items, depth + 1)
      if (r.changed) {
        copy ??= [...value]
        copy[idx] = r.value
      }
    }
    if (copy) {
      value = copy
      changed = true
    }
  }
  return { value, changed }
}

// ------------------------------------------------------------------ tool calls

/**
 * Tool-call arguments → a JSON object string. Returns the original text when
 * it is a valid object that needs no fix, the fixed text (with `repaired:
 * true`) when it could be fixed, or null when it is still not a JSON object.
 * Empty arguments are `{}`.
 */
export function repairToolArguments(args: string, schema?: unknown): { json: string; repaired: boolean } | null {
  const trimmed = args.trim()
  if (trimmed === '') return { json: '{}', repaired: false }

  let repaired = false
  let guessed = false
  let value = parseJson(trimmed)
  if (value === undefined) {
    const fixed = repairJsonDetailed(trimmed)
    if (fixed === null) return null
    value = parseJson(fixed.text)
    if (value === undefined) return null
    repaired = true
    guessed = fixed.guessed
  }
  // The whole object sent as a JSON string.
  if (typeof value === 'string' && value.trim().startsWith('{')) {
    const inner = parseJson(value.trim()) ?? parseJson(repairJson(value) ?? '')
    if (inner !== undefined) {
      value = inner
      repaired = true
    }
  }
  if (!isObj(value)) return null
  // A guessed reading is only kept when the schema confirms it: every field
  // must be one the tool declares, so a string split in the wrong place
  // cannot turn part of its text into a new field.
  if (guessed && !keysDeclared(value, schema)) return null

  if (schema !== undefined) {
    const c = coerceToSchema(value, schema)
    if (c.changed) {
      value = c.value
      repaired = true
    }
  }
  return { json: repaired ? JSON.stringify(value) : trimmed, repaired }
}

/** Whether every field of `value` is declared by `schema` (false when the schema declares none, or allows any). */
function keysDeclared(value: Obj, schema: unknown): boolean {
  if (!isObj(schema) || !isObj(schema.properties)) return false
  if (schema.additionalProperties === true || isObj(schema.additionalProperties)) return false
  const props = schema.properties
  return Object.keys(value).every((k) => k in props)
}

/** A valid JSON object string as it is; anything else becomes `{}`. */
function objectOrEmpty(args: string): string {
  const trimmed = args.trim()
  const parsed = trimmed === '' ? undefined : parseJson(trimmed)
  return isObj(parsed) ? trimmed : '{}'
}

/**
 * The arguments a translated answer carries for one tool call: repaired when
 * they are broken, `{}` when they still cannot be read. Nothing is repaired
 * when repair is off or the answer was cut by the token limit (`truncated`):
 * finishing a half-written call would be a guess.
 */
export function finalToolArgs(name: string, args: string, repair: ToolRepairOptions | undefined, truncated: boolean): string {
  if (repair?.enabled === false || truncated) return objectOrEmpty(args)
  const r = repairToolArguments(args, repair?.schemas?.[name])
  if (!r) return '{}'
  if (r.repaired) repair?.onRepair?.(name)
  return r.json
}
