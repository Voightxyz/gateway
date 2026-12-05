# Crush with any model

Crush adds custom providers in its `crushrc`. Point one at Voight Gateway and Crush runs on any OpenAI-compatible model: a hosted provider, or your own vLLM, llama.cpp, Ollama or LM Studio.

**Tested:** Crush 0.104.0 with Qwen 3.8 27B. Fixing code until its tests passed, and creating and running a new file, all worked.

## 1. Start the gateway

```bash
export PROVIDER_API_KEY=...
npx @voightxyz/gateway \
  --upstream https://api.your-provider.com/v1 \
  --api-key-env PROVIDER_API_KEY \
  --model your-model-id
```

## 2. Add a provider

In `.crushrc` at the root of your project, or in `~/.config/crush/crushrc` for every project:

```bash
provider add voight --type completions \
  --base-url "http://127.0.0.1:4000/v1" \
  --api-key local

model add voight/your-model-id \
  --name "Your model" \
  --context-window 131072 \
  --default-max-tokens 16384
```

`--type completions` is the OpenAI Chat Completions format. The key can be any value unless the gateway runs with `--auth-token-env`; then pass that token, for example `--api-key "$NAME"`.

## 3. Run it

```bash
crush
```

Or one task without the interface:

```bash
crush run -m voight/your-model-id --small-model voight/your-model-id "add a test for the parser"
```

Crush also uses a small model for short jobs such as titles. Set `--small-model` (or pick it in the interface) so those calls go through the gateway too. In scripts, `-y` skips the permission prompts and still blocks dangerous commands.
