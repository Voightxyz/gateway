# Voight Router

[![CI](https://github.com/Voightxyz/router/actions/workflows/ci.yml/badge.svg)](https://github.com/Voightxyz/router/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-Apache%202.0-blue.svg)](LICENSE)

Open-source LLM router and gateway. Use **Claude Code**, **Codex CLI**, or any OpenAI or Anthropic client, with **any OpenAI-compatible model**: hosted providers, or your own vLLM, llama.cpp, Ollama or LM Studio.

- **Format translation, both ways.** Anthropic Messages or the OpenAI Responses API in, OpenAI Chat Completions to the model, the caller's format out. Streaming, tool calls, images and tool errors included.
- **OpenRouter compatible.** Fallback models, provider preferences, usage and reasoning options, and the `/api/v1` paths, so OpenRouter code switches by changing the base URL.
- **Fallback.** List several upstreams; if one fails before answering, the next one takes the call. Answers are never spliced across upstreams.
- **One command, or a library.** Run it with `npx`, or import the translation functions into your own gateway.
- **Small.** Zero runtime dependencies, Node 20+, about 50 kB packed.
- **Nothing stored.** Prompts and answers only pass through memory. Logs hold method, path, upstream, status and time.

## Quick start: Claude Code with any model

Start the router in front of your provider. Keys are read from environment variables, never from arguments.

```bash
export PROVIDER_API_KEY=...
npx @voightxyz/router \
  --upstream https://api.your-provider.com/v1 \
  --api-key-env PROVIDER_API_KEY \
  --model your-model-id
```

Point Claude Code at it:

```bash
ANTHROPIC_BASE_URL=http://127.0.0.1:4000 ANTHROPIC_AUTH_TOKEN=local ANTHROPIC_MODEL=your-model-id claude
```

With `--model` set, every request goes to that model, including the background calls Claude Code makes with its own model names.

A local model works the same way, for example Ollama:

```bash
npx @voightxyz/router --upstream http://127.0.0.1:11434/v1 --model qwen3:32b
```

## Codex CLI with any model

Start the router as above, then add a provider to `~/.codex/config.toml`:

```toml
model = "your-model-id"
model_provider = "voight-router"
model_context_window = 131072  # your model's context window

[model_providers.voight-router]
name = "Voight Router"
base_url = "http://127.0.0.1:4000/v1"
wire_api = "responses"
```

Then run `codex` as usual. Codex speaks only the OpenAI Responses API; the router translates it for the model and back. If the router runs with `--auth-token-env`, add `env_key = "NAME"` to the provider, with the token in that variable.

Codex warns that it has no metadata for the model. Setting `model_context_window` tells it when to compact the conversation.

### Fallback

Repeat the upstream group. Order is priority:

```bash
npx @voightxyz/router \
  --upstream https://api.provider-a.com/v1 --api-key-env KEY_A --model model-a \
  --upstream http://127.0.0.1:8000/v1 --model model-b
```

The next upstream is tried when the current one is unreachable or answers 404, 408, 409, 429 or 5xx. A 400 is returned as is, since it would fail the same way anywhere.

### Options

| Option | Default | |
|---|---|---|
| `--upstream <url>` | | Base URL of an OpenAI-compatible API (repeat for fallback) |
| `--api-key-env <NAME>` | | Environment variable with the key for the upstream before it |
| `--model <id>` | client's model | Model id sent to the upstream before it |
| `--name <label>` | upstream host | Name of the upstream before it, for logs and provider preferences |
| `--port <n>` | `4000` | |
| `--host <addr>` | `127.0.0.1` | |
| `--auth-token-env <NAME>` | | Require clients to send this token (`x-api-key` or `Authorization: Bearer`) |
| `--timeout <seconds>` | `600` | Deadline for one call |

A single upstream can also come from `VOIGHT_ROUTER_UPSTREAM`, `VOIGHT_ROUTER_API_KEY` and `VOIGHT_ROUTER_MODEL`.

## Guides for coding agents

Tested setups, one per agent: [Claude Code](docs/guides/claude-code.md), [Codex CLI](docs/guides/codex.md), [OpenCode](docs/guides/opencode.md), [Pi](docs/guides/pi.md), [Oh My Pi](docs/guides/oh-my-pi.md), [Crush](docs/guides/crush.md), [Cline](docs/guides/cline.md), [Roo Code](docs/guides/roo-code.md), [Kilo Code](docs/guides/kilo-code.md), [Continue](docs/guides/continue.md), [Aider](docs/guides/aider.md) and [Goose](docs/guides/goose.md). Each one was run end to end: editing files, running commands and fixing code until its tests passed. See the [guides index](docs/guides/README.md).

## Endpoints

| Route | Format |
|---|---|
| `POST /v1/messages` | Anthropic Messages (Claude Code, Anthropic SDKs), translated |
| `POST /v1/responses` | OpenAI Responses API (Codex CLI, `responses.create` in the OpenAI SDKs), translated |
| `POST /v1/chat/completions` | OpenAI Chat Completions, with the OpenRouter extras below |
| `GET /v1/models` | The configured models |
| `GET /health` | |

Every `/v1/...` route also answers on `/api/v1/...`, the path OpenRouter clients use.

## OpenRouter request shape

Code written for OpenRouter works by changing only the base URL (`http://127.0.0.1:4000/api/v1`) and the key. The extras are taken out of the body, so upstreams only ever receive plain OpenAI requests:

| Field | What the router does |
|---|---|
| `models: [...]` | Fallback models, tried in order after `model` when one fails before answering (when the upstreams do not force a model with `--model`) |
| `provider.order`, `only`, `ignore`, `allow_fallbacks` | Applied to your upstreams, matched by `--name` |
| `usage: { include: true }` | Usage in the answer, streams included |
| `reasoning: { effort }` | Sent as OpenAI `reasoning_effort` |
| `reasoning: { exclude: true }` | Reasoning removed from the answer |
| `route`, `transforms`, `plugins` | Dropped |
| `provider.max_price`, `data_collection`, `zdr` | Accepted, not enforced: the open gateway knows nothing about your upstreams' prices or data policies |

## What gets translated

### Anthropic Messages

| Anthropic | OpenAI |
|---|---|
| `system` (string or blocks) | First `system` message |
| Mid-conversation `system` messages | Folded in: open models accept one system message, first |
| `text` and `image` blocks (base64 or URL) | Text and `image_url` parts |
| `tool_use` / `tool_result` | `tool_calls` / `tool` messages; images a tool returns follow as a user turn |
| `tools`, `tool_choice` (`auto`, `any`, `tool`, `none`), `disable_parallel_tool_use` | `tools`, `tool_choice`, `parallel_tool_calls` |
| `max_tokens`, `stop_sequences`, `temperature`, `top_p` | `max_tokens`, `stop`, `temperature`, `top_p` |
| `thinking`, `cache_control`, `metadata`, `top_k`, server tools | Dropped |

On the way back:

- Text streams as it arrives.
- Tool calls are sent whole at the end of the answer, one `tool_use` block each, so their JSON is valid even when the upstream splits or interleaves them.
- Reasoning from the model is counted in the usage but not shown. While the model only reasons, a `ping` event goes out every 5 seconds so the connection never looks idle.
- A stream that stops before the answer is finished ends with an Anthropic `error` event, never with a fake end.
- Errors use the caller's format: Anthropic error types on `/v1/messages`, OpenAI errors on `/v1/chat/completions` and `/v1/responses`.

### OpenAI Responses API

| Responses | Chat Completions |
|---|---|
| `instructions`, `developer` and `system` messages | First `system` message (later ones go in as a user turn) |
| `input` (string or items), `input_text` and `input_image` parts | Messages with text and `image_url` parts |
| `function_call` / `function_call_output` | `tool_calls` / `tool` messages |
| `function` tools | `tools` |
| `custom` (freeform) tools | A function with one `input` string; answered as `custom_tool_call` |
| Tools inside a `namespace` | Flattened to `namespace__name`; answered with their namespace |
| `tool_choice`, `parallel_tool_calls`, `max_output_tokens`, `temperature`, `top_p` | `tool_choice`, `parallel_tool_calls`, `max_tokens`, `temperature`, `top_p` |
| `reasoning.effort`, `text.format` (JSON schema) | `reasoning_effort`, `response_format` |
| Hosted tools (web search, file search...), `reasoning` items, `include`, `store` | Dropped |

On the way back, the stream carries the events Codex and the OpenAI SDKs read: `response.created`, text deltas, one output item per message or tool call, and `response.completed` with the usage. A cut stream ends in `response.failed`, which Codex retries; an answer stopped by the token limit ends in `response.incomplete`.

The translation layer runs in production in the hosted Voight Router and was tested with real sessions of Claude Code and Codex CLI: writing, editing and reading files, running commands, parallel tool calls and failing tools.

## Use it as a library

```ts
import { anthropicToOpenAI, openAIToAnthropic, createAnthropicStream } from '@voightxyz/router'

const translated = anthropicToOpenAI(anthropicRequestBody)
if (!translated.ok) throw new Error(translated.message)
// send translated.body to any OpenAI-compatible API, then:
const message = openAIToAnthropic(openAIResponseJson, 'model-id')

// streaming: feed the upstream's SSE text, forward what comes out
const stream = createAnthropicStream({ publicModel: 'model-id' })
// stream.push(chunk) for each chunk, then stream.flush() + stream.end(failed)
```

The Responses API works the same way with `responsesToOpenAI`, `openAIToResponses` and `createResponsesStream`; pass the `context` the request translation returns to the answer builders.

Or mount the whole gateway in your own Node server:

```ts
import http from 'node:http'
import { createRouterHandler } from '@voightxyz/router'

http.createServer(createRouterHandler({ upstreams: [{ baseUrl: 'https://api.example.com/v1', apiKey: process.env.KEY, model: 'model-id' }] })).listen(4000)
```

## Security

- Binds to `127.0.0.1` by default. If you bind it elsewhere, set `--auth-token-env`; otherwise anyone who reaches it spends your keys.
- Upstream keys come only from environment variables, so they stay out of shell history.
- The upstream refusing the router's key is reported as a 502, never as the caller's authentication error.

## Known limits

- PDF and file documents are not supported yet.
- Nothing is stored, so `previous_response_id` is refused: send the whole conversation each time, as Codex does.
- `/v1/messages/count_tokens` is not implemented.
- Claude Code assumes a Claude-sized context window. On a model with a smaller one, run `/compact` or start a new session before you reach the model's limit.

## Roadmap

- Repair of malformed JSON and tool calls.
- Prompt caching.
- More tested agent guides.

## Hosted version

[Voight Router](https://voight.xyz/router) runs this same engine behind a single Voight key: one prepaid balance for many models, no provider accounts to manage, and every call visible in Voight Observability. Join the waitlist at [voight.xyz/router](https://voight.xyz/router).

## Contributing

Issues and pull requests are welcome.

```bash
npm install
npm test
```

## License

[Apache 2.0](LICENSE)
