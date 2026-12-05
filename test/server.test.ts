import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'
import { startGateway, type GatewayOptions } from '../src/server.js'
import { callWithFallback, isRetryableStatus, upstreamBody } from '../src/upstream.js'

type Obj = Record<string, unknown>
type Call = { url: string; body: Obj; auth: string | null }

/** A gateway on a random local port whose upstreams are a fake fetch. */
async function withGateway(answer: (call: Call, n: number) => Response | Promise<Response>, over: Partial<GatewayOptions> = {}) {
  const calls: Call[] = []
  const fake = (async (url: string, init: RequestInit) => {
    const headers = init.headers as Record<string, string>
    const call = { url, body: JSON.parse(String(init.body)) as Obj, auth: headers.authorization ?? null }
    calls.push(call)
    return answer(call, calls.length)
  }) as unknown as typeof fetch
  const server: Server = await startGateway({
    upstreams: [
      { baseUrl: 'https://one.example/v1', apiKey: 'k1', model: 'model-one' },
      { baseUrl: 'https://two.example/v1/', model: 'model-two' },
    ],
    fetch: fake,
    port: 0,
    ...over,
  })
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return { base, calls, close: () => new Promise<void>((r) => server.close(() => r())) }
}

const post = (url: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })

const sseOf = (...objs: unknown[]) => objs.map((o) => (o === '[DONE]' ? 'data: [DONE]\n\n' : `data: ${JSON.stringify(o)}\n\n`)).join('')
const completion = (content: string) => Response.json({ id: 'c', choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }], usage: { prompt_tokens: 7, completion_tokens: 2 } })

test('Anthropic request in, OpenAI to the upstream with its model and key, Anthropic message out', async () => {
  const r = await withGateway(() => completion('OK'))
  const res = await post(`${r.base}/v1/messages`, { model: 'my-model', max_tokens: 100, system: 'Be brief.', messages: [{ role: 'user', content: 'Say OK' }] })
  assert.equal(res.status, 200)
  const msg = (await res.json()) as Obj
  assert.equal(msg.type, 'message')
  assert.equal(msg.model, 'my-model')
  assert.deepEqual(msg.content, [{ type: 'text', text: 'OK' }])
  assert.deepEqual(msg.usage, { input_tokens: 7, output_tokens: 2 })
  assert.equal(r.calls[0].url, 'https://one.example/v1/chat/completions')
  assert.equal(r.calls[0].auth, 'Bearer k1')
  assert.equal(r.calls[0].body.model, 'model-one')
  assert.deepEqual(r.calls[0].body.messages, [
    { role: 'system', content: 'Be brief.' },
    { role: 'user', content: 'Say OK' },
  ])
  await r.close()
})

test('Anthropic streaming: translated events, usage requested from the upstream', async () => {
  const r = await withGateway(
    () =>
      new Response(
        sseOf(
          { choices: [{ index: 0, delta: { content: 'O' }, finish_reason: null }] },
          { choices: [{ index: 0, delta: { content: 'K' }, finish_reason: 'stop' }] },
          { choices: [], usage: { prompt_tokens: 9, completion_tokens: 2 } },
          '[DONE]',
        ),
        { headers: { 'content-type': 'text/event-stream' } },
      ),
  )
  const res = await post(`${r.base}/v1/messages?beta=true`, { model: 'm', max_tokens: 50, stream: true, messages: [{ role: 'user', content: 'hi' }] })
  assert.equal(res.status, 200)
  const text = await res.text()
  const names = [...text.matchAll(/^event: (.+)$/gm)].map((m) => m[1])
  assert.deepEqual(names, ['message_start', 'content_block_start', 'content_block_delta', 'content_block_delta', 'content_block_stop', 'message_delta', 'message_stop'])
  assert.match(text, /"output_tokens":2/)
  assert.deepEqual(r.calls[0].body.stream_options, { include_usage: true })
  await r.close()
})

test('OpenAI requests pass through, streaming untouched', async () => {
  const stream = sseOf({ choices: [{ index: 0, delta: { content: 'hey' }, finish_reason: 'stop' }] }, '[DONE]')
  const r = await withGateway((call) => (call.body.stream ? new Response(stream, { headers: { 'content-type': 'text/event-stream' } }) : completion('hello')))
  let res = await post(`${r.base}/v1/chat/completions`, { model: 'x', messages: [{ role: 'user', content: 'hi' }] })
  assert.equal(((await res.json()) as { choices: Array<{ message: { content: string } }> }).choices[0].message.content, 'hello')
  res = await post(`${r.base}/v1/chat/completions`, { model: 'x', stream: true, messages: [{ role: 'user', content: 'hi' }] })
  assert.equal(await res.text(), stream)
  assert.equal('stream_options' in r.calls[1].body, false)
  await r.close()
})

