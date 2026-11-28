# Voight Router

[![CI](https://github.com/Voightxyz/router/actions/workflows/ci.yml/badge.svg)](https://github.com/Voightxyz/router/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-Apache%202.0-blue.svg)](LICENSE)

Open-source LLM router and gateway. Use **Claude Code**, or any OpenAI or Anthropic client, with **any OpenAI-compatible model**: hosted providers, or your own vLLM, llama.cpp, Ollama or LM Studio.

- **Format translation, both ways.** Anthropic Messages in, OpenAI Chat Completions to the model, Anthropic out. Streaming, tool calls, images and tool errors included.
- **OpenRouter compatible.** Fallback models, provider preferences, usage and reasoning options, and the `/api/v1` paths, so OpenRouter code switches by changing the base URL.
- **Fallback.** List several upstreams; if one fails before answering, the next one takes the call. Answers are never spliced across upstreams.
- **One command, or a library.** Run it with `npx`, or import the translation functions into your own gateway.
- **Small.** Zero runtime dependencies, Node 20+, about 28 kB.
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

## Endpoints

| Route | Format |
|---|---|
| `POST /v1/messages` | Anthropic Messages (Claude Code, Anthropic SDKs), translated |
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
- Errors use the caller's format: Anthropic error types on `/v1/messages`, OpenAI errors on `/v1/chat/completions`.

The translation layer runs in production in the hosted Voight Router and was tested with real Claude Code sessions: writing, editing and reading files, running commands, parallel tool calls and failing tools.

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
- `/v1/messages/count_tokens` is not implemented.
- Claude Code assumes a Claude-sized context window. On a model with a smaller one, run `/compact` or start a new session before you reach the model's limit.

## Roadmap

- The OpenAI Responses API, for Codex CLI.
- Repair of malformed JSON and tool calls.
- Prompt caching.
- Tested setup guides for coding agents.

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
