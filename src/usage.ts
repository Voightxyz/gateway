/** Token counts of one call, read from an OpenAI-shaped `usage` object. */
export type Usage = {
  promptTokens: number
  completionTokens: number
  /** Subset of completionTokens (OpenAI convention); informational. */
  reasoningTokens?: number
  /** Subset of promptTokens served from the upstream's prompt cache; informational. */
  cachedTokens?: number
}

const nonNegInt = (n: unknown): number => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0)

/** Normalises an OpenAI-shaped `usage` object; null when it carries no counts. */
export function readUsage(raw: unknown): Usage | null {
  if (!raw || typeof raw !== 'object') return null
  const u = raw as Record<string, unknown>
  const prompt = nonNegInt(u.prompt_tokens)
  const completion = nonNegInt(u.completion_tokens)
  if (prompt === 0 && completion === 0) return null
  const details = u.completion_tokens_details as Record<string, unknown> | undefined
  const reasoning = details ? nonNegInt(details.reasoning_tokens) : 0
  const promptDetails = u.prompt_tokens_details as Record<string, unknown> | undefined
  // OpenAI shape, or DeepSeek's own field.
  const cached = Math.min(prompt, (promptDetails ? nonNegInt(promptDetails.cached_tokens) : 0) || nonNegInt(u.prompt_cache_hit_tokens))
  return {
    promptTokens: prompt,
    completionTokens: completion,
    ...(reasoning > 0 ? { reasoningTokens: reasoning } : {}),
    ...(cached > 0 ? { cachedTokens: cached } : {}),
  }
}