test('falls back to the next upstream on a retryable failure, not on a 400', async () => {
  let r = await withGateway((_c, n) => (n === 1 ? new Response('busy', { status: 503 }) : completion('from two')))
  let res = await post(`${r.base}/v1/chat/completions`, { model: 'x', messages: [{ role: 'user', content: 'hi' }] })
  assert.equal(res.status, 200)
  assert.equal(r.calls.length, 2)
  assert.equal(r.calls[1].url, 'https://two.example/v1/chat/completions')
  assert.equal(r.calls[1].auth, null)
  assert.equal(r.calls[1].body.model, 'model-two')
  await r.close()

  r = await withGateway(() => Response.json({ error: { message: 'bad tools' } }, { status: 400 }))
  res = await post(`${r.base}/v1/messages`, { model: 'x', max_tokens: 5, messages: [{ role: 'user', content: 'hi' }] })
  assert.equal(res.status, 400)
  assert.deepEqual(await res.json(), { type: 'error', error: { type: 'invalid_request_error', message: 'bad tools' } })
  assert.equal(r.calls.length, 1)
  await r.close()

  // An upstream refusing the gateway's own key is not the caller's auth problem.
  r = await withGateway(() => new Response('nope', { status: 401 }))
  res = await post(`${r.base}/v1/chat/completions`, { model: 'x', messages: [{ role: 'user', content: 'hi' }] })
  assert.equal(res.status, 502)
  await r.close()
})

test('auth token, bad bodies and unknown routes are refused in the caller format', async () => {
  const r = await withGateway(() => completion('OK'), { authToken: 's3cret' })
  let res = await post(`${r.base}/v1/messages`, { model: 'x', max_tokens: 5, messages: [{ role: 'user', content: 'hi' }] })
  assert.equal(res.status, 401)
  assert.equal(((await res.json()) as { type: string }).type, 'error')
  res = await post(`${r.base}/v1/messages`, { model: 'x', max_tokens: 5, messages: [{ role: 'user', content: 'hi' }] }, { 'x-api-key': 's3cret' })
  assert.equal(res.status, 200)
  res = await post(`${r.base}/v1/chat/completions`, { model: 'x', messages: [{ role: 'user', content: 'hi' }] }, { authorization: 'Bearer s3cret' })
  assert.equal(res.status, 200)
  res = await post(`${r.base}/v1/chat/completions`, { model: 'x', messages: [] }, { authorization: 'Bearer s3cret' })
  assert.equal(res.status, 400)
  res = await fetch(`${r.base}/v1/chat/completions`, { method: 'POST', headers: { authorization: 'Bearer s3cret' }, body: '{not json' })
  assert.equal(res.status, 400)
  res = await fetch(`${r.base}/v1/nope`)
  assert.equal(res.status, 404)
  assert.equal((await fetch(`${r.base}/health`)).status, 200)
  const models = (await (await fetch(`${r.base}/v1/models`)).json()) as { data: Array<{ id: string }> }
  assert.deepEqual(models.data.map((m) => m.id), ['model-one', 'model-two'])
  assert.equal(r.calls.length, 2)
  await r.close()
})

