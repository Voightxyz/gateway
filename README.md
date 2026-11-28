<p align="center">
  <img src="https://raw.githubusercontent.com/Voightxyz/router/main/docs/assets/voight-router.png" alt="Voight Router: Claude Code, Codex and ten more coding agents on any OpenAI-compatible model" width="100%">
</p>

# Voight Router

[![CI](https://github.com/Voightxyz/router/actions/workflows/ci.yml/badge.svg)](https://github.com/Voightxyz/router/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@voightxyz/router)](https://www.npmjs.com/package/@voightxyz/router)
[![License](https://img.shields.io/badge/license-Apache%202.0-blue.svg)](LICENSE)

**[Guides](docs/guides/README.md)** · **[npm](https://www.npmjs.com/package/@voightxyz/router)** · **[Hosted version](https://voight.xyz/router)** · **[Changelog](CHANGELOG.md)**

Open-source LLM router and gateway. Use **Claude Code**, **Codex CLI** and ten more coding agents, or any OpenAI or Anthropic client, with **any OpenAI-compatible model**: hosted providers, or your own vLLM, llama.cpp, Ollama or LM Studio.

- **Format translation, both ways.** Anthropic Messages or the OpenAI Responses API in, OpenAI Chat Completions to the model, the caller's format out. Streaming, tool calls, images and tool errors included.
- **OpenRouter compatible.** Fallback models, provider preferences, usage and reasoning options, and the `/api/v1` paths, so OpenRouter code switches by changing the base URL.
- **Fallback.** List several upstreams; if one fails before answering, the next one takes the call. Answers are never spliced across upstreams.
- **One command, or a library.** Run it with `npx`, or import the translation functions into your own gateway.
- **Small.** Zero runtime dependencies, Node 20+, about 50 kB packed.
- **Nothing stored.** Prompts and answers only pass through memory. Logs hold method, path, upstream, status and time.

## Works with

Each agent below was run end to end through the router: editing files, running commands and fixing code until its tests passed. Every guide names the version it was tested with.

| Agent | Format it speaks | Guide |
|---|---|---|
| Claude Code | Anthropic Messages, translated | [claude-code.md](docs/guides/claude-code.md) |
| Codex CLI | OpenAI Responses, translated | [codex.md](docs/guides/codex.md) |
| OpenCode | OpenAI Chat Completions | [opencode.md](docs/guides/opencode.md) |
| Pi | OpenAI Chat Completions | [pi.md](docs/guides/pi.md) |
| Oh My Pi | OpenAI Chat Completions | [oh-my-pi.md](docs/guides/oh-my-pi.md) |
| Crush | OpenAI Chat Completions | [crush.md](docs/guides/crush.md) |
| Cline | OpenAI Chat Completions | [cline.md](docs/guides/cline.md) |
| Roo Code | OpenAI Chat Completions | [roo-code.md](docs/guides/roo-code.md) |
| Kilo Code | OpenAI Chat Completions | [kilo-code.md](docs/guides/kilo-code.md) |
| Continue | OpenAI Chat Completions | [continue.md](docs/guides/continue.md) |
| Aider | OpenAI Chat Completions | [aider.md](docs/guides/aider.md) |
| Goose | OpenAI Chat Completions | [goose.md](docs/guides/goose.md) |

Any other OpenAI or Anthropic client works the same way: point its base URL at the router.

## Quick start

Start the router in front of your provider. Keys are read from environment variables, never from arguments.

```bash
export PROVIDER_API_KEY=...
npx @voightxyz/router \
  --upstream https://api.your-provider.com/v1 \
  --api-key-env PROVIDER_API_KEY \
  --model your-model-id
```

Then point your agent at `http://127.0.0.1:4000`. For example, Claude Code:

```bash
ANTHROPIC_BASE_URL=http://127.0.0.1:4000 ANTHROPIC_AUTH_TOKEN=local ANTHROPIC_MODEL=your-model-id claude
```

With `--model` set, every request goes to that model, including the background calls Claude Code makes with its own model names. For Codex CLI and the other agents, follow their [guide](#works-with).

A local model works the same way, for example Ollama:

```bash
npx @voightxyz/router --upstream http://127.0.0.1:11434/v1 --model qwen3:32b
```

## Configuration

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

## Format translation

Anthropic Messages and OpenAI Responses requests are translated to Chat Completions for the model, and the answer goes back in the caller's format, streaming included. Tool calls are sent whole, so their JSON stays valid even when the upstream splits them. A stream that stops mid-answer ends with an error event, never with a fake end.

The field-by-field tables are in [docs/translation.md](docs/translation.md). The translation layer runs in production in the hosted Voight Router and was tested with real sessions of Claude Code and Codex CLI.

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

To report a vulnerability, see [SECURITY.md](SECURITY.md).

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

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for the setup, the tests and how to add a tested guide for another agent.

## License

[Apache 2.0](LICENSE)
