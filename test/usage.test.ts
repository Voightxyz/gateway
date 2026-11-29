import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readUsage } from '../src/usage.js'

test('cached prompt tokens: OpenAI cached_tokens, or DeepSeek prompt_cache_hit_tokens, never above the prompt', () => {
  assert.deepEqual(readUsage({ prompt_tokens: 100, completion_tokens: 3, prompt_tokens_details: { cached_tokens: 64 } }), { promptTokens: 100, completionTokens: 3, cachedTokens: 64 })
  assert.deepEqual(readUsage({ prompt_tokens: 100, completion_tokens: 3, prompt_cache_hit_tokens: 90, prompt_cache_miss_tokens: 10 }), { promptTokens: 100, completionTokens: 3, cachedTokens: 90 })
  assert.deepEqual(readUsage({ prompt_tokens: 10, completion_tokens: 3, prompt_cache_hit_tokens: 50 }), { promptTokens: 10, completionTokens: 3, cachedTokens: 10 })
  assert.deepEqual(readUsage({ prompt_tokens: 10, completion_tokens: 3 }), { promptTokens: 10, completionTokens: 3 })
})
