import http, { type IncomingMessage, type ServerResponse } from 'node:http'
import { timingSafeEqual } from 'node:crypto'
import { anthropicError, anthropicToOpenAI, createAnthropicStream, openAIToAnthropic } from './anthropic.js'
import { applyProviderPreferences, splitOpenRouterRequest, stripReasoning, type OpenRouterExtras } from './openrouter.js'
import { toolSchemas, type ToolRepairOptions } from './repair.js'
import { createResponsesStream, openAIToResponses, responsesToOpenAI, type ResponsesContext } from './responses.js'
import { createSseRewriter } from './sse.js'
import { createToolCallRepairStream, repairChatCompletion } from './toolcalls.js'
import { callWithFallback, isRetryableStatus, upstreamName, type FallbackResult, type Upstream } from './upstream.js'
import { VERSION } from './version.js'

/**
 * A minimal HTTP gateway with no dependencies beyond Node itself.
 *
 *   POST /v1/chat/completions   OpenAI format, passed through
 *   POST /v1/messages           Anthropic format (Claude Code), translated
 *   POST /v1/responses          OpenAI Responses format (Codex CLI), translated
 *   GET  /v1/models             the configured models
 *   GET  /health
 *
 * Requests go to the upstreams in order, falling back to the next one when
 * an upstream fails before answering. Nothing is stored: prompts and answers
 * only pass through memory.
 *
 * Broken tool-call arguments are repaired on the translated routes, and on
 * `/v1/chat/completions` too when `toolRepair` is `all` (see repair.ts).
 */

/**
 * Where broken tool-call arguments are repaired:
 *  - `translated` (default): answers translated for Anthropic and Responses callers.
 *  - `all`: those, plus `/v1/chat/completions` (streamed tool calls then arrive whole, at the end).
 *  - `off`: nowhere; unreadable arguments on translated routes become `{}`.
 */
export type ToolRepairMode = 'translated' | 'all' | 'off'

export const TOOL_REPAIR_MODES: readonly ToolRepairMode[] = ['translated', 'all', 'off']

export type GatewayOptions = {
  /** OpenAI-compatible upstreams, in fallback order. */
  upstreams: Upstream[]
  /** When set, callers must send it as `x-api-key` or `Authorization: Bearer`. */
  authToken?: string
  /** Deadline for one call, in ms. Default 10 minutes. */
  timeoutMs?: number
  /** Largest accepted request body, in bytes. Default 20 MB. */
  maxBodyBytes?: number
  fetch?: typeof fetch
  /** One line per call (method, path, upstream, status, time, repaired tool calls). Never content. */
  log?: (line: string) => void
  /** Where broken tool-call arguments are repaired. Default `translated`. */
  toolRepair?: ToolRepairMode
  /** Keep Anthropic `cache_control` markers for upstreams that read them (default false: dropped). */
  keepCacheControl?: boolean
}

type Format = 'openai' | 'anthropic' | 'responses'
type Obj = Record<string, unknown>

const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)

function openAIErrorType(status: number): string {
  if (status === 400 || status === 404 || status === 413) return 'invalid_request_error'
  if (status === 401) return 'authentication_error'
  if (status === 403) return 'permission_error'
  if (status === 429) return 'rate_limit_error'
  return 'api_error'
}

function sendJson(res: ServerResponse, status: number, body: unknown) {
  if (res.headersSent || res.writableEnded) return
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(body))
}

function sendError(res: ServerResponse, format: Format, status: number, message: string) {
  if (format === 'anthropic') return sendJson(res, status, anthropicError(status, message))
  return sendJson(res, status, { error: { message, type: openAIErrorType(status), param: null, code: null } })
}

function callerToken(req: IncomingMessage): string | null {
  const auth = req.headers.authorization
  if (typeof auth === 'string' && /^bearer\s+/i.test(auth)) return auth.replace(/^bearer\s+/i, '').trim()
  const raw = req.headers['x-api-key']
  const key = Array.isArray(raw) ? raw[0] : raw
  return typeof key === 'string' && key.trim() !== '' ? key.trim() : null
}

