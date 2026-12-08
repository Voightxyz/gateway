# Goose with any model

Goose adds custom OpenAI-compatible providers as small JSON files. Point one at Voight Gateway and Goose runs on any OpenAI-compatible model: a hosted provider, or your own vLLM, llama.cpp, Ollama or LM Studio.

**Tested:** Goose 1.61.1 with Qwen 3.8 27B. Fixing code until its tests passed, and creating and running a new file, all worked.

## The quick way: voight

[voight](https://github.com/Voightxyz/cli) opens Goose connected to a Voight Gateway for that session only. Goose's own settings are not touched.

```bash
curl -fsSL https://voight.xyz/install | sh
```

(Or `brew install voightxyz/tap/voight`. Windows and other options are in the [voight README](https://github.com/Voightxyz/cli#readme).)

With the hosted Voight Gateway, which signs you in through the browser the first time:

```bash
voight run goose
```

With your own gateway, started as in step 1 below:

```bash
VOIGHT_API_KEY=your-token voight run goose --url http://127.0.0.1:4000
```

`VOIGHT_API_KEY` is the token from `--auth-token-env`, or any text if the gateway runs without one. To keep the setting in Goose instead, follow the steps below.

## 1. Start the gateway

```bash
export PROVIDER_API_KEY=...
npx @voightxyz/gateway \
  --upstream https://api.your-provider.com/v1 \
  --api-key-env PROVIDER_API_KEY \
  --model your-model-id
```

## 2. Add a provider

Run `goose configure`, choose **Custom Providers**, then **Add A Custom Provider**, with API type **OpenAI Compatible** and the URL below. Or create the file yourself, `~/.config/goose/custom_providers/voight.json`:

```json
{
  "name": "voight",
  "engine": "openai",
  "display_name": "Voight Gateway",
  "description": "Voight Gateway",
  "base_url": "http://127.0.0.1:4000/v1/chat/completions",
  "requires_auth": false,
  "models": [
    { "name": "your-model-id", "context_limit": 131072 }
  ]
}
```

`base_url` is the full Chat Completions path. Set `context_limit` to your model's real window. If the gateway runs with `--auth-token-env`, set `"requires_auth": true` and `"api_key_env": "NAME"`, with the token in that variable.

## 3. Run it

```bash
goose session --provider voight --model your-model-id
```

Or one task without the interface:

```bash
GOOSE_MODE=auto goose run --provider voight --model your-model-id \
  --with-builtin developer -t "add a test for the parser"
```

The `developer` extension gives Goose its file and shell tools; `GOOSE_MODE=auto` lets it use them without asking.
