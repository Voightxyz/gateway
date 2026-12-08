# Guides: coding agents with any model

Each guide sets up one coding agent to run through Voight Gateway, so it can use any OpenAI-compatible model: a hosted provider, or your own vLLM, llama.cpp, Ollama or LM Studio. Every guide was tested end to end with the version it names: writing and editing files, running commands, and fixing code until its tests passed.

| Agent | Format it speaks | One command | Guide |
|---|---|---|---|
| Aider | OpenAI Chat Completions | `voight run aider` | [aider.md](aider.md) |
| Claude Code | Anthropic Messages, translated | `voight run claude` | [claude-code.md](claude-code.md) |
| Cline | OpenAI Chat Completions | editor extension | [cline.md](cline.md) |
| Codex CLI | OpenAI Responses, translated | `voight run codex` | [codex.md](codex.md) |
| Continue | OpenAI Chat Completions | editor extension | [continue.md](continue.md) |
| Crush | OpenAI Chat Completions | `voight run crush` | [crush.md](crush.md) |
| Goose | OpenAI Chat Completions | `voight run goose` | [goose.md](goose.md) |
| Kilo Code | OpenAI Chat Completions | editor extension | [kilo-code.md](kilo-code.md) |
| Oh My Pi | OpenAI Chat Completions | `voight run omp` | [oh-my-pi.md](oh-my-pi.md) |
| OpenCode | OpenAI Chat Completions | `voight run opencode` | [opencode.md](opencode.md) |
| Pi | OpenAI Chat Completions | `voight run pi` | [pi.md](pi.md) |
| Roo Code | OpenAI Chat Completions | editor extension | [roo-code.md](roo-code.md) |

## The quick way: voight

For the eight agents that run in a terminal, [voight](https://github.com/Voightxyz/cli) sets everything up for one session with a single command, on the hosted Voight Gateway or on your own (`--url http://127.0.0.1:4000`, with the gateway's token in `VOIGHT_API_KEY`). Each guide shows the command first, then the manual setup. The editor extensions are set up in their own settings.

## Start the gateway

Every guide starts the same way. Keys are read from environment variables, never from arguments:

```bash
export PROVIDER_API_KEY=...
npx @voightxyz/gateway \
  --upstream https://api.your-provider.com/v1 \
  --api-key-env PROVIDER_API_KEY \
  --model your-model-id
```

With `--model` set, every call goes to that model, whatever name the agent sends. Add more `--upstream` groups for fallback; see the [main README](../../README.md).

## Choosing a model

Coding agents send long prompts with many tools. Pick a model that calls tools reliably and has a large context window, and tell the agent the real window size where the guide shows how, so it compacts the conversation in time. The tests used Qwen 3.8 27B with a 131,072-token window.
