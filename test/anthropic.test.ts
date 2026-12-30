import { test } from 'node:test'
import assert from 'node:assert/strict'
import { anthropicError, anthropicToOpenAI, createAnthropicStream, openAIToAnthropic, stopReason, toolArgsJson } from '../src/anthropic.js'

type Obj = Record<string, unknown>

const ok = (body: Obj) => {
  const r = anthropicToOpenAI(body)
  if (!r.ok) throw new Error(r.message)
  return r.body
}

/** Parses Anthropic SSE text into [event, data] pairs. */
const events = (text: string) =>
  text
    .split('\n\n')
    .filter((b) => b.trim() !== '')
    .map((b) => {
      const ev = /^event: (.+)$/m.exec(b)?.[1] ?? ''
      const data = JSON.parse(/^data: (.+)$/m.exec(b)?.[1] ?? 'null') as Obj
      assert.equal(data.type, ev, 'event name matches data.type')
      return { ev, data }
    })

const chunk = (delta: Obj, finish: string | null = null) => `data: ${JSON.stringify({ id: 'c', model: 'src', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`
const usageChunk = (p: number, c: number) => `data: ${JSON.stringify({ id: 'c', model: 'src', choices: [], usage: { prompt_tokens: p, completion_tokens: c } })}\n\n`
const DONE = 'data: [DONE]\n\n'

// ---------------------------------------------------------------- request

test('system blocks, text, tool use and tool results translate to OpenAI messages in order', () => {
  const body = ok({
    model: 'test/model',
    max_tokens: 500,
    system: [
      { type: 'text', text: 'You are a coding agent.' },
      { type: 'text', text: 'Be brief.', cache_control: { type: 'ephemeral' } },
    ],
    messages: [
      { role: 'user', content: 'Read a.txt' },
      {
        role: 'assistant',
        content: [
          { type: 'thinking', thinking: 'hmm', signature: 'sig' },
          { type: 'text', text: 'Reading it.' },
          { type: 'tool_use', id: 'toolu_1', name: 'Read', input: { path: 'a.txt' } },
        ],
      },
      {
        role: 'user',
        content: [
          { type: 'tool_result', tool_use_id: 'toolu_1', content: [{ type: 'text', text: 'hello' }] },
          { type: 'text', text: 'Now summarise it.' },
        ],
      },
    ],
  })
  assert.deepEqual(body.messages, [
    { role: 'system', content: 'You are a coding agent.\n\nBe brief.' },
    { role: 'user', content: 'Read a.txt' },
    {
      role: 'assistant',
      content: 'Reading it.',
      tool_calls: [{ id: 'toolu_1', type: 'function', function: { name: 'Read', arguments: '{"path":"a.txt"}' } }],
    },
    { role: 'tool', tool_call_id: 'toolu_1', content: 'hello' },
    { role: 'user', content: 'Now summarise it.' },
  ])
  assert.equal(body.max_tokens, 500)
})

test('mid-conversation system messages never land after the first message (open models refuse that)', () => {
  const body = ok({
    model: 'm',
    system: 'Top.',
    messages: [
      { role: 'system', content: 'Early note.' },
      { role: 'user', content: 'Hi' },
      { role: 'assistant', content: 'Hello' },
      { role: 'user', content: 'Do it' },
      { role: 'system', content: [{ type: 'text', text: 'Terse mode.' }] },
    ],
  })
  const m = body.messages as Obj[]
  assert.deepEqual(m, [
    { role: 'system', content: 'Top.\n\nEarly note.' },
    { role: 'user', content: 'Hi' },
    { role: 'assistant', content: 'Hello' },
    { role: 'user', content: 'Do it' },
    { role: 'user', content: 'Terse mode.' },
  ])
  assert.equal(m.filter((x) => x.role === 'system').length, 1)
  // Without a top-level system, an early system message becomes the first one.
  assert.deepEqual((ok({ model: 'm', messages: [{ role: 'system', content: 'S' }, { role: 'user', content: 'U' }] }).messages as Obj[])[0], { role: 'system', content: 'S' })
})

