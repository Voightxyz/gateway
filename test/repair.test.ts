import { test } from 'node:test'
import assert from 'node:assert/strict'
import { coerceToSchema, repairJson, repairToolArguments, toolSchemas } from '../src/repair.js'

type Obj = Record<string, unknown>

/** Repairs and parses, failing the test when the text could not be repaired. */
const fixed = (text: string): unknown => {
  const out = repairJson(text)
  assert.notEqual(out, null, `could not repair: ${text}`)
  return JSON.parse(out as string)
}

test('valid arguments come back untouched, byte for byte', () => {
  const args = '{"file_path": "/tmp/a.py",  "content": "x = 1\\n"}'
  assert.deepEqual(repairToolArguments(args), { json: args, repaired: false })
  assert.deepEqual(repairToolArguments('   '), { json: '{}', repaired: false })
})

test('trailing commas, comments and Python literals', () => {
  assert.deepEqual(fixed('{"a": 1, "b": [1, 2,], }'), { a: 1, b: [1, 2] })
  assert.deepEqual(fixed('{\n  // the path\n  "a": 1 /* note */\n}'), { a: 1 })
  assert.deepEqual(fixed('{"a": True, "b": False, "c": None}'), { a: true, b: false, c: null })
})

test('single quotes and unquoted keys', () => {
  assert.deepEqual(fixed("{'path': 'a.txt', 'note': 'don't stop'}"), { path: 'a.txt', note: "don't stop" })
  assert.deepEqual(fixed('{path: "a.txt", replace_all: true}'), { path: 'a.txt', replace_all: true })
  assert.deepEqual(fixed(`{'msg': 'say "hi"'}`), { msg: 'say "hi"' })
})

test('raw line breaks, tabs and stray quotes inside strings (code written into a file)', () => {
  const broken = '{"file_path": "a.py", "content": "def f():\n\treturn "ok"\n"}'
  assert.deepEqual(fixed(broken), { file_path: 'a.py', content: 'def f():\n\treturn "ok"\n' })
  assert.deepEqual(fixed('{"cmd": "echo "a", then b", "timeout": 5}'), { cmd: 'echo "a", then b', timeout: 5 })
})

test('invalid escapes keep their backslash; \\\' becomes a quote', () => {
  assert.deepEqual(fixed('{"path": "C:\\Users\\me", "q": "it\\\'s"}'), { path: 'C:\\Users\\me', q: "it's" })
})

test('a code fence or text around the object is dropped', () => {
  assert.deepEqual(fixed('```json\n{"a": 1}\n```'), { a: 1 })
  assert.deepEqual(fixed('Here are the arguments: {"a": 1} Hope this helps.'), { a: 1 })
})

test('missing closing brackets are added; missing commas between values too', () => {
  assert.deepEqual(fixed('{"a": {"b": [1, 2'), { a: { b: [1, 2] } })
  assert.deepEqual(fixed('{"a": 1 "b": 2}'), { a: 1, b: 2 })
  assert.deepEqual(fixed('{"a": [1 2 3]}'), { a: [1, 2, 3] })
})

test('refused rather than guessed: a cut-off string, a dangling key, a second object, a bare word', () => {
  assert.equal(repairJson('{"content": "half a fi'), null)
  assert.equal(repairJson('{"a": 1, "b":'), null)
  assert.equal(repairJson('{"a": 1}{"b": 2}'), null)
  assert.equal(repairJson('{"a": yes}'), null)
  // After a string, a quote could open the next key or be part of the text: ambiguous, so refused.
  assert.equal(repairToolArguments('{"a": "x" "b": 1}'), null)
  assert.equal(repairJson('{"a": 1]'), null)
  assert.equal(repairJson('no json here'), null)
  assert.equal(repairToolArguments('{"content": "half a fi'), null)
  assert.equal(repairToolArguments('[1, 2]'), null)
  assert.equal(repairToolArguments('"just text"'), null)
})

test('the whole object sent as a JSON string is unwrapped', () => {
  const r = repairToolArguments(JSON.stringify(JSON.stringify({ a: 1 })))
  assert.deepEqual(r, { json: '{"a":1}', repaired: true })
})

