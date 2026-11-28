import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createResponsesStream, openAIToResponses, responsesToOpenAI, type ResponsesContext } from '../src/responses.js'

type Obj = Record<string, unknown>

const ok = (body: Obj) => {
  const t = responsesToOpenAI(body)
  assert.ok(t.ok, t.ok ? '' : t.message)
  return t as { ok: true; body: Obj; context: ResponsesContext }
}

const sseOf = (...objs: unknown[]) => objs.map((o) => (o === '[DONE]' ? 'data: [DONE]\n\n' : `data: ${JSON.stringify(o)}\n\n`)).join('')

/** Parses Responses SSE text into its events (type + data). */
function events(text: string): Obj[] {
  return text
    .split('\n\n')
    .filter((b) => b.trim() !== '')
    .map((b) => {
      const ev = /^event: (.+)$/m.exec(b)?.[1]
      const data = JSON.parse(/^data: (.+)$/m.exec(b)![1]) as Obj
      assert.equal(data.type, ev, 'event name matches data.type')
      return data
    })
}

// A trimmed copy of what Codex CLI 0.172 sends to a custom provider.
const CODEX_TOOLS = [
  { type: 'function', name: 'exec_command', description: 'Runs a command.', strict: false, parameters: { type: 'object', properties: { cmd: { type: 'string' } }, required: ['cmd'] } },
  {
    type: 'namespace',
    name: 'multi_agent_v1',
    description: 'Sub-agents.',
    tools: [{ type: 'function', name: 'spawn_agent', description: 'Spawn one.', strict: false, parameters: { type: 'object', properties: {} } }],
  },
  { type: 'custom', name: 'apply_patch', description: 'Edit files.', format: { type: 'grammar', syntax: 'lark', definition: 'start: "*** Begin Patch"' } },
  { type: 'web_search', external_web_access: false },
]

test('a Codex request: developer text becomes the system prompt, tools are flattened, hosted tools and reasoning dropped', () => {
  const t = ok({
    model: 'qwen/qwen3.8-27b',
    stream: true,
    store: false,
    include: ['reasoning.encrypted_content'],
    reasoning: { summary: 'auto', effort: 'low' },
    tool_choice: 'auto',
    parallel_tool_calls: true,
    prompt_cache_key: 'abc',
    client_metadata: { session_id: 's' },
    max_output_tokens: 2000,
    tools: CODEX_TOOLS,
    input: [
      { type: 'message', role: 'developer', content: [{ type: 'input_text', text: 'You are Codex.' }] },
      { type: 'message', role: 'developer', content: [{ type: 'input_text', text: 'Sandbox: workspace-write.' }, { type: 'input_text', text: 'Be careful.' }] },
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'List the files.' }] },
      { type: 'reasoning', id: 'rs_1', summary: [], encrypted_content: 'opaque' },
      { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Looking.' }] },
      { type: 'function_call', call_id: 'call_1', name: 'exec_command', arguments: '{"cmd":"ls"}' },
      { type: 'function_call', call_id: 'call_2', name: 'spawn_agent', namespace: 'multi_agent_v1', arguments: '{}' },
      { type: 'function_call_output', call_id: 'call_1', output: 'a.txt\nb.txt' },
      { type: 'function_call_output', call_id: 'call_2', output: [{ type: 'input_text', text: 'spawned' }, { type: 'input_image', image_url: 'data:image/png;base64,AAAA' }] },
      { type: 'custom_tool_call', call_id: 'call_3', name: 'apply_patch', input: '*** Begin Patch\n*** End Patch' },
      { type: 'custom_tool_call_output', call_id: 'call_3', output: 'Done' },
      { type: 'web_search_call', id: 'ws_1', status: 'completed' },
      { type: 'message', role: 'developer', content: [{ type: 'input_text', text: 'Context changed.' }] },
      { type: 'message', role: 'user', content: 'Thanks' },
    ],
  })
  assert.deepEqual(t.body.messages, [
    { role: 'system', content: 'You are Codex.\n\nSandbox: workspace-write.\n\nBe careful.' },
    { role: 'user', content: 'List the files.' },
    {
      role: 'assistant',
      content: 'Looking.',
      tool_calls: [
        { id: 'call_1', type: 'function', function: { name: 'exec_command', arguments: '{"cmd":"ls"}' } },
        { id: 'call_2', type: 'function', function: { name: 'multi_agent_v1__spawn_agent', arguments: '{}' } },
      ],
    },
    { role: 'tool', tool_call_id: 'call_1', content: 'a.txt\nb.txt' },
    { role: 'tool', tool_call_id: 'call_2', content: 'spawned' },
    { role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } }] },
    { role: 'assistant', content: null, tool_calls: [{ id: 'call_3', type: 'function', function: { name: 'apply_patch', arguments: '{"input":"*** Begin Patch\\n*** End Patch"}' } }] },
    { role: 'tool', tool_call_id: 'call_3', content: 'Done' },
    { role: 'user', content: 'Context changed.' },
    { role: 'user', content: 'Thanks' },
  ])
  const tools = t.body.tools as Array<{ function: Obj }>
  assert.deepEqual(
    tools.map((x) => x.function.name),
    ['exec_command', 'multi_agent_v1__spawn_agent', 'apply_patch'],
  )
  assert.ok(String(tools[2].function.description).includes('lark grammar'))
  assert.deepEqual((tools[2].function.parameters as Obj).required, ['input'])
  assert.equal('strict' in tools[0].function, false)
  assert.equal(t.body.tool_choice, 'auto')
  assert.equal(t.body.parallel_tool_calls, true)
  assert.equal(t.body.max_tokens, 2000)
  assert.equal(t.body.reasoning_effort, 'low')
  assert.equal(t.body.stream, true)
  for (const k of ['input', 'include', 'store', 'reasoning', 'prompt_cache_key', 'client_metadata', 'max_output_tokens', 'instructions']) assert.equal(k in t.body, false, k)
  assert.deepEqual(t.context.tools['multi_agent_v1__spawn_agent'], { kind: 'function', name: 'spawn_agent', namespace: 'multi_agent_v1' })
  assert.deepEqual(t.context.tools['apply_patch'], { kind: 'custom', name: 'apply_patch' })
})

