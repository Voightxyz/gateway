# OpenCode with any model

OpenCode talks to OpenAI-compatible APIs, so it reaches Voight Gateway directly. The gateway adds fallback across upstreams, and the same setup works for a hosted provider or your own vLLM, llama.cpp, Ollama or LM Studio.

**Tested:** OpenCode 1.19.6 with Qwen 3.8 27B. Writing, reading and editing files, running commands, and fixing code until its tests passed all worked.

## 1. Start the gateway

```bash
export PROVIDER_API_KEY=...
npx @voightxyz/gateway \
  --upstream https://api.your-provider.com/v1 \
  --api-key-env PROVIDER_API_KEY \
  --model your-model-id
```

## 2. Add a provider

In `opencode.json` at the root of your project, or in `~/.config/opencode/opencode.json` for every project:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "provider": {
    "voight": {
      "npm": "@ai-sdk/openai-compatible",
      "name": "Voight Gateway",
      "options": { "baseURL": "http://127.0.0.1:4000/v1" },
      "models": {
        "your-model-id": {
          "name": "Your model",
          "tool_call": true,
          "limit": { "context": 131072, "output": 16384 }
        }
      }
    }
  },
  "model": "voight/your-model-id"
}
```

Set `limit` to your model's context window and output limit, so OpenCode knows when to compact the conversation. If the gateway runs with `--auth-token-env`, add `"apiKey": "{env:NAME}"` to `options`, with the token in that variable.

## 3. Run it

```bash
opencode
```

Or one task without the interface:

```bash
opencode run "add a test for the parser"
```

## Troubleshooting

| Symptom | Cause |
|---|---|
| The model is not in the list | The model key in `models` must match the id the gateway sends upstream, or the gateway must run with `--model` |
| `401` from the gateway | It runs with `--auth-token-env` and `apiKey` is missing or wrong |
| The model writes tool calls as text | The model does not support tool calls well: try a larger one |
