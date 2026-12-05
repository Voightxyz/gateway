# Cline with any model

Cline's "OpenAI Compatible" provider works with Voight Gateway, in VS Code, JetBrains and the Cline CLI. The gateway adds fallback across upstreams, and the same setup works for a hosted provider or your own vLLM, llama.cpp, Ollama or LM Studio.

**Tested:** Cline CLI 3.0.76 with Qwen 3.8 27B. Fixing code until its tests passed, and creating and running a new file, all worked. The CLI shares its agent core and provider settings with the editor extensions.

## 1. Start the gateway

```bash
export PROVIDER_API_KEY=...
npx @voightxyz/gateway \
  --upstream https://api.your-provider.com/v1 \
  --api-key-env PROVIDER_API_KEY \
  --model your-model-id
```

## 2a. In VS Code or JetBrains

Open Cline's settings and set:

| Field | Value |
|---|---|
| API Provider | OpenAI Compatible |
| Base URL | `http://127.0.0.1:4000/v1` |
| API Key | any text, or the gateway's token if it runs with `--auth-token-env` |
| Model ID | `your-model-id` |

Under the model settings, set the context window to your model's real size.

## 2b. In the Cline CLI

```bash
cline auth --provider openai --apikey local --modelid your-model-id --baseurl http://127.0.0.1:4000/v1
```

`openai` is the OpenAI Compatible provider. Then run `cline` for the interface, or one task:

```bash
cline "add a test for the parser"
```

One-shot runs skip approval prompts by default; pass `--auto-approve false` to keep them.
