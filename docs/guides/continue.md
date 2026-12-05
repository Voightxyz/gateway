# Continue with any model

Continue reads models from `config.yaml`, shared by its VS Code and JetBrains extensions and the `cn` CLI. Add Voight Gateway as an OpenAI provider and Continue runs on any OpenAI-compatible model: a hosted provider, or your own vLLM, llama.cpp, Ollama or LM Studio.

**Tested:** Continue CLI 1.5.47 with Qwen 3.8 27B. Fixing code until its tests passed, and creating and running a new file, all worked.

## 1. Start the gateway

```bash
export PROVIDER_API_KEY=...
npx @voightxyz/gateway \
  --upstream https://api.your-provider.com/v1 \
  --api-key-env PROVIDER_API_KEY \
  --model your-model-id
```

## 2. Add the model

In `~/.continue/config.yaml`:

```yaml
name: My config
version: 0.0.1
schema: v1
models:
  - name: Your model
    provider: openai
    model: your-model-id
    apiBase: http://127.0.0.1:4000/v1
    apiKey: local
    roles: [chat, edit, apply]
    capabilities: [tool_use]
    defaultCompletionOptions:
      contextLength: 131072
      maxTokens: 16384
```

`capabilities: [tool_use]` tells Continue the model can call tools, which agent mode needs. `apiKey` can be any value unless the gateway runs with `--auth-token-env`; then use that token.

## 3. Run it

In the editor, pick the model in Continue's model list. In a terminal:

```bash
cn
```

Or one task without the interface:

```bash
cn -p --auto "add a test for the parser"
```

`--auto` allows every tool, so the run can edit files and run commands without asking.
