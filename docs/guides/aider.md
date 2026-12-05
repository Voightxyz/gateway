# Aider with any model

Aider reaches OpenAI-compatible APIs through two environment variables. Point them at Voight Gateway and Aider runs on any OpenAI-compatible model: a hosted provider, or your own vLLM, llama.cpp, Ollama or LM Studio.

**Tested:** Aider 0.86.2 with Qwen 3.8 27B, with both the `whole` and `diff` edit formats. Fixing code until its tests passed, and adding a function with its test, both worked.

## 1. Start the gateway

```bash
export PROVIDER_API_KEY=...
npx @voightxyz/gateway \
  --upstream https://api.your-provider.com/v1 \
  --api-key-env PROVIDER_API_KEY \
  --model your-model-id
```

## 2. Run Aider

```bash
export OPENAI_API_BASE=http://127.0.0.1:4000/v1
export OPENAI_API_KEY=local
aider --model openai/your-model-id
```

The `openai/` prefix tells Aider to use an OpenAI-compatible API. `OPENAI_API_KEY` can be any value unless the gateway runs with `--auth-token-env`; then use that token.

## Context window and cost

Aider does not know models outside its list, so it warns and cannot size the context. Describe the model in `.aider.model.metadata.json`, in your home folder or the root of the repo:

```json
{
  "openai/your-model-id": {
    "max_input_tokens": 131072,
    "max_output_tokens": 16384,
    "input_cost_per_token": 0.0000002,
    "output_cost_per_token": 0.000002,
    "litellm_provider": "openai",
    "mode": "chat"
  }
}
```

With the costs filled in, Aider shows what each message cost.

## Edit format

For a model it does not know, Aider uses the `whole` format: the model sends back every file it changes. That is reliable but slow on large files. Models that follow instructions well can use `--edit-format diff`, which sends only the changed blocks.
