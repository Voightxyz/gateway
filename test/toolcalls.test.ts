import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createToolCallRepairStream, repairChatCompletion } from '../src/toolcalls.js'

type Obj = Record<string, unknown>

const sseOf = (...objs: unknown[]) => objs.map((o) => (o === '[DONE]' ? 'data: [DONE]\n\n' : `data: ${JSON.stringify(o)}\n\n`)).join('')
const env = { id: 'chatcmpl-1', object: 'chat.completion.chunk', created: 1, model: 'm' }
const chunk = (delta: Obj, finish: string | null = null) => ({ ...env, choices: [{ index: 0, delta, finish_reason: finish }] })
const SCHEMA = { Bash: { type: 'object', properties: { command: { type: 'string' }, timeout: { type: 'number' } } } }

/** Data payloads of an SSE text, in order. */
const payloads = (text: string) =>
  text
    .split('\n')
    .filter((l) => l.startsWith('data: '))
    .map((l) => l.slice(6))
    .map((p) => (p === '[DONE]' ? p : (JSON.parse(p) as Obj)))

test('streamed tool calls are held back, then sent whole and repaired just before the finishing chunk', () => {
  const repaired: string[] = []
  const s = createToolCallRepairStream({ schemas: SCHEMA, onRepair: (n) => repaired.push(n) })
  const input = sseOf(
    chunk({ role: 'assistant', content: 'Running it.' }),
    chunk({ tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'Bash', arguments: '{"command": "ls",' } }] }),
    chunk({ tool_calls: [{ index: 0, function: { arguments: ' "timeout": "30",}' } }] }),
    chunk({}, 'tool_calls'),
    { ...env, choices: [], usage: { prompt_tokens: 5, completion_tokens: 9 } },
    '[DONE]',
  )
  // Fed in small pieces, as a network would.
  let out = ''
  for (let i = 0; i < input.length; i += 7) out += s.push(input.slice(i, i + 7))
  out += s.flush()
  const p = payloads(out)
  assert.equal(p.length, 5)
  assert.deepEqual((p[0] as Obj).choices, [{ index: 0, delta: { role: 'assistant', content: 'Running it.' }, finish_reason: null }])
  assert.deepEqual((p[1] as Obj).choices, [
    { index: 0, delta: { role: 'assistant', tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'Bash', arguments: '{"command":"ls","timeout":30}' } }] }, finish_reason: null },
  ])
  assert.equal((p[1] as Obj).id, 'chatcmpl-1', 'the envelope of the stream is kept')
  assert.equal(((p[2] as Obj).choices as Obj[])[0].finish_reason, 'tool_calls')
  assert.deepEqual((p[3] as Obj).usage, { prompt_tokens: 5, completion_tokens: 9 })
  assert.equal(p[4], '[DONE]')
  assert.deepEqual(repaired, ['Bash'])
  // No empty events left behind by the dropped fragments.
  assert.ok(!out.includes('\n\n\n'))
})

test('valid calls, a cut answer and a stream that dies keep the arguments exactly as sent', () => {
  const run = (input: string) => {
    const s = createToolCallRepairStream({ schemas: SCHEMA })
    return payloads(s.push(input) + s.flush())
  }
  const callArgs = (p: (Obj | string)[]) => ((((p.find((x) => typeof x !== 'string' && JSON.stringify(x).includes('tool_calls')) as Obj).choices as Obj[])[0].delta as Obj).tool_calls as Obj[])[0].function
  assert.deepEqual(callArgs(run(sseOf(chunk({ tool_calls: [{ index: 0, id: 'c', type: 'function', function: { name: 'Bash', arguments: '{"command":"ls"}' } }] }), chunk({}, 'tool_calls'), '[DONE]'))), { name: 'Bash', arguments: '{"command":"ls"}' })
  assert.deepEqual(callArgs(run(sseOf(chunk({ tool_calls: [{ index: 0, id: 'c', type: 'function', function: { name: 'Bash', arguments: '{"command": "ls",' } }] }), chunk({}, 'length'), '[DONE]'))), { name: 'Bash', arguments: '{"command": "ls",' })
  assert.deepEqual(callArgs(run(sseOf(chunk({ tool_calls: [{ index: 0, id: 'c', type: 'function', function: { name: 'Bash', arguments: '{"command": "ls",' } }] })))), { name: 'Bash', arguments: '{"command": "ls",' })
})

test('streams without tool calls pass through line for line', () => {
  const s = createToolCallRepairStream({})
  const input = sseOf(chunk({ content: 'Hi' }), chunk({}, 'stop'), '[DONE]') + ': keep-alive\n\n'
  assert.equal(s.push(input) + s.flush(), input)
})

test('non-streaming completions: broken calls repaired, others and cut answers untouched', () => {
  const json = (args: string, finish = 'tool_calls') => ({ choices: [{ message: { role: 'assistant', tool_calls: [{ id: 'c', type: 'function', function: { name: 'Bash', arguments: args } }] }, finish_reason: finish }] })
  let n = 0
  const fixed = repairChatCompletion(json("{'command': 'ls'}"), { schemas: SCHEMA, onRepair: () => n++ })
  const fn = (((fixed.choices as Obj[])[0].message as Obj).tool_calls as Obj[])[0].function as Obj
  assert.deepEqual(fn, { name: 'Bash', arguments: '{"command":"ls"}' })
  assert.equal(n, 1)
  const valid = json('{"command":"ls"}')
  assert.equal(repairChatCompletion(valid, { schemas: SCHEMA }), valid)
  const cut = json('{"command": "l', 'length')
  assert.equal(repairChatCompletion(cut, {}), cut)
  const broken = json('{"command": "ls",}')
  assert.equal(repairChatCompletion(broken, { enabled: false }), broken)
})

test('the chunk that carries the calls never repeats the usage of the finishing chunk', () => {
  const s = createToolCallRepairStream({})
  const out = s.push(
    sseOf(
      chunk({ tool_calls: [{ index: 0, id: 'c', type: 'function', function: { name: 'Bash', arguments: '{"command":"ls"}' } }] }),
      { ...chunk({}, 'tool_calls'), usage: { prompt_tokens: 3, completion_tokens: 4 } },
      '[DONE]',
    ),
  ) + s.flush()
  const withUsage = payloads(out).filter((p) => typeof p !== 'string' && p.usage !== undefined)
  assert.equal(withUsage.length, 1, 'usage appears once')
})
