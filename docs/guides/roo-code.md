# Roo Code with any model

Roo Code's "OpenAI Compatible" provider works with Voight Gateway. The gateway adds fallback across upstreams, and the same setup works for a hosted provider or your own vLLM, llama.cpp, Ollama or LM Studio.

**Tested:** the OpenAI Compatible provider with Qwen 3.8 27B, run through the Roo Code CLI 0.1.17, which runs the extension's own engine. Fixing code until its tests passed, and creating and running a new file, all worked.

## 1. Start the gateway

```bash
export PROVIDER_API_KEY=...
npx @voightxyz/gateway \
  --upstream https://api.your-provider.com/v1 \
  --api-key-env PROVIDER_API_KEY \
  --model your-model-id
```

## 2. Set the provider

In VS Code, open Roo Code's settings and create or edit a provider profile:

| Field | Value |
|---|---|
| API Provider | OpenAI Compatible |
| Base URL | `http://127.0.0.1:4000/v1` |
| API Key | any text, or the gateway's token if it runs with `--auth-token-env` |
| Model | `your-model-id` |

In the model settings below, set the context window and maximum output to your model's real limits.

## 3. Use it

Pick the profile in Roo Code's chat and give it a task as usual. Code mode reads, edits and creates files and runs commands; each action asks for approval unless you turn on auto-approve for it.

## Notes

- The Roo Code CLI only lists a few built-in providers on its command line. To use the OpenAI Compatible provider from the CLI, pass the same settings in the `configuration` of a `start` command with `--stdin-prompt-stream`: `apiProvider: "openai"`, `openAiBaseUrl`, `openAiApiKey` and `openAiModelId`.
- Roo Code sends a long system prompt, so the first answer of a task can take longer than in other agents.
