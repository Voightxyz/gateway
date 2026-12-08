# Pi with any model

Pi (`@earendil-works/pi-coding-agent`, formerly `@mariozechner/pi-coding-agent`) adds custom providers through a `models.json` file. Point one at Voight Gateway and Pi runs on any OpenAI-compatible model: a hosted provider, or your own vLLM, llama.cpp, Ollama or LM Studio.

**Tested:** Pi 1.7.0 (and 0.73.1 under the old package name) with Qwen 3.8 27B. Creating and running files, and fixing code until its tests passed, all worked.

## The quick way: voight

[voight](https://github.com/Voightxyz/cli) opens Pi connected to a Voight Gateway for that session only. Pi's own settings are not touched.

```bash
curl -fsSL https://voight.xyz/install | sh
```

(Or `brew install voightxyz/tap/voight`. Windows and other options are in the [voight README](https://github.com/Voightxyz/cli#readme).)

With the hosted Voight Gateway, which signs you in through the browser the first time:

```bash
voight run pi
```

With your own gateway, started as in step 1 below:

```bash
VOIGHT_API_KEY=your-token voight run pi --url http://127.0.0.1:4000
```

`VOIGHT_API_KEY` is the token from `--auth-token-env`, or any text if the gateway runs without one. To keep the setting in Pi instead, follow the steps below.

## 1. Start the gateway

```bash
export PROVIDER_API_KEY=...
npx @voightxyz/gateway \
  --upstream https://api.your-provider.com/v1 \
  --api-key-env PROVIDER_API_KEY \
  --model your-model-id
```

## 2. Add a provider

In `~/.pi/agent/models.json`:

```json
{
  "providers": {
    "voight": {
      "baseUrl": "http://127.0.0.1:4000/v1",
      "api": "openai-completions",
      "apiKey": "local",
      "models": [
        {
          "id": "your-model-id",
          "name": "Your model",
          "reasoning": true,
          "contextWindow": 131072,
          "maxTokens": 16384
        }
      ]
    }
  }
}
```

`apiKey` is required by Pi but any value works, unless the gateway runs with `--auth-token-env`. In that case, use `"$NAME"` to read the token from that variable. Set `reasoning` to `false` for a model that does not reason.

## 3. Run it

```bash
pi --provider voight --model your-model-id
```

Or one task without the interface:

```bash
pi --provider voight --model your-model-id -p "add a test for the parser"
```

Inside a session, `/model` lists the provider's models and reloads the file.

## Troubleshooting

| Symptom | Cause |
|---|---|
| The upstream rejects the `developer` role | Some servers only accept `system`. Add `"compat": { "supportsDeveloperRole": false }` to the provider |
| The upstream rejects `reasoning_effort` | Add `"supportsReasoningEffort": false` to the same `compat` block |
| `401` from the gateway | It runs with `--auth-token-env` and `apiKey` does not match |
