// Property-based tests: fast-check generates many inputs per run (random text,
// random JSON, random network chunk boundaries) and checks rules that must hold
// for every one of them. A failure prints the seed and the smallest input found.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fc from 'fast-check'
import { anthropicToOpenAI } from '../src/anthropic.js'
import { repairToolArguments } from '../src/repair.js'
import { createSseRewriter } from '../src/sse.js'
import { createToolCallRepairStream } from '../src/toolcalls.js'

type Obj = Record<string, unknown>

/** Any text, including emoji, CJK and other characters outside the BMP. */
const anyText = fc.string({ unit: 'binary', maxLength: 40 })

/** Cut points as fractions of the length, so they fit any string. */
const cuts = fc.array(fc.integer({ min: 0, max: 10_000 }), { maxLength: 12 })

/** Splits `text` at the given fractional cut points (in UTF-16 units, so a pair can be split too). */
function split(text: string, fractions: number[]): string[] {
  const at = [...new Set(fractions.map((f) => Math.floor((f / 10_000) * text.length)))].sort((a, b) => a - b)
  const parts: string[] = []
  let prev = 0
  for (const p of at) {
    parts.push(text.slice(prev, p))
    prev = p
  }
  parts.push(text.slice(prev))
  return parts
}

/** A JSON object, as tool-call arguments look. */
const argsObject = fc.dictionary(fc.string({ maxLength: 8 }), fc.jsonValue({ maxDepth: 2 }), { maxKeys: 5 })

const isPlainObject = (v: unknown) => v !== null && typeof v === 'object' && !Array.isArray(v)

// ---------------------------------------------------------------- streaming

const sseEvent = fc.oneof(
  anyText.map((s) => `data: ${JSON.stringify({ id: 'c1', model: 'upstream', choices: [{ index: 0, delta: { content: s }, finish_reason: null }] })}\n\n`),
  anyText.map((s) => `data: ${JSON.stringify({ id: 'c1', model: 'upstream', choices: [{ index: 0, delta: { reasoning: s }, finish_reason: null }] })}\n\n`),
  fc
    .record({ p: fc.nat(10_000), c: fc.nat(10_000) })
    .map(({ p, c }) => `data: ${JSON.stringify({ id: 'c1', model: 'upstream', choices: [], usage: { prompt_tokens: p, completion_tokens: c } })}\n\n`),
  fc.constant(': keep-alive\n\n'),
  fc.constant('data: not json\n'),
  fc.constant('\r\n'),
)

test('SSE rewriter: output and stats do not depend on where the network splits the stream', () => {
  fc.assert(
    fc.property(
      fc.array(sseEvent, { maxLength: 12 }),
      fc.boolean(),
      cuts,
      fc.record({ callerWantsUsage: fc.boolean(), stripReasoning: fc.boolean(), publicModel: fc.option(fc.string({ maxLength: 10 }), { nil: undefined }) }),
      (events, done, fractions, opts) => {
        const stream = events.join('') + (done ? 'data: [DONE]\n\n' : '')
        const whole = createSseRewriter(opts)
        const expected = whole.push(stream) + whole.flush()
        const pieces = createSseRewriter(opts)
        let got = ''
        for (const part of split(stream, fractions)) got += pieces.push(part)
        got += pieces.flush()
        assert.equal(got, expected)
        assert.deepEqual(pieces.stats, whole.stats)
      },
    ),
  )
})

test('tool-call stream: arguments split across any deltas and network chunks come out whole and unchanged', () => {
  fc.assert(
    fc.property(argsObject, cuts, cuts, (obj, argCuts, netCuts) => {
      const args = JSON.stringify(obj)
      const fragments = split(args, argCuts)
      const chunk = (delta: Obj, finish: string | null = null) =>
        `data: ${JSON.stringify({ id: 'c1', model: 'm', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`
      const stream =
        fragments
          .map((f, i) =>
            chunk({ tool_calls: [i === 0 ? { index: 0, id: 'call_1', type: 'function', function: { name: 'edit', arguments: f } } : { index: 0, function: { arguments: f } }] }),
          )
          .join('') +
        chunk({}, 'tool_calls') +
        'data: [DONE]\n\n'

      const run = (parts: string[]) => {
        const s = createToolCallRepairStream({ enabled: true })
        return parts.map((p) => s.push(p)).join('') + s.flush()
      }
      const out = run([stream])
      assert.equal(run(split(stream, netCuts)), out)

      const calls = out
        .split('\n')
        .filter((l) => l.startsWith('data: {'))
        .map((l) => JSON.parse(l.slice(6)) as Obj)
        .flatMap((o) => ((o.choices as Obj[])[0]?.delta as Obj | undefined)?.tool_calls ?? []) as Obj[]
      assert.equal(calls.length, 1)
      assert.equal(calls[0].id, 'call_1')
      assert.deepEqual(calls[0].function, { name: 'edit', arguments: args })
    }),
  )
})

// ---------------------------------------------------------------- tool-call repair

test('repair: valid JSON object arguments are passed through as they are', () => {
  fc.assert(
    fc.property(argsObject, (obj) => {
      const args = JSON.stringify(obj)
      assert.deepEqual(repairToolArguments(args), { json: args, repaired: false })
    }),
  )
})

/** Broken arguments: random text, a valid object cut short, or one with a character removed or added. */
const brokenArgs = fc.oneof(
  anyText,
  fc.tuple(argsObject, fc.integer({ min: 0, max: 10_000 })).map(([o, f]) => {
    const s = JSON.stringify(o)
    return s.slice(0, Math.floor((f / 10_000) * s.length))
  }),
  fc.tuple(argsObject, fc.integer({ min: 0, max: 10_000 })).map(([o, f]) => {
    const s = JSON.stringify(o)
    const i = Math.floor((f / 10_000) * s.length)
    return s.slice(0, i) + s.slice(i + 1)
  }),
  fc.tuple(argsObject, fc.integer({ min: 0, max: 10_000 }), fc.constantFrom('"', ',', '{', '}', '[', ']', ':', '\\', '\n')).map(([o, f, c]) => {
    const s = JSON.stringify(o)
    const i = Math.floor((f / 10_000) * s.length)
    return s.slice(0, i) + c + s.slice(i)
  }),
)

test('repair: never throws, and returns either null or a JSON object', () => {
  fc.assert(
    fc.property(brokenArgs, (args) => {
      const r = repairToolArguments(args)
      if (r === null) return
      assert.ok(isPlainObject(JSON.parse(r.json)), `not an object: ${r.json}`)
    }),
    { numRuns: 500 },
  )
})

// ---------------------------------------------------------------- Anthropic request translation

test('Anthropic → OpenAI: a text conversation keeps every turn, in order, with its text', () => {
  fc.assert(
    fc.property(
      fc.option(anyText, { nil: undefined }),
      fc.array(fc.record({ role: fc.constantFrom('user', 'assistant'), content: anyText }), { minLength: 1, maxLength: 8 }),
      (system, turns) => {
        const r = anthropicToOpenAI({ model: 'm', max_tokens: 64, ...(system === undefined ? {} : { system }), messages: turns })
        assert.ok(r.ok)
        const expected = [...(system ? [{ role: 'system', content: system }] : []), ...turns.map((t) => ({ role: t.role, content: t.content }))]
        assert.deepEqual(r.body.messages, expected)
      },
    ),
  )
})
