/**
 * The OpenRouter request shape: OpenAI Chat Completions plus a few extras.
 * Code written for OpenRouter can point at this router by changing only the
 * base URL and the key. Pure: no I/O.
 *
 * `splitOpenRouterRequest` takes the extras out of the body, so an upstream
 * only ever receives a plain OpenAI body, and returns them for the gateway
 * to act on:
 *  - `models`: fallback models, tried in order after `model`;
 *  - `provider`: routing preferences (order, fallbacks, price ceiling, data policy);
 *  - `usage: { include: true }`: usage (and cost, when known) in the answer;
 *  - `reasoning`: `effort` maps to OpenAI `reasoning_effort`, `exclude` hides it.
 * `route`, `transforms` and `plugins` are dropped.
 */

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)

export type ProviderPreferences = {
  order?: string[]
  only?: string[]
  ignore?: string[]
  allow_fallbacks?: boolean
  sort?: string
  /** USD per million tokens, OpenRouter style. */
  max_price?: { prompt?: number; completion?: number }
  data_collection?: 'allow' | 'deny'
  zdr?: boolean
  require_parameters?: boolean
}

export type OpenRouterExtras = {
  /** Models to try, in order: `model` first, then `models`. */
  models: string[]
  provider: ProviderPreferences | null
  /** The caller asked for usage in the answer (`usage.include`). */
  includeUsage: boolean
  /** The caller asked to leave reasoning out of the answer (`reasoning.exclude`). */
  excludeReasoning: boolean
}

const strings = (v: unknown): string[] | undefined => (Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string' && s !== '') : undefined)
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined)

function readProvider(raw: unknown): ProviderPreferences | null {
  if (!isObj(raw)) return null
  const p: ProviderPreferences = {}
  const order = strings(raw.order)
  if (order) p.order = order
  const only = strings(raw.only)
  if (only) p.only = only
  const ignore = strings(raw.ignore)
  if (ignore) p.ignore = ignore
  if (typeof raw.allow_fallbacks === 'boolean') p.allow_fallbacks = raw.allow_fallbacks
  if (typeof raw.sort === 'string') p.sort = raw.sort
  if (isObj(raw.max_price)) {
    const mp = { prompt: num(raw.max_price.prompt), completion: num(raw.max_price.completion) }
    if (mp.prompt !== undefined || mp.completion !== undefined) p.max_price = mp
  }
  if (raw.data_collection === 'allow' || raw.data_collection === 'deny') p.data_collection = raw.data_collection
  if (typeof raw.zdr === 'boolean') p.zdr = raw.zdr
  if (typeof raw.require_parameters === 'boolean') p.require_parameters = raw.require_parameters
  return p
}

const EFFORTS = new Set(['minimal', 'low', 'medium', 'high'])

export function splitOpenRouterRequest(raw: Obj): { body: Obj; extras: OpenRouterExtras } {
  const body: Obj = { ...raw }
  for (const k of ['models', 'provider', 'route', 'transforms', 'plugins', 'usage', 'reasoning']) delete body[k]

  const listed = strings(raw.models) ?? []
  const first = typeof raw.model === 'string' && raw.model !== '' ? raw.model : listed[0]
  const models = [...new Set([first, ...listed].filter((m): m is string => typeof m === 'string' && m !== ''))]
  if (first !== undefined) body.model = first

  let excludeReasoning = false
  if (isObj(raw.reasoning)) {
    const effort = raw.reasoning.effort
    if (typeof effort === 'string' && EFFORTS.has(effort) && body.reasoning_effort === undefined) body.reasoning_effort = effort
    excludeReasoning = raw.reasoning.exclude === true
  }

  return {
    body,
    extras: {
      models,
      provider: readProvider(raw.provider),
      includeUsage: isObj(raw.usage) && raw.usage.include === true,
      excludeReasoning,
    },
  }
}

/**
 * Applies `provider.only`, `ignore`, `order` and `allow_fallbacks` to a list
 * of upstreams (or any sources), matching names without case. Order is
 * otherwise kept. Price and data-policy preferences need per-source data the
 * caller holds, so they are left to the caller.
 */
export function applyProviderPreferences<T>(items: readonly T[], prefs: ProviderPreferences | null, nameOf: (item: T) => string): T[] {
  let list = [...items]
  if (!prefs) return list
  const norm = (s: string) => s.trim().toLowerCase()
  const inList = (names: string[], item: T) => names.some((n) => norm(n) === norm(nameOf(item)))
  if (prefs.only?.length) list = list.filter((i) => inList(prefs.only!, i))
  if (prefs.ignore?.length) list = list.filter((i) => !inList(prefs.ignore!, i))
  if (prefs.order?.length) {
    const order = prefs.order.map(norm)
    const rank = (i: T) => {
      const r = order.indexOf(norm(nameOf(i)))
      return r === -1 ? order.length : r
    }
    list = list.map((item, idx) => ({ item, idx })).sort((a, b) => rank(a.item) - rank(b.item) || a.idx - b.idx).map((x) => x.item)
  }
  if (prefs.allow_fallbacks === false) list = list.slice(0, 1)
  return list
}

/** The calling app, from OpenRouter's attribution headers (`HTTP-Referer`, `X-Title`). */
export function appFromHeaders(headers: Record<string, string | string[] | undefined>): { referer?: string; title?: string } {
  const one = (v: string | string[] | undefined) => {
    const s = Array.isArray(v) ? v[0] : v
    return typeof s === 'string' && s.trim() !== '' ? s.trim().slice(0, 200) : undefined
  }
  const app: { referer?: string; title?: string } = {}
  const referer = one(headers['http-referer']) ?? one(headers.referer)
  if (referer) app.referer = referer
  const title = one(headers['x-title'])
  if (title) app.title = title
  return app
}

/** Removes reasoning from a non-streaming completion, in place. Returns it. */
export function stripReasoning(json: Obj): Obj {
  if (!Array.isArray(json.choices)) return json
  for (const c of json.choices) {
    if (!isObj(c)) continue
    for (const part of [c.message, c.delta]) {
      if (!isObj(part)) continue
      delete part.reasoning
      delete part.reasoning_content
      delete part.reasoning_details
    }
  }
  return json
}