const BASH = {
  type: 'object',
  properties: {
    command: { type: 'string' },
    timeout: { type: 'number' },
    run_in_background: { type: 'boolean' },
    retries: { type: 'integer' },
  },
  required: ['command'],
}

test('values are fixed against the schema: booleans, numbers, integers, strings', () => {
  const r = repairToolArguments('{"command": 42, "timeout": "120000", "run_in_background": "False", "retries": "3"}', BASH)
  assert.ok(r?.repaired)
  assert.deepEqual(JSON.parse(r!.json), { command: '42', timeout: 120000, run_in_background: false, retries: 3 })
  // "3.5" is not an integer: left alone rather than rounded.
  assert.deepEqual(coerceToSchema({ retries: '3.5' }, BASH), { value: { retries: '3.5' }, changed: false })
})

test('arrays and objects sent as JSON strings are parsed (the classic todos case)', () => {
  const schema = {
    type: 'object',
    properties: {
      todos: { type: 'array', items: { type: 'object', properties: { content: { type: 'string' }, done: { type: 'boolean' } } } },
      options: { type: 'object', properties: { depth: { type: 'integer' } } },
    },
  }
  const args = JSON.stringify({ todos: JSON.stringify([{ content: 'a', done: 'true' }]), options: '{"depth": "2"}' })
  const r = repairToolArguments(args, schema)
  assert.deepEqual(JSON.parse(r!.json), { todos: [{ content: 'a', done: true }], options: { depth: 2 } })
})

test('nothing is invented: no field added, renamed or removed; unclear schemas are left alone', () => {
  const schema = {
    type: 'object',
    properties: { a: { type: 'number' }, b: { anyOf: [{ type: 'string' }, { type: 'number' }] }, c: { $ref: '#/defs/x' } },
    required: ['a', 'z'],
  }
  const value: Obj = { b: '1', c: '2', extra: '3' }
  assert.deepEqual(coerceToSchema(value, schema), { value, changed: false })
  // Valid arguments whose values already match keep their exact text.
  const args = '{"a": 1, "extra": "kept"}'
  assert.deepEqual(repairToolArguments(args, schema), { json: args, repaired: false })
  // Type lists: a value that matches any listed type is fine; otherwise the first possible conversion wins.
  assert.deepEqual(coerceToSchema({ n: null }, { properties: { n: { type: ['number', 'null'] } } }).changed, false)
  assert.deepEqual(coerceToSchema({ n: '7' }, { properties: { n: { type: ['null', 'number'] } } }).value, { n: 7 })
})

test('toolSchemas reads the parameters of OpenAI tools by name', () => {
  const tools = [
    { type: 'function', function: { name: 'Bash', parameters: BASH } },
    { type: 'function', function: { name: 'NoParams' } },
    'junk',
  ]
  assert.deepEqual(toolSchemas(tools), { Bash: BASH })
  assert.deepEqual(toolSchemas(undefined), {})
})

test('a guessed reading is only kept when the schema confirms every field', () => {
  const WRITE = { type: 'object', properties: { file_path: { type: 'string' }, content: { type: 'string' } } }
  // A quote inside the text could close the string early and turn the rest into a field: refused.
  assert.equal(repairToolArguments('{"content": "He said "stop", "next": "go"}'), null)
  assert.equal(repairToolArguments('{"file_path": "a", "content": "He said "stop", "next": "go"}', WRITE), null)
  assert.equal(repairToolArguments('{"a": 1 "b": 2}'), null, 'an added comma is a guess too')
  // Same kind of guess, every field declared: kept.
  const ok = repairToolArguments('{"file_path": "a.py", "content": "print("hi")\n"}', WRITE)
  assert.deepEqual(JSON.parse(ok!.json), { file_path: 'a.py', content: 'print("hi")\n' })
  // A schema that allows any field cannot confirm anything.
  assert.equal(repairToolArguments('{"content": "say "hi" now"}', { type: 'object', properties: { content: { type: 'string' } }, additionalProperties: true }), null)
  // Fixes that are not guesses need no schema.
  assert.deepEqual(JSON.parse(repairToolArguments('{"a": 1, "b": "x\ny",}')!.json), { a: 1, b: 'x\ny' })
})

