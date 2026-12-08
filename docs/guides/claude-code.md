# Claude Code with any model

Claude Code speaks the Anthropic Messages API. Voight Gateway translates it to OpenAI Chat Completions and back, so Claude Code runs on any OpenAI-compatible model: a hosted provider, or your own vLLM, llama.cpp, Ollama or LM Studio.

**Tested:** Claude Code 2.1.331 with Qwen 3.8 27B. Writing, editing and reading files, running commands, parallel tool calls and failing tools all worked.

## The quick way: voight

[voight](https://github.com/Voightxyz/cli) opens Claude Code connected to a Voight Gateway for that session only. Claude Code's own settings are not touched.

```bash
curl -fsSL https://voight.xyz/install | sh
```

(Or `brew install voightxyz/tap/voight`. Windows and other options are in the [voight README](https://github.com/Voightxyz/cli#readme).)

With the hosted Voight Gateway, which signs you in through the browser the first time:

```bash
voight run claude
```

With your own gateway, started as in step 1 below:

```bash
VOIGHT_API_KEY=your-token voight run claude --url http://127.0.0.1:4000
```

`VOIGHT_API_KEY` is the token from `--auth-token-env`, or any text if the gateway runs without one. To keep the setting in Claude Code instead, follow the steps below.

## 1. Start the gateway

```bash
export PROVIDER_API_KEY=...
npx @voightxyz/gateway \
  --upstream https://api.your-provider.com/v1 \
  --api-key-env PROVIDER_API_KEY \
  --model your-model-id
```

Keep `--model` set. Claude Code also makes background calls with its own model names (for titles and short summaries); with `--model`, every call goes to your model instead of failing upstream.

For a local model, point `--upstream` at it, for example Ollama:

```bash
npx @voightxyz/gateway --upstream http://127.0.0.1:11434/v1 --model qwen3:32b
```

## 2. Run Claude Code

```bash
ANTHROPIC_BASE_URL=http://127.0.0.1:4000 \
ANTHROPIC_AUTH_TOKEN=local \
ANTHROPIC_MODEL=your-model-id \
claude
```

`ANTHROPIC_AUTH_TOKEN` can be any text unless the gateway runs with `--auth-token-env`. In that case, use the same token.

To keep the setting, put the variables in the `env` block of `~/.claude/settings.json` (all projects) or `.claude/settings.local.json` (one project):

```json
{
  "env": {
    "ANTHROPIC_BASE_URL": "http://127.0.0.1:4000",
    "ANTHROPIC_AUTH_TOKEN": "local",
    "ANTHROPIC_MODEL": "your-model-id"
  }
}
```

## Choosing a model

Claude Code sends a long system prompt and many tools on every call. Pick a model that handles tool calls reliably and has a large context window. Small models tend to answer in plain text instead of calling a tool, or stop after one step.

## Context window

Claude Code assumes a Claude-sized context window and compacts the conversation only when it gets close to that size. On a model with a smaller window, run `/compact` or start a new session before you reach the model's limit. If you go over, the upstream rejects the call and Claude Code shows the error.

## What does not carry over

- **Thinking.** Reasoning from the model is counted in the usage but not shown.
- **Web search.** It is a tool Anthropic runs on its servers, so the model does not get it. Web fetch works, since Claude Code runs it locally.
- **Prompt caching.** By default `cache_control` is dropped and caching depends on your upstream: most hosted providers cache repeated prompt prefixes on their own. If your upstream reads `cache_control` on OpenAI text parts (Alibaba Model Studio, for example), start the gateway with `--cache-control keep`. Cached tokens the upstream reports show up in Claude Code as cache reads.
- **PDFs and file documents.** Not supported yet.

## Troubleshooting

| Symptom | Cause |
|---|---|
| `401` from the gateway | It runs with `--auth-token-env` and `ANTHROPIC_AUTH_TOKEN` does not match |
| `502` | The upstream refused the gateway's key: check the variable named in `--api-key-env` |
| Model not found | `--model` is missing, so Claude Code's own model names reach the upstream |
| The model writes tool calls as text | The model does not support tool calls well: try a larger one |
