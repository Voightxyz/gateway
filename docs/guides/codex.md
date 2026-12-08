# Codex CLI with any model

Codex CLI speaks only the OpenAI Responses API. Voight Gateway translates it to Chat Completions and back, so Codex runs on any OpenAI-compatible model: a hosted provider, or your own vLLM, llama.cpp, Ollama or LM Studio.

**Tested:** Codex CLI 0.172.0 with Qwen 3.8 27B. Creating, running and editing files, and fixing code until its tests passed, all worked. Token counts matched the ones Codex reports.

## The quick way: voight

[voight](https://github.com/Voightxyz/cli) opens Codex connected to a Voight Gateway for that session only. Codex's own settings are not touched.

```bash
curl -fsSL https://voight.xyz/install | sh
```

(Or `brew install voightxyz/tap/voight`. Windows and other options are in the [voight README](https://github.com/Voightxyz/cli#readme).)

With the hosted Voight Gateway, which signs you in through the browser the first time:

```bash
voight run codex
```

With your own gateway, started as in step 1 below:

```bash
VOIGHT_API_KEY=your-token voight run codex --url http://127.0.0.1:4000
```

`VOIGHT_API_KEY` is the token from `--auth-token-env`, or any text if the gateway runs without one. To keep the setting in Codex instead, follow the steps below.

## 1. Start the gateway

```bash
export PROVIDER_API_KEY=...
npx @voightxyz/gateway \
  --upstream https://api.your-provider.com/v1 \
  --api-key-env PROVIDER_API_KEY \
  --model your-model-id
```

## 2. Add a provider to Codex

In `~/.codex/config.toml`:

```toml
model = "your-model-id"
model_provider = "voight-gateway"
model_context_window = 131072  # your model's context window

[model_providers.voight-gateway]
name = "Voight Gateway"
base_url = "http://127.0.0.1:4000/v1"
wire_api = "responses"
```

Then run `codex` as usual.

If the gateway runs with `--auth-token-env`, add `env_key = "NAME"` to the provider block and put the token in that variable. Without it, no key is needed.

## Context window

Codex has no metadata for models outside its own list, warns about it, and guesses. Set `model_context_window` to your model's real window so Codex compacts the conversation before the upstream rejects it.

## Non-interactive runs

`codex exec` works the same way. In scripts, close its input so it does not wait for more:

```bash
codex exec "add a test for the parser" < /dev/null
```

## What does not carry over

- **Reasoning.** Encrypted reasoning items are dropped; the model's own reasoning is counted in the usage but not shown.
- **Hosted tools.** Web search and other tools OpenAI runs on its servers are dropped, so the model does not get them.
- **`previous_response_id`.** Nothing is stored, so it is refused. Codex sends the whole conversation on every call, so it is not affected.

## Troubleshooting

| Symptom | Cause |
|---|---|
| `401` from the gateway | It runs with `--auth-token-env` and the variable in `env_key` is missing or wrong |
| `502` | The upstream refused the gateway's key: check the variable named in `--api-key-env` |
| "Model metadata not found" warning | Set `model_context_window` |
| Codex retries a call | The upstream stream was cut; the gateway reports it as a failure Codex can retry |