test('OpenRouter shape: /api/v1 path, fallback models, provider order, usage and hidden reasoning', async () => {
  // Upstreams without a forced model, so fallback models apply.
  const upstreams = [
    { baseUrl: 'https://one.example/v1', name: 'One' },
    { baseUrl: 'https://two.example/v1', name: 'Two' },
  ]
  const r = await withGateway(
    (call) =>
      call.body.model === 'busy/model'
        ? new Response('overloaded', { status: 503 })
        : Response.json({ id: 'c', model: call.body.model, choices: [{ message: { content: 'ok', reasoning_content: 'hidden' }, finish_reason: 'stop' }], usage: { prompt_tokens: 3, completion_tokens: 1 } }),
    { upstreams },
  )
  const res = await post(`${r.base}/api/v1/chat/completions`, {
    model: 'busy/model',
    models: ['good/model'],
    provider: { order: ['two'] },
    reasoning: { exclude: true },
    usage: { include: true },
    messages: [{ role: 'user', content: 'hi' }],
  })
  assert.equal(res.status, 200)
  const json = (await res.json()) as { model: string; choices: Array<{ message: Obj }> }
  assert.equal(json.model, 'good/model')
  assert.deepEqual(json.choices[0].message, { content: 'ok' })
  // busy/model tried on Two then One (order), then good/model on Two.
  assert.deepEqual(r.calls.map((c) => `${new URL(c.url).host}:${String(c.body.model)}`), ['two.example:busy/model', 'one.example:busy/model', 'two.example:good/model'])
  for (const c of r.calls) for (const k of ['models', 'provider', 'reasoning', 'usage']) assert.equal(k in c.body, false, k)
  await r.close()

  // Streaming with usage.include asks the upstream for the usage block.
  const r2 = await withGateway(() => new Response(sseOf({ choices: [{ index: 0, delta: { content: 'x' }, finish_reason: 'stop' }] }, '[DONE]')), { upstreams })
  await (await post(`${r2.base}/v1/chat/completions`, { model: 'm', stream: true, usage: { include: true }, messages: [{ role: 'user', content: 'hi' }] })).text()
  assert.deepEqual(r2.calls[0].body.stream_options, { include_usage: true })
  // Preferences that match nothing are refused before any call.
  const none = await post(`${r2.base}/v1/chat/completions`, { model: 'm', provider: { only: ['nobody'] }, messages: [{ role: 'user', content: 'hi' }] })
  assert.equal(none.status, 400)
  assert.equal(r2.calls.length, 1)
  await r2.close()
})

test('upstream helpers', async () => {
  assert.deepEqual(upstreamBody({ model: 'a', stream: true }, { baseUrl: 'x', model: 'b' }, true), { model: 'b', stream: true, stream_options: { include_usage: true } })
  assert.deepEqual(upstreamBody({ model: 'a' }, { baseUrl: 'x' }, true), { model: 'a' })
  assert.deepEqual([400, 401, 404, 408, 409, 429, 500, 503].map(isRetryableStatus), [false, false, true, true, true, true, true, true])
  const none = await callWithFallback([], {}, { signal: new AbortController().signal, includeUsage: false })
  assert.equal(none.ok, false)
})

test('Responses request in (Codex CLI), Chat to the upstream, Responses object out', async () => {
  const r = await withGateway(() => completion('OK'))
  const res = await post(`${r.base}/v1/responses`, {
    model: 'my-model',
    input: [
      { type: 'message', role: 'developer', content: [{ type: 'input_text', text: 'Be brief.' }] },
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Say OK' }] },
    ],
    store: false,
  })
  assert.equal(res.status, 200)
  const body = (await res.json()) as Obj
  assert.equal(body.object, 'response')
  assert.equal(body.model, 'my-model')
  assert.equal(body.status, 'completed')
  assert.deepEqual((body.output as Obj[])[0].content, [{ type: 'output_text', text: 'OK', annotations: [] }])
  assert.equal((body.usage as Obj).input_tokens, 7)
  assert.equal(r.calls[0].url, 'https://one.example/v1/chat/completions')
  assert.deepEqual(r.calls[0].body.messages, [
    { role: 'system', content: 'Be brief.' },
    { role: 'user', content: 'Say OK' },
  ])
  assert.deepEqual(r.calls[0].body.stream_options, undefined)
  await r.close()
})

test('Responses streaming: usage asked from the upstream, events end with response.completed', async () => {
  const r = await withGateway(
    () =>
      new Response(
        sseOf(
          { choices: [{ index: 0, delta: { content: 'OK' }, finish_reason: 'stop' }] },
          { choices: [], usage: { prompt_tokens: 9, completion_tokens: 1 } },
          '[DONE]',
        ),
        { headers: { 'content-type': 'text/event-stream' } },
      ),
  )
  const res = await post(`${r.base}/api/v1/responses`, { model: 'my-model', input: 'Say OK', stream: true })
  assert.equal(res.status, 200)
  assert.match(res.headers.get('content-type') ?? '', /text\/event-stream/)
  const text = await res.text()
  const types = [...text.matchAll(/^event: (.+)$/gm)].map((m) => m[1])
  assert.equal(types[0], 'response.created')
  assert.equal(types.at(-1), 'response.completed')
  assert.ok(text.includes('"total_tokens":10'))
  assert.deepEqual(r.calls[0].body.stream_options, { include_usage: true })
  await r.close()
})