test('assistant turn with only a tool call has null content; images become image parts', () => {
  const body = ok({
    model: 'm',
    messages: [
      { role: 'user', content: [{ type: 'text', text: 'What is this?' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAA' } }] },
      { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'Shot', input: {} }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'image', source: { type: 'url', url: 'https://x/y.png' } }] }] },
    ],
  })
  const m = body.messages as Obj[]
  assert.deepEqual(m[0], {
    role: 'user',
    content: [
      { type: 'text', text: 'What is this?' },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,AAA' } },
    ],
  })
  assert.equal(m[1].content, null)
  assert.deepEqual(m[2], { role: 'tool', tool_call_id: 't1', content: '' })
  assert.deepEqual(m[3], { role: 'user', content: [{ type: 'image_url', image_url: { url: 'https://x/y.png' } }] })
})

test('a failed tool result keeps its error: OpenAI tool messages have no is_error flag', () => {
  const body = ok({
    model: 'm',
    messages: [
      { role: 'user', content: 'run it' },
      { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'false' } }] },
      {
        role: 'user',
        content: [
          { type: 'tool_result', tool_use_id: 't1', is_error: true, content: [{ type: 'text', text: 'exit code 1' }] },
          { type: 'tool_result', tool_use_id: 't2', is_error: true, content: '' },
          { type: 'tool_result', tool_use_id: 't3', is_error: true, content: 'Error: already said so' },
          { type: 'tool_result', tool_use_id: 't4', is_error: false, content: 'fine' },
        ],
      },
    ],
  })
  const m = body.messages as Obj[]
  assert.deepEqual(m.slice(2), [
    { role: 'tool', tool_call_id: 't1', content: 'Error: exit code 1' },
    { role: 'tool', tool_call_id: 't2', content: 'Error' },
    { role: 'tool', tool_call_id: 't3', content: 'Error: already said so' },
    { role: 'tool', tool_call_id: 't4', content: 'fine' },
  ])
})

test('tools and tool_choice map over; server tools and Anthropic-only fields are dropped', () => {
  const body = ok({
    model: 'm',
    max_tokens: 10,
    stream: true,
    temperature: 0.2,
    top_p: 0.9,
    top_k: 5,
    stop_sequences: ['END'],
    metadata: { user_id: 'u' },
    thinking: { type: 'adaptive' },
    service_tier: 'auto',
    messages: [{ role: 'user', content: 'hi' }],
    tools: [
      { name: 'Bash', description: 'Run a command', input_schema: { type: 'object', properties: { command: { type: 'string' } } } },
      { type: 'web_search_20260209', name: 'web_search' },
    ],
    tool_choice: { type: 'any', disable_parallel_tool_use: true },
  })
  assert.deepEqual(body.tools, [
    { type: 'function', function: { name: 'Bash', description: 'Run a command', parameters: { type: 'object', properties: { command: { type: 'string' } } } } },
  ])
  assert.equal(body.tool_choice, 'required')
  assert.equal(body.parallel_tool_calls, false)
  assert.deepEqual(body.stop, ['END'])
  assert.equal(body.stream, true)
  assert.equal(body.temperature, 0.2)
  assert.equal(body.top_p, 0.9)
  for (const k of ['top_k', 'metadata', 'thinking', 'service_tier', 'stop_sequences', 'system']) assert.equal(k in body, false, k)

  assert.equal(ok({ model: 'm', messages: [{ role: 'user', content: 'x' }], tools: [{ name: 'A', input_schema: {} }], tool_choice: { type: 'auto' } }).tool_choice, 'auto')
  assert.equal(ok({ model: 'm', messages: [{ role: 'user', content: 'x' }], tools: [{ name: 'A', input_schema: {} }], tool_choice: { type: 'none' } }).tool_choice, 'none')
  assert.deepEqual(ok({ model: 'm', messages: [{ role: 'user', content: 'x' }], tools: [{ name: 'A', input_schema: {} }], tool_choice: { type: 'tool', name: 'A' } }).tool_choice, {
    type: 'function',
    function: { name: 'A' },
  })
  // No translatable tool: no tools and no tool_choice at all.
  const none = ok({ model: 'm', messages: [{ role: 'user', content: 'x' }], tools: [{ type: 'web_search_20260209', name: 'web_search' }], tool_choice: { type: 'any' } })
  assert.equal('tools' in none, false)
  assert.equal('tool_choice' in none, false)
})