test('numbers that would lose digits are never converted', () => {
  const schema = { properties: { id: { type: 'integer' }, n: { type: 'number' } } }
  const value = { id: '12345678901234567890', n: '98765432109876543210' }
  assert.deepEqual(coerceToSchema(value, schema), { value, changed: false })
  assert.deepEqual(coerceToSchema({ id: '9007199254740991', n: '1.5e3' }, schema).value, { id: 9007199254740991, n: 1500 })
})

// ---------------------------------------------------------------- fuzz

/** Small deterministic generator, so a failure always reproduces. */
function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const TRICKY = ['"', "'", '\\', '\n', '\t', '{', '}', '[', ']', ',', ':', '//', '/*', '*/', 'True', 'None', '```', 'é', '日本', '😀', ' ', 'a', 'Z', '0', '-1.5e3']

function randomValue(r: () => number, depth: number): unknown {
  const k = Math.floor(r() * (depth > 2 ? 5 : 8))
  if (k === 0) return Math.floor(r() * 2000) - 1000
  if (k === 1) return r() * 100
  if (k === 2) return r() < 0.5
  if (k === 3) return null
  if (k === 4) return Array.from({ length: Math.floor(r() * 6) }, () => TRICKY[Math.floor(r() * TRICKY.length)]).join('')
  if (k === 5) return Array.from({ length: Math.floor(r() * 4) }, () => randomValue(r, depth + 1))
  const o: Record<string, unknown> = {}
  for (let i = 0; i < Math.floor(r() * 4); i++) o[`k${i}${TRICKY[Math.floor(r() * TRICKY.length)]}`] = randomValue(r, depth + 1)
  return o
}

/** The exact schema of a value: every type matches, so nothing should be converted. */
function schemaOf(v: unknown): unknown {
  if (v === null) return { type: 'null' }
  if (Array.isArray(v)) return { type: 'array' }
  if (typeof v === 'object') return { type: 'object', properties: Object.fromEntries(Object.entries(v as Obj).map(([k, x]) => [k, schemaOf(x)])) }
  if (typeof v === 'number') return { type: 'number' }
  return { type: typeof v }
}

test('fuzz: 3000 valid argument objects, tricky strings included, come back byte for byte', () => {
  const r = rng(42)
  for (let i = 0; i < 3000; i++) {
    const obj: Obj = { path: randomValue(r, 1), body: randomValue(r, 1), extra: randomValue(r, 0) }
    const text = i % 2 === 0 ? JSON.stringify(obj) : JSON.stringify(obj, null, 2)
    assert.deepEqual(repairToolArguments(text), { json: text, repaired: false }, text)
    assert.deepEqual(repairToolArguments(text, schemaOf(obj)), { json: text, repaired: false }, text)
  }
})

test('fuzz: one unambiguous defect is repaired back to exactly the original object', () => {
  const r = rng(7)
  const defects: Array<(t: string) => string> = [
    (t) => t.replace(/}$/, ',}'), // trailing comma
    (t) => '```json\n' + t + '\n```', // code fence
    (t) => 'Arguments: ' + t, // text before
    (t) => t.replace(/\\n/g, '\n'), // raw line breaks inside strings
    (t) => t.replace(/}$/, ''), // missing closing brace
  ]
  let checked = 0
  for (let i = 0; i < 2000; i++) {
    const obj: Obj = { a: randomValue(r, 1), b: randomValue(r, 1) }
    const text = JSON.stringify(obj)
    const broken = defects[i % defects.length](text)
    if (broken === text) continue
    const out = repairToolArguments(broken)
    assert.notEqual(out, null, broken)
    // Compared with what JSON.parse reads from the valid text (not with `obj`), so a JSON.parse
    // quirk of the Node version running the tests cannot pass for a repair bug.
    assert.deepEqual(JSON.parse(out!.json), JSON.parse(text), broken)
    checked++
  }
  assert.ok(checked > 1500)
})
