/**
 * Calls to an upstream: any server that speaks the OpenAI Chat Completions
 * API (a hosted provider, vLLM, llama.cpp, Ollama, LM Studio...).
 */

export type Upstream = {
  /** Base URL of the OpenAI-compatible API, e.g. `https://api.example.com/v1`. */
  baseUrl: string
  /** API key sent as `Authorization: Bearer`. Omit for local servers without auth. */
  apiKey?: string
  /** Model id to send to this upstream, whatever the caller asked for. */
  model?: string
  /** Short label for logs. Defaults to the host of `baseUrl`. */
  name?: string
}

const isPlainObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

export const upstreamName = (u: Upstream): string => {
  if (u.name) return u.name
  try {
    return new URL(u.baseUrl).host
  } catch {
    return u.baseUrl
  }
}

/**
 * The body sent to an upstream: the caller's body, with the upstream's model
 * id when one is configured. `includeUsage` asks streams for the usage block.
 */
export function upstreamBody(body: Record<string, unknown>, upstream: Upstream, includeUsage: boolean): Record<string, unknown> {
  const out: Record<string, unknown> = { ...body }
  if (upstream.model) out.model = upstream.model
  if (includeUsage && body.stream === true) {
    const opts = isPlainObject(body.stream_options) ? body.stream_options : {}
    out.stream_options = { ...opts, include_usage: true }
  }
  return out
}

/**
 * Statuses worth trying the next upstream for, when there is one: the model is
 * not being served (404), timeouts, conflicts, rate limits and server errors.
 * A 400 is the caller's request and would fail the same way anywhere.
 */
export function isRetryableStatus(status: number): boolean {
  return status === 404 || status === 408 || status === 409 || status === 429 || status >= 500
}

/**
 * The base URL without trailing slashes. A plain loop instead of a regex, so a
 * URL with a very long run of slashes costs linear time.
 */
export function trimTrailingSlashes(url: string): string {
  let end = url.length
  while (end > 0 && url.charCodeAt(end - 1) === 47) end--
  return url.slice(0, end)
}

export function callUpstream(upstream: Upstream, body: Record<string, unknown>, signal: AbortSignal, fetchImpl: typeof fetch = fetch): Promise<Response> {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    accept: body.stream === true ? 'text/event-stream' : 'application/json',
  }
  if (upstream.apiKey) headers.authorization = `Bearer ${upstream.apiKey}`
  return fetchImpl(`${trimTrailingSlashes(upstream.baseUrl)}/chat/completions`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal,
  })
}

/** Best-effort message out of an upstream error body (OpenAI shape or text). */
export async function upstreamErrorMessage(res: Response): Promise<string> {
  const text = await res.text().catch(() => '')
  try {
    const j = JSON.parse(text) as { error?: { message?: unknown } | string; message?: unknown }
    const m = typeof j.error === 'string' ? j.error : (j.error?.message ?? j.message)
    if (typeof m === 'string' && m.trim()) return m.trim().slice(0, 500)
  } catch {
    /* not JSON */
  }
  return text.trim() ? text.trim().slice(0, 500) : `upstream answered ${res.status}`
}

export type FallbackResult =
  | { ok: true; response: Response; upstream: Upstream }
  | { ok: false; status: number; message: string; upstream: Upstream | null }

/**
 * Tries the upstreams in order until one answers OK. Moves to the next one
 * only when the failure happened before any answer (unreachable, or a
 * retryable status); a 400 stops at once. Answers are never spliced across
 * upstreams.
 */
export async function callWithFallback(
  upstreams: readonly Upstream[],
  body: Record<string, unknown>,
  opts: { signal: AbortSignal; includeUsage: boolean; fetch?: typeof fetch; onFailure?: (u: Upstream, detail: string) => void },
): Promise<FallbackResult> {
  let last: FallbackResult = { ok: false, status: 502, message: 'No upstream is configured.', upstream: null }
  for (const u of upstreams) {
    try {
      const res = await callUpstream(u, upstreamBody(body, u, opts.includeUsage), opts.signal, opts.fetch)
      if (res.ok) return { ok: true, response: res, upstream: u }
      const message = await upstreamErrorMessage(res)
      opts.onFailure?.(u, `HTTP ${res.status}`)
      last = { ok: false, status: res.status, message, upstream: u }
      if (!isRetryableStatus(res.status)) return last
    } catch (err) {
      const timedOut = opts.signal.aborted
      opts.onFailure?.(u, timedOut ? 'timed out' : `unreachable (${(err as Error).message})`)
      last = { ok: false, status: timedOut ? 504 : 502, message: timedOut ? 'The upstream did not answer in time.' : 'Could not reach the upstream.', upstream: u }
      if (timedOut) return last
    }
  }
  return last
}
