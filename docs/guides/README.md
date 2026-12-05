# Guides: coding agents with any model

Each guide sets up one coding agent to run through Voight Gateway, so it can use any OpenAI-compatible model: a hosted provider, or your own vLLM, llama.cpp, Ollama or LM Studio. Every guide was tested end to end with the version it names: writing and editing files, running commands, and fixing code until its tests passed.

| Agent | Format it speaks | Guide |
|---|---|---|
| Aider | OpenAI Chat Completions | [aider.md](aider.md) |
| Claude Code | Anthropic Messages, translated | [claude-code.md](claude-code.md) |
| Cline | OpenAI Chat Completions | [cline.md](cline.md) |
| Codex CLI | OpenAI Responses, translated | [codex.md](codex.md) |
| Continue | OpenAI Chat Completions | [continue.md](continue.md) |
| Crush | OpenAI Chat Completions | [crush.md](crush.md) |
| Goose | OpenAI Chat Completions | [goose.md](goose.md) |
| Kilo Code | OpenAI Chat Completions | [kilo-code.md](kilo-code.md) |
| Oh My Pi | OpenAI Chat Completions | [oh-my-pi.md](oh-my-pi.md) |
| OpenCode | OpenAI Chat Completions | [opencode.md](opencode.md) |
| Pi | OpenAI Chat Completions | [pi.md](pi.md) |
| Roo Code | OpenAI Chat Completions | [roo-code.md](roo-code.md) |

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