test('bad requests are refused with the field at fault', () => {
  const bad = (body: Obj) => {
    const r = anthropicToOpenAI(body)
    assert.equal(r.ok, false)
    return r.ok ? '' : r.param
  }
  assert.equal(bad({ model: 'm', messages: [] }), 'messages')
  assert.equal(bad({ model: 'm' }), 'messages')
  assert.equal(bad({ model: 'm', messages: [{ role: 'tool', content: 'x' }] }), 'messages[0]')
  assert.equal(bad({ model: 'm', messages: [{ role: 'user', content: [{ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: 'x' } }] }] }), 'messages[0].content[0]')
  assert.equal(bad({ model: 'm', messages: [{ role: 'user', content: [{ type: 'mystery' }] }] }), 'messages[0].content[0]')
  // A plain-text document is fine.
  assert.equal(ok({ model: 'm', messages: [{ role: 'user', content: [{ type: 'document', source: { type: 'text', media_type: 'text/plain', data: 'notes' } }] }] }).messages instanceof Array, true)
})

// ---------------------------------------------------------------- response

test('non-streaming answer: text and tool calls become blocks, usage and stop reason map', () => {
  const msg = openAIToAnthropic(
    {
      choices: [
        {
          message: { role: 'assistant', content: 'Running it.', reasoning_content: 'secret', tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'Bash', arguments: '{"command":"ls"}' } }] },
          finish_reason: 'tool_calls',
        },
      ],
      usage: { prompt_tokens: 120, completion_tokens: 30 },
    },
    'test/model',
    'msg_1',
  )
  assert.deepEqual(msg, {
    id: 'msg_1',
    type: 'message',
    role: 'assistant',
    model: 'test/model',
    content: [
      { type: 'text', text: 'Running it.' },
      { type: 'tool_use', id: 'call_1', name: 'Bash', input: { command: 'ls' } },
    ],
    stop_reason: 'tool_use',
    stop_sequence: null,
    usage: { input_tokens: 120, output_tokens: 30 },
  })
  assert.equal(stopReason('length', false), 'max_tokens')
  assert.equal(stopReason('stop', false), 'end_turn')
  assert.equal(stopReason('stop', true), 'tool_use')
  assert.equal(toolArgsJson(''), '{}')
  assert.equal(toolArgsJson('{"a":'), '{}')
  assert.equal(toolArgsJson('[1]'), '{}')
  assert.equal(toolArgsJson(' {"a":1} '), '{"a":1}')
})

test('errors use the Anthropic shape and types', () => {
  assert.deepEqual(anthropicError(402, 'Top up'), { type: 'error', error: { type: 'billing_error', message: 'Top up' } })
  const types = [400, 401, 402, 403, 404, 413, 429, 500, 502, 503, 529].map((s) => anthropicError(s, '').error.type)
  assert.deepEqual(types, [
    'invalid_request_error',
    'authentication_error',
    'billing_error',
    'permission_error',
    'not_found_error',
    'request_too_large',
    'rate_limit_error',
    'api_error',
    'api_error',
    'api_error',
    'overloaded_error',
  ])
})

// ---------------------------------------------------------------- streaming

test('text stream: message_start, one text block, message_delta with usage, message_stop', () => {
  const s = createAnthropicStream({ publicModel: 'test/model', messageId: 'msg_1' })
  let out = s.push(chunk({ role: 'assistant', content: '' }) + chunk({ content: 'Hel' }))
  out += s.push(chunk({ content: 'lo' }) + chunk({}, 'stop'))
  out += s.push(usageChunk(12, 3) + DONE)
  out += s.flush() + s.end(false)
  const ev = events(out)
  assert.deepEqual(
    ev.map((e) => e.ev),
    ['message_start', 'content_block_start', 'content_block_delta', 'content_block_delta', 'content_block_stop', 'message_delta', 'message_stop'],
  )
  assert.equal((ev[0].data.message as Obj).id, 'msg_1')
  assert.equal((ev[0].data.message as Obj).model, 'test/model')
  assert.deepEqual(ev[1].data, { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } })
  assert.deepEqual(ev[2].data.delta, { type: 'text_delta', text: 'Hel' })
  assert.deepEqual(ev[5].data, { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { input_tokens: 12, output_tokens: 3 } })
  // Usage is read from the upstream stream, as for OpenAI callers.
  assert.deepEqual(s.stats.usage, { promptTokens: 12, completionTokens: 3 })
  assert.equal(s.stats.generatedBytes, 5)
})