test('Responses errors use the OpenAI error shape', async () => {
  const r = await withGateway(() => completion('OK'))
  const res = await post(`${r.base}/v1/responses`, { model: 'm', input: 'x', previous_response_id: 'resp_1' })
  assert.equal(res.status, 400)
  const body = (await res.json()) as { error: Obj }
  assert.equal(body.error.type, 'invalid_request_error')
  assert.match(String(body.error.message), /previous_response_id/)
  assert.equal(r.calls.length, 0)
  await r.close()
})

// ---------------------------------------------------------------- tool repair

const BASH_TOOL = { type: 'function', function: { name: 'Bash', parameters: { type: 'object', properties: { command: { type: 'string' }, timeout: { type: 'number' } } } } }
const brokenCall = () =>
  Response.json({ id: 'c', choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'Bash', arguments: '{"command": "ls", "timeout": "30",}' } }] }, finish_reason: 'tool_calls' }] })

test('tool repair: translated routes by default, logged; /v1/chat/completions only with all; off turns it off', async () => {
  const lines: string[] = []
  const r = await withGateway(() => brokenCall(), { log: (l) => lines.push(l) })
  const anthropicTools = [{ name: 'Bash', input_schema: BASH_TOOL.function.parameters }]
  const msg = (await (await post(`${r.base}/v1/messages`, { model: 'm', max_tokens: 50, tools: anthropicTools, messages: [{ role: 'user', content: 'ls' }] })).json()) as Obj
  assert.deepEqual((msg.content as Obj[])[0].input, { command: 'ls', timeout: 30 })
  assert.match(lines.at(-1) ?? '', / repaired=1$/)
  // Default mode: OpenAI answers pass through untouched.
  const raw = (await (await post(`${r.base}/v1/chat/completions`, { model: 'm', tools: [BASH_TOOL], messages: [{ role: 'user', content: 'ls' }] })).json()) as Obj
  assert.equal(JSON.stringify(raw).includes('\\"timeout\\": \\"30\\",}'), true)
  assert.doesNotMatch(lines.at(-1) ?? '', /repaired/)
  await r.close()

  const all = await withGateway(() => brokenCall(), { toolRepair: 'all' })
  const fixed = (await (await post(`${all.base}/v1/chat/completions`, { model: 'm', tools: [BASH_TOOL], messages: [{ role: 'user', content: 'ls' }] })).json()) as Obj
  const args = ((((fixed.choices as Obj[])[0].message as Obj).tool_calls as Obj[])[0].function as Obj).arguments
  assert.deepEqual(JSON.parse(args as string), { command: 'ls', timeout: 30 })
  await all.close()

  const off = await withGateway(() => brokenCall(), { toolRepair: 'off' })
  const none = (await (await post(`${off.base}/v1/messages`, { model: 'm', max_tokens: 50, tools: anthropicTools, messages: [{ role: 'user', content: 'ls' }] })).json()) as Obj
  assert.deepEqual((none.content as Obj[])[0].input, {})
  await off.close()
})

test('tool repair "all" on a streamed OpenAI answer: the call arrives whole and repaired', async () => {
  const r = await withGateway(
    () =>
      new Response(
        sseOf(
          { id: 'c', choices: [{ index: 0, delta: { role: 'assistant', tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'Bash', arguments: "{'command': " } }] }, finish_reason: null }] },
          { id: 'c', choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: "'pwd'}" } }] }, finish_reason: null }] },
          { id: 'c', choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] },
          '[DONE]',
        ),
        { headers: { 'content-type': 'text/event-stream' } },
      ),
    { toolRepair: 'all' },
  )
  const res = await post(`${r.base}/v1/chat/completions`, { model: 'm', stream: true, tools: [BASH_TOOL], messages: [{ role: 'user', content: 'pwd' }] })
  const text = await res.text()
  const datas = text.split('\n').filter((l) => l.startsWith('data: {')).map((l) => JSON.parse(l.slice(6)) as Obj)
  const calls = datas.flatMap((d) => (((d.choices as Obj[])[0]?.delta as Obj | undefined)?.tool_calls as Obj[] | undefined) ?? [])
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0].function, { name: 'Bash', arguments: '{"command":"pwd"}' })
  assert.ok(text.trimEnd().endsWith('data: [DONE]'))
  await r.close()
})
