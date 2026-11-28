import { test } from 'node:test'
import assert from 'node:assert/strict'
import { completionBytes, createSseRewriter } from '../src/sse.js'

const chunk = (o: unknown) => `data: ${JSON.stringify(o)}\n\n`

test('rewrites model ids, counts output, captures usage and keeps [DONE]', () => {
  const rw = createSseRewriter({ publicModel: 'public/model', callerWantsUsage: true })
  let out = ''
  out += rw.push(chunk({ id: '1', model: 'upstream-id', choices: [{ delta: { content: 'Hel' } }] }))
  out += rw.push(chunk({ id: '1', model: 'upstream-id', choices: [{ delta: { content: 'lo' } }] }))
  out += rw.push(chunk({ id: '1', model: 'upstream-id', choices: [], usage: { prompt_tokens: 5, completion_tokens: 2 } }))
  out += rw.push('data: [DONE]\n\n')
  out += rw.flush()
  assert.ok(!out.includes('upstream-id'))
  assert.equal((out.match(/"model":"public\/model"/g) ?? []).length, 3)
  assert.deepEqual(rw.stats.usage, { promptTokens: 5, completionTokens: 2 })
  assert.equal(rw.stats.generatedBytes, 5)
  assert.equal(rw.stats.done, true)
  assert.ok(out.endsWith('data: [DONE]\n\n'))
})

test('handles lines split across network chunks', () => {
  const rw = createSseRewriter({ publicModel: 'p', callerWantsUsage: true })
  const full = chunk({ model: 'u', choices: [{ delta: { content: 'abc' } }] })
  const a = rw.push(full.slice(0, 10))
  assert.equal(a, '')
  const b = rw.push(full.slice(10))
  assert.ok(b.includes('"model":"p"'))
  assert.equal(rw.stats.generatedBytes, 3)
})

test('drops the usage-only chunk when the caller did not ask for usage, but still captures it', () => {
  const rw = createSseRewriter({ publicModel: 'p', callerWantsUsage: false })
  const out = rw.push(chunk({ model: 'u', choices: [], usage: { prompt_tokens: 3, completion_tokens: 9 } }))
  assert.ok(!out.includes('usage'))
  assert.deepEqual(rw.stats.usage, { promptTokens: 3, completionTokens: 9 })
})

test('strips usage riding on a content chunk when the caller did not ask for it', () => {
  const rw = createSseRewriter({ publicModel: 'p', callerWantsUsage: false })
  const out = rw.push(chunk({ model: 'u', choices: [{ delta: { content: 'x' } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }))
  assert.ok(out.includes('"content":"x"'))
  assert.ok(!out.includes('usage'))
})

test('counts reasoning deltas as output', () => {
  const rw = createSseRewriter({ publicModel: 'p', callerWantsUsage: true })
  rw.push(chunk({ choices: [{ delta: { reasoning: 'think', content: '' } }] }))
  assert.equal(rw.stats.generatedBytes, 5)
  assert.equal(rw.stats.sawOutput, true)
})

test('passes comments, blank lines and unparseable data through untouched', () => {
  const rw = createSseRewriter({ publicModel: 'p', callerWantsUsage: true })
  assert.equal(rw.push(': keep-alive\n'), ': keep-alive\n')
  assert.equal(rw.push('\n'), '\n')
  assert.equal(rw.push('data: not json\n'), 'data: not json\n')
})

test('flush rewrites a trailing line without newline', () => {
  const rw = createSseRewriter({ publicModel: 'p', callerWantsUsage: true })
  assert.equal(rw.push('data: {"model":"u","choices":[]}'), '')
  assert.equal(rw.flush(), 'data: {"model":"p","choices":[]}\n')
})

test('generated output is counted in bytes, tool calls included', () => {
  const rw = createSseRewriter({ publicModel: 'p', callerWantsUsage: true })
  rw.push(chunk({ choices: [{ delta: { content: '你好' } }] })) // 6 bytes
  rw.push(chunk({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '{}' } }] } }] }))
  assert.ok(rw.stats.generatedBytes > 6)
  assert.equal(completionBytes({ choices: [{ message: { content: 'abcd', reasoning: 'xy' } }] }), 6)
  assert.equal(completionBytes(null), 0)
})