test('plain string input, instructions, json_schema output and a forced tool', () => {
  const t = ok({
    model: 'm',
    instructions: 'Be brief.',
    input: 'Hi',
    temperature: 0.2,
    text: { format: { type: 'json_schema', name: 'answer', schema: { type: 'object' }, strict: true } },
    tools: [{ type: 'function', name: 'get', parameters: { type: 'object', properties: {} } }],
    tool_choice: { type: 'function', name: 'get' },
  })
  assert.deepEqual(t.body.messages, [
    { role: 'system', content: 'Be brief.' },
    { role: 'user', content: 'Hi' },
  ])
  assert.equal(t.body.temperature, 0.2)
  assert.deepEqual(t.body.response_format, { type: 'json_schema', json_schema: { name: 'answer', schema: { type: 'object' }, strict: true } })
  assert.deepEqual(t.body.tool_choice, { type: 'function', function: { name: 'get' } })
})

test('requests that need stored state, or content we cannot carry, are refused with the field named', () => {
  const cases: Array<[Obj, string]> = [
    [{ model: 'm', input: 'x', previous_response_id: 'resp_1' }, 'previous_response_id'],
    [{ model: 'm', input: 'x', background: true }, 'background'],
    [{ model: 'm', input: [] }, 'input'],
    [{ model: 'm', input: [{ type: 'item_reference', id: 'msg_1' }] }, 'input[0]'],
    [{ model: 'm', input: [{ role: 'user', content: [{ type: 'input_file', file_id: 'f' }] }] }, 'input[0].content[0]'],
    [{ model: 'm', input: [{ role: 'user', content: [{ type: 'input_image', file_id: 'f' }] }] }, 'input[0].content[0]'],
    [{ model: 'm', input: [{ role: 'developer', content: 'only rules' }] }, 'input'],
  ]
  for (const [body, param] of cases) {
    const t = responsesToOpenAI(body)
    assert.equal(t.ok, false, JSON.stringify(body))
    if (!t.ok) assert.equal(t.param, param)
  }
})

