# Kilo Code with any model

Kilo Code adds custom OpenAI-compatible providers, in VS Code and in the Kilo CLI. Point one at Voight Gateway and Kilo runs on any OpenAI-compatible model: a hosted provider, or your own vLLM, llama.cpp, Ollama or LM Studio.

**Tested:** Kilo CLI 7.8.40 with Qwen 3.8 27B. Editing files, recovering from its own broken edit, running the tests until they passed, and creating and running a new file all worked.

## 1. Start the gateway

```bash
export PROVIDER_API_KEY=...
npx @voightxyz/gateway \
  --upstream https://api.your-provider.com/v1 \
  --api-key-env PROVIDER_API_KEY \
  --model your-model-id
```

## 2a. In VS Code

Open **Settings**, go to **Providers**, click **Custom provider** and set:

| Field | Value |
|---|---|
| Provider API | OpenAI Compatible |
| Base URL | `http://127.0.0.1:4000/v1` |
| API key | any text, or the gateway's token if it runs with `--auth-token-env` |
| Models | `your-model-id` (Kilo can read the list from the gateway) |

## 2b. In the Kilo CLI

In `kilo.json` at the root of your project, or in `~/.config/kilo/kilo.json`:

```json
{
  "provider": {
    "voight": {
      "npm": "@ai-sdk/openai-compatible",
      "name": "Voight Gateway",
      "options": { "baseURL": "http://127.0.0.1:4000/v1", "apiKey": "local" },
      "models": {
        "your-model-id": {
          "name": "Your model",
          "limit": { "context": 131072, "output": 16384 }
        }
      }
    }
  },
  "model": "voight/your-model-id"
}
```

Set `limit` to your model's real context window and output limit; without it, Kilo cannot manage the context. Then run `kilo`, or one task:

```bash
kilo run --auto "add a test for the parser"
```

Without `--auto`, a one-off run rejects any command that needs approval and stops.