function sameSecret(a: string, b: string): boolean {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

function readBody(req: IncomingMessage, max: number): Promise<Buffer | 'too_large'> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (c: Buffer) => {
      size += c.length
      if (size > max) {
        req.removeAllListeners('data')
        req.resume()
        resolve('too_large')
        return
      }
      chunks.push(c)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

/** Upstream failure → the status the caller sees. */
type Pipe = { push(text: string): string; flush(): string }

/** Runs a stream through `a`, then `b`. */
function chain(a: Pipe | null, b: Pipe | null): Pipe | null {
  if (!a) return b
  if (!b) return a
  return { push: (text) => b.push(a.push(text)), flush: () => b.push(a.flush()) + b.flush() }
}

function callerStatus(upstreamStatus: number): number {
  if (upstreamStatus === 400 || upstreamStatus === 422) return 400
  if (upstreamStatus === 401 || upstreamStatus === 403) return 502 // the upstream refused OUR key, not the caller's
  if (upstreamStatus === 404 || upstreamStatus === 413 || upstreamStatus === 429 || upstreamStatus === 504) return upstreamStatus
  return 502
}

export function createGatewayHandler(opts: GatewayOptions) {
  const timeoutMs = opts.timeoutMs ?? 10 * 60_000
  const maxBody = opts.maxBodyBytes ?? 20 * 1024 * 1024
  const log = opts.log ?? (() => {})
  const fetchImpl = opts.fetch ?? fetch
  const repairMode: ToolRepairMode = opts.toolRepair ?? 'translated'

  async function handleCall(req: IncomingMessage, res: ServerResponse, format: Format, path: string) {
    const t0 = Date.now()
    if (opts.authToken) {
      const token = callerToken(req)
      if (!token || !sameSecret(token, opts.authToken)) return sendError(res, format, 401, 'Invalid or missing token.')
    }

    const raw = await readBody(req, maxBody)
    if (raw === 'too_large') return sendError(res, format, 413, `Request body is larger than ${maxBody} bytes.`)
    let parsed: unknown
    try {
      parsed = JSON.parse(raw.toString('utf8'))
    } catch {
      return sendError(res, format, 400, 'The body must be valid JSON.')
    }
    if (!isObj(parsed)) return sendError(res, format, 400, 'The body must be a JSON object.')

    let body: Obj = parsed
    let extras: OpenRouterExtras | null = null
    let context: ResponsesContext | null = null
    if (format === 'anthropic') {
      const t = anthropicToOpenAI(parsed, { keepCacheControl: opts.keepCacheControl === true })
      if (!t.ok) return sendError(res, format, 400, t.message)
      body = t.body
    } else if (format === 'responses') {
      const t = responsesToOpenAI(parsed)
      if (!t.ok) return sendError(res, format, 400, t.message)
      body = t.body
      context = t.context
    } else {
      // OpenAI requests may carry OpenRouter extras; upstreams never see them.
      const split = splitOpenRouterRequest(parsed)
      body = split.body
      extras = split.extras
      if (!Array.isArray(body.messages) || body.messages.length === 0) return sendError(res, format, 400, '`messages` must be a non-empty array.')
    }

    const upstreams = applyProviderPreferences(opts.upstreams, extras?.provider ?? null, upstreamName)
    if (upstreams.length === 0) return sendError(res, format, 400, 'No configured upstream matches the provider preferences.')
    // Fallback models only make sense when the upstreams do not force their own model.
    const candidates = extras && extras.models.length > 1 && upstreams.some((u) => !u.model) ? extras.models : [body.model]

    const abort = new AbortController()
    const deadline = setTimeout(() => abort.abort(), timeoutMs)
    res.on('close', () => {
      if (!res.writableFinished) abort.abort() // the caller left: stop paying for tokens nobody reads
    })

    let result: FallbackResult = { ok: false, status: 502, message: 'No upstream is configured.', upstream: null }
    for (const model of candidates) {
      result = await callWithFallback(upstreams, { ...body, model }, {
        signal: abort.signal,
        includeUsage: format !== 'openai' || extras?.includeUsage === true,
        fetch: fetchImpl,
        onFailure: (u, detail) => log(`upstream ${upstreamName(u)} failed for ${String(model)}: ${detail}`),
      })
      if (result.ok || !isRetryableStatus(result.status) || abort.signal.aborted) break
    }
    if (!result.ok) {
      clearTimeout(deadline)
      const status = callerStatus(result.status)
      log(`${req.method} ${path} -> ${result.upstream ? upstreamName(result.upstream) : '-'} ${status} ${Date.now() - t0}ms`)
      return sendError(res, format, status, result.message)
    }

    const publicModel = typeof parsed.model === 'string' && parsed.model !== '' ? parsed.model : (result.upstream.model ?? 'unknown')
    const stream = body.stream === true
    let repaired = 0
    const repair: ToolRepairOptions = {
      enabled: repairMode !== 'off',
      schemas: toolSchemas(body.tools),
      onRepair: () => {
        repaired++
      },
    }
    try {
      if (!stream) {
        const json = (await result.response.json().catch(() => null)) as unknown
        if (!isObj(json)) return sendError(res, format, 502, 'The upstream sent an unreadable answer.')
        if (format === 'anthropic') return sendJson(res, 200, openAIToAnthropic(json, publicModel, undefined, repair))
        if (context) return sendJson(res, 200, openAIToResponses(json, { publicModel, context, repair }))
        const answer = repairMode === 'all' ? repairChatCompletion(json, repair) : json
        return sendJson(res, 200, extras?.excludeReasoning ? stripReasoning(answer) : answer)
      }

      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
        'x-accel-buffering': 'no',
      })
      const write = (text: string) => {
        if (text && !res.writableEnded && !res.destroyed) res.write(text)
      }
      const translator =
        format === 'anthropic' ? createAnthropicStream({ publicModel, repair }) : context ? createResponsesStream({ publicModel, context, repair }) : null
      // OpenAI streams pass through untouched unless reasoning must be hidden or tool calls repaired.
      const rewriter = !translator && extras?.excludeReasoning ? createSseRewriter({ callerWantsUsage: true, stripReasoning: true }) : null
      const fixer = !translator && repairMode === 'all' && Array.isArray(body.tools) && body.tools.length > 0 ? createToolCallRepairStream(repair) : null
      const pipe: Pipe | null = translator ?? chain(rewriter, fixer)
      const decoder = new TextDecoder()
      let failed = false
      try {
        const reader = result.response.body?.getReader()
        if (reader) {
          for (;;) {
            const { done, value } = await reader.read()
            if (done) break
            const text = decoder.decode(value, { stream: true })
            write(pipe ? pipe.push(text) : text)
          }
        }
        const rest = decoder.decode()
        write(pipe ? pipe.push(rest) + pipe.flush() : rest)
      } catch {
        failed = true
      } finally {
        if (translator) write(translator.end(failed))
        if (!res.writableEnded) res.end()
      }
    } finally {
      clearTimeout(deadline)
      log(`${req.method} ${path} -> ${upstreamName(result.upstream)} ${res.statusCode} ${Date.now() - t0}ms${repaired > 0 ? ` repaired=${repaired}` : ''}`)
    }
  }

  function listModels(res: ServerResponse) {
    const ids = [...new Set(opts.upstreams.map((u) => u.model).filter((m): m is string => !!m))]
    sendJson(res, 200, { object: 'list', data: ids.map((id) => ({ id, object: 'model', created: 0, owned_by: 'voight-gateway' })) })
  }

  return async function handler(req: IncomingMessage, res: ServerResponse) {
    const rawPath = (req.url ?? '/').split('?')[0]
    // OpenRouter clients use `/api/v1/...`.
    const path = rawPath.startsWith('/api/v1/') ? rawPath.slice(4) : rawPath
    const format: Format = path.startsWith('/v1/messages') ? 'anthropic' : 'openai'
    try {
      if (req.method === 'GET' && path === '/health') return sendJson(res, 200, { status: 'ok', service: 'voight-gateway', version: VERSION })
      if (req.method === 'GET' && path === '/v1/models') return listModels(res)
      if (req.method === 'POST' && path === '/v1/chat/completions') return await handleCall(req, res, 'openai', path)
      if (req.method === 'POST' && path === '/v1/messages') return await handleCall(req, res, 'anthropic', path)
      if (req.method === 'POST' && path === '/v1/responses') return await handleCall(req, res, 'responses', path)
      if (req.method === 'GET' && path === '/') return sendJson(res, 200, { service: 'voight-gateway', version: VERSION, docs: 'https://github.com/Voightxyz/gateway' })
      return sendError(res, format, 404, `No route for ${req.method} ${path}.`)
    } catch (err) {
      log(`error on ${req.method} ${path}: ${(err as Error).message}`)
      if (!res.headersSent) sendError(res, format, 500, 'Internal error.')
      else if (!res.writableEnded) res.end()
    }
  }
}

/** Starts the gateway. Resolves once it is listening. */
export function startGateway(opts: GatewayOptions & { port?: number; host?: string }): Promise<http.Server> {
  const server = http.createServer(createGatewayHandler(opts))
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(opts.port ?? 4000, opts.host ?? '127.0.0.1', () => resolve(server))
  })
}

/** @deprecated Renamed to {@link GatewayOptions}; kept so code written for `@voightxyz/router` keeps working. */
export type RouterOptions = GatewayOptions
/** @deprecated Renamed to {@link createGatewayHandler}. */
export const createRouterHandler = createGatewayHandler
/** @deprecated Renamed to {@link startGateway}. */
export const startRouter = startGateway
