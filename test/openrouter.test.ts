import { test } from 'node:test'
import assert from 'node:assert/strict'
import { appFromHeaders, applyProviderPreferences, splitOpenRouterRequest, stripReasoning } from '../src/openrouter.js'
import { createSseRewriter } from '../src/sse.js'

type Obj = Record<string, unknown>

test('OpenRouter extras come out of the body; the upstream gets plain OpenAI', () => {
  const { body, extras } = splitOpenRouterRequest({
    model: 'a/one',
    models: ['a/two', 'a/one', 'a/three'],
    messages: [{ role: 'user', content: 'hi' }],
    provider: { order: ['Fast', 'Cheap'], allow_fallbacks: false, max_price: { prompt: 1, completion: 2 }, data_collection: 'deny', zdr: true, junk: 1 },
    usage: { include: true },
    reasoning: { effort: 'high', exclude: true },
    transforms: ['middle-out'],
    route: 'fallback',
    plugins: [{ id: 'web' }],
    temperature: 0.3,
  })
  assert.deepEqual(body, { model: 'a/one', messages: [{ role: 'user', content: 'hi' }], temperature: 0.3, reasoning_effort: 'high' })
  assert.deepEqual(extras, {
    models: ['a/one', 'a/two', 'a/three'],
    provider: { order: ['Fast', 'Cheap'], allow_fallbacks: false, max_price: { prompt: 1, completion: 2 }, data_collection: 'deny', zdr: true },
    includeUsage: true,
    excludeReasoning: true,
  })
})

test('a plain OpenAI body passes unchanged; models alone picks the first as model', () => {
  const plain = { model: 'm', messages: [{ role: 'user', content: 'x' }], reasoning_effort: 'low' }
  const s = splitOpenRouterRequest({ ...plain, reasoning: { effort: 'high' } })
  assert.deepEqual(s.body, plain) // an explicit reasoning_effort wins
  assert.deepEqual(s.extras, { models: ['m'], provider: null, includeUsage: false, excludeReasoning: false })
  const onlyModels = splitOpenRouterRequest({ models: ['x/1', 'x/2'], messages: [] })
  assert.equal(onlyModels.body.model, 'x/1')
  assert.deepEqual(onlyModels.extras.models, ['x/1', 'x/2'])
})

test('provider preferences filter and order sources by name', () => {
  const items = ['Alpha', 'beta', 'Gamma']
  const id = (s: string) => s
  assert.deepEqual(applyProviderPreferences(items, null, id), items)
  assert.deepEqual(applyProviderPreferences(items, { order: ['gamma', 'ALPHA'] }, id), ['Gamma', 'Alpha', 'beta'])
  assert.deepEqual(applyProviderPreferences(items, { only: ['beta', 'gamma'] }, id), ['beta', 'Gamma'])
  assert.deepEqual(applyProviderPreferences(items, { ignore: ['alpha'] }, id), ['beta', 'Gamma'])
  assert.deepEqual(applyProviderPreferences(items, { order: ['beta'], allow_fallbacks: false }, id), ['beta'])
})

test('app attribution headers', () => {
  assert.deepEqual(appFromHeaders({ 'http-referer': ' https://myapp.dev ', 'x-title': 'My App' }), { referer: 'https://myapp.dev', title: 'My App' })
  assert.deepEqual(appFromHeaders({ referer: 'https://other.dev' }), { referer: 'https://other.dev' })
  assert.deepEqual(appFromHeaders({}), {})
})

test('reasoning can be hidden, in full answers and in streams (still counted)', () => {
  const json = stripReasoning({ choices: [{ message: { content: 'ok', reasoning_content: 'secret', reasoning: 'x' } }] })
  assert.deepEqual(json, { choices: [{ message: { content: 'ok' } }] })

  const rw = createSseRewriter({ callerWantsUsage: true, stripReasoning: true })
  const line = (o: Obj) => `data: ${JSON.stringify(o)}\n`
  const out =
    rw.push(line({ id: 'c', choices: [{ index: 0, delta: { reasoning_content: 'thinking' }, finish_reason: null }] })) +
    rw.push(line({ id: 'c', choices: [{ index: 0, delta: { content: 'Hi', reasoning_content: 'x' }, finish_reason: null }] }))
  assert.equal(out, line({ id: 'c', choices: [{ index: 0, delta: { content: 'Hi' }, finish_reason: null }] }))
  assert.equal(rw.stats.generatedBytes, 'thinking'.length + 'Hi'.length + 1)
})

test('stream rewriter: public id, and extra usage fields such as cost', () => {
  const rw = createSseRewriter({ callerWantsUsage: true, publicId: 'gen-1', usageExtras: (u) => ({ cost: (u.promptTokens + u.completionTokens) / 1000 }) })
  const out = rw.push(`data: ${JSON.stringify({ id: 'up-9', choices: [], usage: { prompt_tokens: 10, completion_tokens: 5 } })}\n`)
  assert.deepEqual(JSON.parse(out.slice(6)), { id: 'gen-1', choices: [], usage: { prompt_tokens: 10, completion_tokens: 5, cost: 0.015 } })
})