test('tool calls split across chunks arrive whole, one tool_use block each, after the text', () => {
  const s = createAnthropicStream({ publicModel: 'm', messageId: 'msg_1' })
  let out = s.push(chunk({ content: 'Checking.' }))
  out += s.push(chunk({ tool_calls: [{ index: 0, id: 'call_a', type: 'function', function: { name: 'Read', arguments: '{"pa' } }] }))
  out += s.push(chunk({ tool_calls: [{ index: 1, id: 'call_b', type: 'function', function: { name: 'Bash', arguments: '' } }] }))
  out += s.push(chunk({ tool_calls: [{ index: 0, function: { arguments: 'th":"a.txt"}' } }] }))
  out += s.push(chunk({ tool_calls: [{ index: 1, function: { arguments: '{"command":"ls"}' } }] }))
  out += s.push(chunk({}, 'tool_calls') + usageChunk(50, 20) + DONE)
  out += s.flush() + s.end(false)
  const ev = events(out)
  const starts = ev.filter((e) => e.ev === 'content_block_start').map((e) => e.data)
  assert.deepEqual(starts, [
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'call_a', name: 'Read', input: {} } },
    { type: 'content_block_start', index: 2, content_block: { type: 'tool_use', id: 'call_b', name: 'Bash', input: {} } },
  ])
  const json = ev.filter((e) => (e.data.delta as Obj | undefined)?.type === 'input_json_delta').map((e) => (e.data.delta as Obj).partial_json)
  assert.deepEqual(json, ['{"path":"a.txt"}', '{"command":"ls"}'])
  const delta = ev.find((e) => e.ev === 'message_delta')!.data
  assert.equal((delta.delta as Obj).stop_reason, 'tool_use')
  // Every block that starts also stops, in order.
  const stops = ev.filter((e) => e.ev === 'content_block_stop').map((e) => e.data.index)
  assert.deepEqual(stops, [0, 1, 2])
})

test('reasoning-only stretches send pings; reasoning is counted but not shown', () => {
  let t = 0
  const s = createAnthropicStream({ publicModel: 'm', now: () => t, pingEveryMs: 5000 })
  let out = s.push(chunk({ reasoning_content: 'thinking a lot' }))
  assert.deepEqual(events(out).map((e) => e.ev), ['message_start'])
  t = 3000
  assert.equal(s.push(chunk({ reasoning_content: 'more' })), '')
  t = 6000
  out = s.push(chunk({ reasoning_content: 'still' }))
  assert.deepEqual(events(out).map((e) => e.ev), ['ping'])
  assert.ok(s.stats.generatedBytes > 0)
  assert.equal(s.stats.sawOutput, true)
})

test('a stream cut before the answer finished ends with an error event, not a fake end', () => {
  const s = createAnthropicStream({ publicModel: 'm' })
  let out = s.push(chunk({ content: 'Half an ans' }))
  out += s.flush() + s.end(true)
  const ev = events(out)
  assert.deepEqual(
    ev.map((e) => e.ev),
    ['message_start', 'content_block_start', 'content_block_delta', 'content_block_stop', 'error'],
  )
  assert.equal((ev[4].data.error as Obj).type, 'api_error')
  // Same when the source just stops without a finish reason.
  const s2 = createAnthropicStream({ publicModel: 'm' })
  const ev2 = events(s2.push(chunk({ content: 'x' })) + s2.flush() + s2.end(false))
  assert.equal(ev2.at(-1)?.ev, 'error')
})

