import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseArgs, UsageError } from '../src/cli.js'

test('upstream groups, keys from env only, fallback order kept', () => {
  const cfg = parseArgs(
    ['--upstream', 'https://a.example/v1', '--api-key-env', 'KEY_A', '--model', 'm-a', '--name', 'Cloud', '--upstream', 'http://127.0.0.1:8000/v1', '--port', '5000'],
    { KEY_A: 'secret-a' },
  )
  assert.notEqual(typeof cfg, 'string')
  if (typeof cfg === 'string') return
  assert.deepEqual(cfg.upstreams, [{ baseUrl: 'https://a.example/v1', apiKey: 'secret-a', model: 'm-a', name: 'Cloud' }, { baseUrl: 'http://127.0.0.1:8000/v1' }])
  assert.equal(cfg.port, 5000)
  assert.equal(cfg.host, '127.0.0.1')
})

test('single upstream from the environment', () => {
  const cfg = parseArgs([], { VOIGHT_GATEWAY_UPSTREAM: 'https://a.example/v1', VOIGHT_GATEWAY_API_KEY: 'k', VOIGHT_GATEWAY_MODEL: 'm' })
  assert.deepEqual(typeof cfg === 'string' ? null : cfg.upstreams, [{ baseUrl: 'https://a.example/v1', apiKey: 'k', model: 'm' }])
})

test('the older VOIGHT_ROUTER_* names still work, and the new ones win', () => {
  const old = parseArgs([], { VOIGHT_ROUTER_UPSTREAM: 'https://a.example/v1', VOIGHT_ROUTER_API_KEY: 'k', VOIGHT_ROUTER_MODEL: 'm' })
  assert.deepEqual(typeof old === 'string' ? null : old.upstreams, [{ baseUrl: 'https://a.example/v1', apiKey: 'k', model: 'm' }])
  const both = parseArgs([], { VOIGHT_GATEWAY_UPSTREAM: 'https://new.example/v1', VOIGHT_ROUTER_UPSTREAM: 'https://old.example/v1' })
  assert.equal(typeof both === 'string' ? null : both.upstreams[0].baseUrl, 'https://new.example/v1')
})

test('help, version and usage errors', () => {
  assert.equal(parseArgs(['--help'], {}), 'help')
  assert.equal(parseArgs(['-v'], {}), 'version')
  for (const argv of [[], ['--model', 'm'], ['--upstream', 'not a url'], ['--upstream', 'https://a/v1', '--api-key-env', 'MISSING'], ['--port', 'x'], ['--what']]) {
    assert.throws(() => parseArgs(argv, {}), UsageError, JSON.stringify(argv))
  }
})

test('--tool-repair takes translated, all or off', () => {
  const base = ['--upstream', 'https://a.example/v1']
  const cfg = parseArgs(base, {})
  assert.equal(typeof cfg === 'string' ? null : cfg.toolRepair, 'translated')
  const all = parseArgs([...base, '--tool-repair', 'all'], {})
  assert.equal(typeof all === 'string' ? null : all.toolRepair, 'all')
  assert.throws(() => parseArgs([...base, '--tool-repair', 'everything'], {}), UsageError)
})

test('--cache-control: drop by default, keep when asked, anything else refused', () => {
  const base = ['--upstream', 'https://a.example/v1']
  const keep = (argv: string[]) => {
    const cfg = parseArgs(argv, {})
    return typeof cfg === 'string' ? null : cfg.keepCacheControl
  }
  assert.equal(keep(base), false)
  assert.equal(keep([...base, '--cache-control', 'keep']), true)
  assert.equal(keep([...base, '--cache-control', 'drop']), false)
  assert.throws(() => parseArgs([...base, '--cache-control', 'maybe'], {}), UsageError)
})

test('the old @voightxyz/router names are still exported', async () => {
  const lib = await import('../src/index.js')
  assert.equal(lib.createRouterHandler, lib.createGatewayHandler)
  assert.equal(lib.startRouter, lib.startGateway)
})

test('trailing slashes come off the upstream URL in linear time', async () => {
  const { trimTrailingSlashes } = await import('../src/upstream.js')
  assert.equal(trimTrailingSlashes('https://a.example/v1///'), 'https://a.example/v1')
  assert.equal(trimTrailingSlashes('https://a.example/v1'), 'https://a.example/v1')
  assert.equal(trimTrailingSlashes('///'), '')
  const long = 'https://a.example/' + '/'.repeat(200_000) + 'x'
  const t0 = performance.now()
  assert.equal(trimTrailingSlashes(long), long)
  assert.ok(performance.now() - t0 < 50)
})
