import { startGateway, TOOL_REPAIR_MODES, type ToolRepairMode } from './server.js'
import { upstreamName, type Upstream } from './upstream.js'
import { VERSION } from './version.js'

const HELP = `voight-gateway ${VERSION}
Use Claude Code, or any OpenAI or Anthropic client, with any OpenAI-compatible model.

Usage:
  voight-gateway --upstream <url> [--api-key-env <NAME>] [--model <id>] [options]

Upstreams (repeat the group for fallback, in order):
  --upstream <url>         Base URL of an OpenAI-compatible API, e.g. https://api.example.com/v1
  --api-key-env <NAME>     Environment variable holding that upstream's API key
  --model <id>             Model id to send to that upstream, whatever the client asks for
  --name <label>           Name of that upstream, for logs and OpenRouter provider preferences

Options:
  --port <n>               Port to listen on (default 4000)
  --host <addr>            Address to bind (default 127.0.0.1)
  --auth-token-env <NAME>  Require clients to send the token in this environment variable
  --timeout <seconds>      Deadline for one call (default 600)
  --tool-repair <mode>     Where broken tool-call arguments are repaired: translated (default:
                           Anthropic and Responses callers), all (also /v1/chat/completions,
                           where streamed tool calls then arrive whole), or off
  --cache-control <mode>   Anthropic cache_control markers: drop (default) or keep, for
                           upstreams that read them on OpenAI text parts
  -v, --version            Print the version
  -h, --help               Print this help

Single upstream from the environment:
  VOIGHT_GATEWAY_UPSTREAM, VOIGHT_GATEWAY_API_KEY, VOIGHT_GATEWAY_MODEL
  (the older VOIGHT_ROUTER_* names still work)

Keys are read from environment variables only, never from arguments, so they
stay out of your shell history.
`

export class UsageError extends Error {}

function fail(message: string): never {
  throw new UsageError(message)
}

export type CliConfig = { upstreams: Upstream[]; port: number; host: string; authToken?: string; timeoutMs: number; toolRepair: ToolRepairMode; keepCacheControl: boolean }

/** Reads the options. `help`/`version` are returned, usage errors are thrown as UsageError. */
export function parseArgs(argv: string[], env: NodeJS.ProcessEnv): CliConfig | 'help' | 'version' {
  const upstreams: Upstream[] = []
  let port = 4000
  let host = '127.0.0.1'
  let authToken: string | undefined
  let timeoutMs = 600_000
  let toolRepair: ToolRepairMode = 'translated'
  let keepCacheControl = false

  const value = (i: number, flag: string): string => {
    const v = argv[i + 1]
    if (v === undefined || v.startsWith('--')) fail(`${flag} needs a value`)
    return v
  }
  const current = (flag: string): Upstream => {
    const u = upstreams.at(-1)
    if (!u) fail(`${flag} must come after --upstream`)
    return u
  }

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    switch (a) {
      case '-h':
      case '--help':
        return 'help'
      case '-v':
      case '--version':
        return 'version'
      case '--upstream':
        upstreams.push({ baseUrl: value(i++, a) })
        break
      case '--api-key-env': {
        const name = value(i++, a)
        const key = env[name]
        if (!key) fail(`environment variable ${name} is empty`)
        current(a).apiKey = key
        break
      }
      case '--model':
        current(a).model = value(i++, a)
        break
      case '--name':
        current(a).name = value(i++, a)
        break
      case '--port':
        port = Number(value(i++, a))
        if (!Number.isInteger(port) || port <= 0 || port > 65535) fail('--port must be a number between 1 and 65535')
        break
      case '--host':
        host = value(i++, a)
        break
      case '--auth-token-env': {
        const name = value(i++, a)
        authToken = env[name]
        if (!authToken) fail(`environment variable ${name} is empty`)
        break
      }
      case '--timeout': {
        const s = Number(value(i++, a))
        if (!Number.isFinite(s) || s <= 0) fail('--timeout must be a positive number of seconds')
        timeoutMs = Math.round(s * 1000)
        break
      }
      case '--tool-repair': {
        const mode = value(i++, a)
        if (!(TOOL_REPAIR_MODES as readonly string[]).includes(mode)) fail(`--tool-repair must be one of: ${TOOL_REPAIR_MODES.join(', ')}`)
        toolRepair = mode as ToolRepairMode
        break
      }
      case '--cache-control': {
        const mode = value(i++, a)
        if (mode !== 'keep' && mode !== 'drop') fail('--cache-control must be keep or drop')
        keepCacheControl = mode === 'keep'
        break
      }
      default:
        fail(`unknown option ${a}`)
    }
  }

  // VOIGHT_GATEWAY_* first; the VOIGHT_ROUTER_* names from @voightxyz/router still work.
  const fromEnv = (name: string) => env[`VOIGHT_GATEWAY_${name}`] || env[`VOIGHT_ROUTER_${name}`] || undefined
  if (upstreams.length === 0 && fromEnv('UPSTREAM')) {
    upstreams.push({ baseUrl: fromEnv('UPSTREAM') as string, apiKey: fromEnv('API_KEY'), model: fromEnv('MODEL') })
  }
  if (upstreams.length === 0) fail('no upstream: pass --upstream <url> or set VOIGHT_GATEWAY_UPSTREAM')
  for (const u of upstreams) {
    try {
      new URL(u.baseUrl)
    } catch {
      fail(`not a valid URL: ${u.baseUrl}`)
    }
  }
  return { upstreams, port, host, authToken, timeoutMs, toolRepair, keepCacheControl }
}