test('blank lines before the answer are dropped, later ones are kept', () => {
  const s = createAnthropicStream({ publicModel: 'm' })
  const out = s.push(chunk({ content: '\n\n' }) + chunk({ content: '\nHola' }) + chunk({ content: '\n\nAdiós' }, 'stop') + DONE)
  const texts = events(out)
    .filter((e) => (e.data.delta as Obj | undefined)?.type === 'text_delta')
    .map((e) => (e.data.delta as Obj).text)
  assert.deepEqual(texts, ['Hola', '\n\nAdiós'])
  const msg = openAIToAnthropic({ choices: [{ message: { content: '\n\n2+3 is 5.' }, finish_reason: 'stop' }] }, 'm')
  assert.deepEqual(msg.content, [{ type: 'text', text: '2+3 is 5.' }])
})

test('a finished answer without [DONE] still closes properly; nothing is sent twice', () => {
  const s = createAnthropicStream({ publicModel: 'm' })
  let out = s.push(chunk({ content: 'ok' }, 'stop') + usageChunk(1, 1))
  out += s.flush() + s.end(false)
  assert.equal(events(out).at(-1)?.ev, 'message_stop')
  assert.equal(s.end(false), '')
  assert.equal(s.push(chunk({ content: 'late' })), '')
})

// ---------------------------------------------------------------- tool repair

const BASH_SCHEMA = { type: 'object', properties: { command: { type: 'string' }, timeout: { type: 'number' } }, required: ['command'] }
const toolJson = (out: string) =>
  events(out)
    .filter((e) => (e.data.delta as Obj | undefined)?.type === 'input_json_delta')
    .map((e) => JSON.parse((e.data.delta as Obj).partial_json as string) as Obj)

test('broken tool arguments are repaired in the stream (syntax and schema), and each repair is reported', () => {
  const names: string[] = []
  const s = createAnthropicStream({ publicModel: 'm', repair: { schemas: { Bash: BASH_SCHEMA }, onRepair: (n) => names.push(n) } })
  let out = s.push(chunk({ tool_calls: [{ index: 0, id: 'call_a', type: 'function', function: { name: 'Bash', arguments: '{"command": "echo "hi"\nls", ' } }] }))
  out += s.push(chunk({ tool_calls: [{ index: 0, function: { arguments: '"timeout": "5000",}' } }] }))
  out += s.push(chunk({ tool_calls: [{ index: 1, id: 'call_b', type: 'function', function: { name: 'Read', arguments: '{"path":"a.txt"}' } }] }))
  out += s.push(chunk({}, 'tool_calls') + DONE) + s.flush() + s.end(false)
  assert.deepEqual(toolJson(out), [{ command: 'echo "hi"\nls', timeout: 5000 }, { path: 'a.txt' }])
  assert.deepEqual(names, ['Bash'], 'only the broken call counts as repaired')
})

test('an answer cut by the token limit is never repaired; repair off keeps the old behaviour', () => {
  const cut = createAnthropicStream({ publicModel: 'm' })
  let out = cut.push(chunk({ tool_calls: [{ index: 0, id: 'call_a', type: 'function', function: { name: 'Write', arguments: '{"content": "half a fi' } }] }))
  out += cut.push(chunk({}, 'length') + DONE) + cut.flush() + cut.end(false)
  assert.deepEqual(toolJson(out), [{}])
  assert.equal((events(out).find((e) => e.ev === 'message_delta')!.data.delta as Obj).stop_reason, 'max_tokens')

  const off = createAnthropicStream({ publicModel: 'm', repair: { enabled: false } })
  out = off.push(chunk({ tool_calls: [{ index: 0, id: 'call_a', type: 'function', function: { name: 'Bash', arguments: '{"command": "ls",}' } }] }))
  out += off.push(chunk({}, 'tool_calls') + DONE) + off.flush() + off.end(false)
  assert.deepEqual(toolJson(out), [{}])
})