test('non-streaming answer: text and tool calls become output items with their namespace and kind', () => {
  const { context } = ok({ model: 'm', input: 'x', tools: CODEX_TOOLS })
  const res = openAIToResponses(
    {
      choices: [
        {
          message: {
            content: '\n\nOn it.\n\n',
            reasoning_content: 'hidden',
            tool_calls: [
              { id: 'c1', type: 'function', function: { name: 'multi_agent_v1__spawn_agent', arguments: '' } },
              { id: 'c2', type: 'function', function: { name: 'apply_patch', arguments: '{"input":"*** Begin Patch"}' } },
            ],
          },
          finish_reason: 'tool_calls',
        },
      ],
      usage: { prompt_tokens: 100, completion_tokens: 20, prompt_tokens_details: { cached_tokens: 40 }, completion_tokens_details: { reasoning_tokens: 5 } },
    },
    { publicModel: 'm', context, id: 'resp_x', createdAt: 1 },
  )
  assert.equal(res.id, 'resp_x')
  assert.equal(res.object, 'response')
  assert.equal(res.status, 'completed')
  assert.equal(res.model, 'm')
  const output = res.output as Obj[]
  assert.deepEqual(output[0].content, [{ type: 'output_text', text: 'On it.', annotations: [] }])
  assert.equal(output[1].type, 'function_call')
  assert.equal(output[1].name, 'spawn_agent')
  assert.equal(output[1].namespace, 'multi_agent_v1')
  assert.equal(output[1].call_id, 'c1')
  assert.equal(output[1].arguments, '{}')
  assert.equal(output[2].type, 'custom_tool_call')
  assert.equal(output[2].input, '*** Begin Patch')
  assert.deepEqual(res.usage, {
    input_tokens: 100,
    input_tokens_details: { cached_tokens: 40 },
    output_tokens: 20,
    output_tokens_details: { reasoning_tokens: 5 },
    total_tokens: 120,
  })
  assert.ok(!JSON.stringify(res).includes('hidden'), 'reasoning is not shown')

  const cut = openAIToResponses({ choices: [{ message: { content: 'Half' }, finish_reason: 'length' }] }, { publicModel: 'm', context })
  assert.equal(cut.status, 'incomplete')
  assert.deepEqual(cut.incomplete_details, { reason: 'max_output_tokens' })
})

test('streaming: created first, text deltas as they come, tool items whole at the end, completed with usage', () => {
  const { context } = ok({ model: 'm', input: 'x', tools: CODEX_TOOLS })
  const s = createResponsesStream({ publicModel: 'm', context, responseId: 'resp_s' })
  const upstream = sseOf(
    { choices: [{ index: 0, delta: { reasoning_content: 'thinking' }, finish_reason: null }] },
    { choices: [{ index: 0, delta: { content: '\nRun' }, finish_reason: null }] },
    { choices: [{ index: 0, delta: { content: 'ning ls.' }, finish_reason: null }] },
    { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: 'c1', function: { name: 'exec_command', arguments: '{"cmd"' } }] }, finish_reason: null }] },
    { choices: [{ index: 0, delta: { tool_calls: [{ index: 1, id: 'c2', function: { name: 'apply_patch', arguments: '{"input":"P"}' } }] }, finish_reason: null }] },
    { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: ':"ls"}' } }] }, finish_reason: 'tool_calls' }] },
    { choices: [], usage: { prompt_tokens: 50, completion_tokens: 10 } },
    '[DONE]',
  )
  // Split mid-line to check buffering.
  const out = s.push(upstream.slice(0, 101)) + s.push(upstream.slice(101)) + s.flush() + s.end(false)
  const evs = events(out)
  assert.deepEqual(
    evs.map((e) => e.type),
    [
      'response.created',
      'response.in_progress',
      'response.output_item.added',
      'response.content_part.added',
      'response.output_text.delta',
      'response.output_text.delta',
      'response.output_text.done',
      'response.content_part.done',
      'response.output_item.done',
      'response.output_item.added',
      'response.function_call_arguments.delta',
      'response.function_call_arguments.done',
      'response.output_item.done',
      'response.output_item.added',
      'response.custom_tool_call_input.delta',
      'response.custom_tool_call_input.done',
      'response.output_item.done',
      'response.completed',
    ],
  )
  assert.deepEqual(
    evs.map((e) => e.sequence_number),
    evs.map((_, i) => i),
  )
  assert.equal((evs[0].response as Obj).id, 'resp_s')
  assert.deepEqual(
    evs.filter((e) => e.type === 'response.output_text.delta').map((e) => e.delta),
    ['Run', 'ning ls.'],
  )
  const done = evs.filter((e) => e.type === 'response.output_item.done').map((e) => e.item as Obj)
  assert.deepEqual(done[0].content, [{ type: 'output_text', text: 'Running ls.', annotations: [] }])
  assert.equal(done[1].type, 'function_call')
  assert.equal(done[1].arguments, '{"cmd":"ls"}')
  assert.equal(done[1].call_id, 'c1')
  assert.equal(done[2].type, 'custom_tool_call')
  assert.equal(done[2].input, 'P')
  const completed = evs.at(-1)!.response as Obj
  assert.equal(completed.status, 'completed')
  assert.equal((completed.output as Obj[]).length, 3)
  assert.deepEqual((completed.usage as Obj).total_tokens, 60)
  assert.equal(s.stats.usage?.promptTokens, 50)
  assert.ok(!out.includes('thinking'), 'reasoning is not shown')
})