const isLoopback = (host: string) => host === '127.0.0.1' || host === 'localhost' || host === '::1'

export async function main() {
  let parsed: ReturnType<typeof parseArgs>
  try {
    parsed = parseArgs(process.argv.slice(2), process.env)
  } catch (err) {
    if (!(err instanceof UsageError)) throw err
    process.stderr.write(`voight-gateway: ${err.message}\nRun voight-gateway --help for usage.\n`)
    process.exit(1)
  }
  if (parsed === 'help') return void process.stdout.write(HELP)
  if (parsed === 'version') return void process.stdout.write(`${VERSION}\n`)
  const cfg = parsed
  if (!isLoopback(cfg.host) && !cfg.authToken) {
    process.stderr.write(`warning: listening on ${cfg.host} without --auth-token-env: anyone who can reach it can spend your upstream keys.\n`)
  }
  const server = await startGateway({ ...cfg, log: (line) => process.stderr.write(`${new Date().toISOString()} ${line}\n`) })
  const base = `http://${cfg.host.includes(':') ? `[${cfg.host}]` : cfg.host}:${cfg.port}`
  const model = cfg.upstreams[0].model ?? '<model id>'
  process.stdout.write(
    [
      `Voight Gateway ${VERSION} listening on ${base}`,
      `Upstreams: ${cfg.upstreams.map((u) => `${upstreamName(u)}${u.model ? ` (${u.model})` : ''}`).join(' -> ')}`,
      '',
      'Claude Code:',
      `  ANTHROPIC_BASE_URL=${base} ANTHROPIC_AUTH_TOKEN=${cfg.authToken ? '<your token>' : 'local'} ANTHROPIC_MODEL=${model} claude`,
      '',
      'Codex CLI (in ~/.codex/config.toml):',
      `  model = "${model}"`,
      '  model_provider = "voight-gateway"',
      '  [model_providers.voight-gateway]',
      `  base_url = "${base}/v1"`,
      '  wire_api = "responses"',
      ...(cfg.authToken ? ['  env_key = "<variable holding your token>"'] : []),
      '',
      'OpenAI clients (Chat Completions or Responses):',
      `  base URL ${base}/v1`,
      '',
    ].join('\n'),
  )
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => server.close(() => process.exit(0)))
}