test('non-streaming answers are repaired the same way', () => {
  let count = 0
  const json = {
    choices: [
      {
        message: { role: 'assistant', content: null, tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'Bash', arguments: "{'command': 'ls', 'timeout': '10'}" } }] },
        finish_reason: 'tool_calls',
      },
    ],
  }
  const msg = openAIToAnthropic(json, 'm', 'msg_1', { schemas: { Bash: BASH_SCHEMA }, onRepair: () => count++ })
  assert.deepEqual((msg.content as Obj[])[0].input, { command: 'ls', timeout: 10 })
  assert.equal(count, 1)
  // Without options, syntax is still repaired (no schema fixes).
  assert.deepEqual(((openAIToAnthropic(json, 'm').content as Obj[])[0]).input, { command: 'ls', timeout: '10' })
})

// ── prompt caching ──

const CC = { type: 'ephemeral' }
const cachedReq = () => ({
  model: 'm',
  max_tokens: 100,
  system: [
    { type: 'text', text: 'You are Claude Code.' },
    { type: 'text', text: 'Project rules.', cache_control: CC },
  ],
  messages: [
    { role: 'user', content: [{ type: 'text', text: 'Read the file.' }] },
    { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'read', input: { path: 'a.ts' } }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'file text', cache_control: CC }] },
    { role: 'user', content: [{ type: 'text', text: 'Now fix it.', cache_control: CC }] },
  ],
})

test('cache_control is dropped by default: the translation is unchanged', () => {
  const t = anthropicToOpenAI(cachedReq())
  assert.ok(t.ok)
  if (!t.ok) return
  const msgs = t.body.messages as Obj[]
  assert.equal(msgs[0].content, 'You are Claude Code.\n\nProject rules.')
  assert.equal(msgs[3].content, 'file text')
  assert.equal(msgs[4].content, 'Now fix it.')
  assert.ok(!JSON.stringify(t.body).includes('cache_control'))
})

test('keepCacheControl: marked system, tool-result and text blocks keep an ephemeral marker on their text part', () => {
  const t = anthropicToOpenAI(cachedReq(), { keepCacheControl: true })
  assert.ok(t.ok)
  if (!t.ok) return
  const msgs = t.body.messages as Obj[]
  assert.deepEqual(msgs[0].content, [{ type: 'text', text: 'You are Claude Code.\n\nProject rules.', cache_control: CC }])
  assert.deepEqual(msgs[3], { role: 'tool', tool_call_id: 't1', content: [{ type: 'text', text: 'file text', cache_control: CC }] })
  assert.deepEqual(msgs[4].content, [{ type: 'text', text: 'Now fix it.', cache_control: CC }])
  // Unmarked user text stays a plain string.
  assert.equal(msgs[1].content, 'Read the file.')
})

test('keepCacheControl: at most 4 markers, the last ones; a later system message joins the marked system part', () => {
  const req = {
    model: 'm',
    system: [{ type: 'text', text: 'S', cache_control: CC }],
    messages: [
      { role: 'system', content: 'Extra system.' },
      ...[1, 2, 3, 4, 5].map((n) => ({ role: 'user', content: [{ type: 'text', text: `u${n}`, cache_control: CC }] })),
    ],
  }
  const t = anthropicToOpenAI(req, { keepCacheControl: true })
  assert.ok(t.ok)
  if (!t.ok) return
  const msgs = t.body.messages as Obj[]
  assert.equal(((msgs[0].content as Obj[])[0] as Obj).text, 'S\n\nExtra system.')
  const marks = JSON.stringify(t.body).split('"cache_control"').length - 1
  assert.equal(marks, 4)
  assert.ok(!('cache_control' in (msgs[0].content as Obj[])[0]), 'the oldest marker (system) is the one removed')
})

test('cached prompt tokens come back as cache_read_input_tokens, input_tokens without them', () => {
  const json = { choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1000, completion_tokens: 5, prompt_tokens_details: { cached_tokens: 800 } } }
  const out = openAIToAnthropic(json, 'm')
  assert.deepEqual(out.usage, { input_tokens: 200, output_tokens: 5, cache_read_input_tokens: 800 })
  const plain = openAIToAnthropic({ ...json, usage: { prompt_tokens: 10, completion_tokens: 2 } }, 'm')
  assert.deepEqual(plain.usage, { input_tokens: 10, output_tokens: 2 })
})
