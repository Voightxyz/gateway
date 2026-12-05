# Oh My Pi with any model

Oh My Pi (`omp`) adds custom providers through a `models.yml` file. Point one at Voight Gateway and it runs on any OpenAI-compatible model: a hosted provider, or your own vLLM, llama.cpp, Ollama or LM Studio.

**Tested:** Oh My Pi 19.2.1 with Qwen 3.8 27B. Fixing code until its tests passed, and creating and running a new file, all worked.

## 1. Start the gateway

```bash
export PROVIDER_API_KEY=...
npx @voightxyz/gateway \
  --upstream https://api.your-provider.com/v1 \
  --api-key-env PROVIDER_API_KEY \
  --model your-model-id
```

## 2. Add a provider

In `~/.omp/agent/models.yml`:

```yaml
providers:
  voight:
    baseUrl: http://127.0.0.1:4000/v1
    api: openai-completions
    apiKey: local
    models:
      - id: your-model-id
        name: Your model
        contextWindow: 131072
        maxTokens: 16384
```

`apiKey` can be any value unless the gateway runs with `--auth-token-env`; then use that token. To make it the default model, add it to `~/.omp/agent/config.yml`:

```yaml
modelRoles:
  default: voight/your-model-id
```

## 3. Run it

```bash
omp --model voight/your-model-id
```

Or one task without the interface:

```bash
omp --model voight/your-model-id -p "add a test for the parser"
```

In scripts, add `--yolo` so it can change files and run commands without asking.

## Notes

- Installed with Bun, Oh My Pi needs Bun 1.4.4 or newer. The install script and Homebrew install a standalone binary instead.
- `omp models voight` checks that the provider and its models load.