test('streaming: a cut answer ends in response.failed (retryable), a max-tokens stop in response.incomplete', () => {
  const { context } = ok({ model: 'm', input: 'x' })
  const cut = createResponsesStream({ publicModel: 'm', context })
  const evs = events(cut.push(sseOf({ choices: [{ index: 0, delta: { content: 'Hal' }, finish_reason: null }] })) + cut.end(true))
  const failed = evs.at(-1)!
  assert.equal(failed.type, 'response.failed')
  assert.equal(((failed.response as Obj).error as Obj).code, 'server_error')

  const long = createResponsesStream({ publicModel: 'm', context })
  const evs2 = events(long.push(sseOf({ choices: [{ index: 0, delta: { content: 'Half' }, finish_reason: 'length' }] }, '[DONE]')) + long.end(false))
  const last = evs2.at(-1)!
  assert.equal(last.type, 'response.incomplete')
  assert.deepEqual((last.response as Obj).incomplete_details, { reason: 'max_output_tokens' })
})

test('streaming: while the model only reasons, response.in_progress keeps the connection alive', () => {
  const { context } = ok({ model: 'm', input: 'x' })
  let t = 0
  const s = createResponsesStream({ publicModel: 'm', context, now: () => t, pingEveryMs: 5000 })
  const think = sseOf({ choices: [{ index: 0, delta: { reasoning_content: 'hmm' }, finish_reason: null }] })
  const first = events(s.push(think)).map((e) => e.type)
  assert.deepEqual(first, ['response.created', 'response.in_progress'])
  t = 3000
  assert.equal(s.push(think), '')
  t = 6000
  assert.deepEqual(
    events(s.push(think)).map((e) => e.type),
    ['response.in_progress'],
  )
})

// ---------------------------------------------------------------- tool repair

test('broken function arguments are repaired with the schemas from the request, streaming and not', () => {
  const tools = [{ type: 'function', name: 'exec_command', parameters: { type: 'object', properties: { cmd: { type: 'string' }, timeout_ms: { type: 'number' } }, required: ['cmd'] } }]
  const { context } = ok({ model: 'm', input: 'list files', tools })
  assert.deepEqual(Object.keys(context.schemas ?? {}), ['exec_command'])

  let streamed = 0
  const s = createResponsesStream({ publicModel: 'm', context, repair: { onRepair: () => streamed++ } })
  const evs = events(
    s.push(
      sseOf(
        { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'exec_command', arguments: '{"cmd": "ls -la", "timeout_ms": "3000",' } }] }, finish_reason: null }] },
        { choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] },
        '[DONE]',
      ),
    ) + s.end(false),
  )
  const done = evs.find((e) => e.type === 'response.function_call_arguments.done')!
  assert.deepEqual(JSON.parse(done.arguments as string), { cmd: 'ls -la', timeout_ms: 3000 })
  assert.equal(streamed, 1)

  const json = { choices: [{ message: { role: 'assistant', tool_calls: [{ id: 'call_2', type: 'function', function: { name: 'exec_command', arguments: '```json\n{"cmd": "pwd"}\n```' } }] }, finish_reason: 'tool_calls' }] }
  const out = openAIToResponses(json, { publicModel: 'm', context })
  assert.deepEqual(JSON.parse(((out.output as Obj[])[0]).arguments as string), { cmd: 'pwd' })
})
