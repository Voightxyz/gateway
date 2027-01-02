<p align="center">
  <img src="https://raw.githubusercontent.com/Voightxyz/gateway/main/docs/assets/voight-gateway-banner.png" alt="Voight Gateway: any coding agent or app on any OpenAI-compatible model" width="100%">
</p>

# Voight Gateway

> Formerly **Voight Router** (`@voightxyz/router`). Same engine, new name: the `voight-router` command, the `VOIGHT_ROUTER_*` variables and the old function names keep working.

[![CI](https://github.com/Voightxyz/gateway/actions/workflows/ci.yml/badge.svg)](https://github.com/Voightxyz/gateway/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@voightxyz/gateway)](https://www.npmjs.com/package/@voightxyz/gateway)
[![License](https://img.shields.io/badge/license-Apache%202.0-blue.svg)](LICENSE)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/Voightxyz/gateway/badge)](https://scorecard.dev/viewer/?uri=github.com/Voightxyz/gateway)

**[Guides](docs/guides/README.md)** · **[npm](https://www.npmjs.com/package/@voightxyz/gateway)** · **[Hosted on Voight](https://voight.xyz/gateway)** · **[Changelog](CHANGELOG.md)**

**Coding agents and AI apps are tied to one API format, and open models often break their tool calls.** Voight Gateway sits in between, so any agent or app that speaks the OpenAI or Anthropic API can use any OpenAI-compatible model: a hosted provider, or your own vLLM, llama.cpp, Ollama or LM Studio.

- **Format translation, both ways.** Anthropic Messages or the OpenAI Responses API in, OpenAI Chat Completions to the model, the caller's format out. Streaming, tool calls, images and tool errors included.
- **Tool call repair.** Broken tool-call arguments from open models are fixed before they reach the agent: JSON syntax, and values that do not match the tool's schema.
- **OpenRouter compatible.** Fallback models, provider preferences, usage and reasoning options, and the `/api/v1` paths, so OpenRouter code switches by changing the base URL.
- **Fallback.** List several upstreams; if one fails before answering, the next one takes the call. Answers are never spliced across upstreams.
- **Runs anywhere.** With `npx`, a container image or a single-file binary, or as a library in your own gateway. Zero runtime dependencies, about 60 kB packed.
- **Nothing stored.** Prompts and answers only pass through memory. Logs hold method, path, upstream, status and time.

## Works with

Each agent below was run end to end through the gateway: editing files, running commands and fixing code until its tests passed. Every guide names the version it was tested with.

| Agent | Format it speaks | Guide |
|---|---|---|
| Aider | OpenAI Chat Completions | [aider.md](docs/guides/aider.md) |
| Claude Code | Anthropic Messages, translated | [claude-code.md](docs/guides/claude-code.md) |
| Cline | OpenAI Chat Completions | [cline.md](docs/guides/cline.md) |
| Codex CLI | OpenAI Responses, translated | [codex.md](docs/guides/codex.md) |
| Continue | OpenAI Chat Completions | [continue.md](docs/guides/continue.md) |
| Crush | OpenAI Chat Completions | [crush.md](docs/guides/crush.md) |
| Goose | OpenAI Chat Completions | [goose.md](docs/guides/goose.md) |
| Kilo Code | OpenAI Chat Completions | [kilo-code.md](docs/guides/kilo-code.md) |
| Oh My Pi | OpenAI Chat Completions | [oh-my-pi.md](docs/guides/oh-my-pi.md) |
| OpenCode | OpenAI Chat Completions | [opencode.md](docs/guides/opencode.md) |
| Pi | OpenAI Chat Completions | [pi.md](docs/guides/pi.md) |
| Roo Code | OpenAI Chat Completions | [roo-code.md](docs/guides/roo-code.md) |

Your own app works the same way: point any OpenAI or Anthropic SDK, or plain HTTP, at the gateway.

> **Don't want to host it yourself?** Use the hosted version on Voight: one API key, no server to run, and Qwen 3.8 free for verified accounts. [Get a key](https://dashboard.voight.xyz/models)

## Where Voight is built in

These open-source projects ship Voight as a provider or document how to connect it, through the hosted version.

| Project | Stars | What is there |
|---|---|---|
| [Hermes Agent](https://github.com/NousResearch/hermes-agent/blob/main/plugin-catalog/voight.yaml) | ★ 278K | Plugin in the official catalog |
| [claw-code](https://github.com/ultraworkers/claw-code/pull/4154) | ★ 194K | Setup guide in the official docs |
| [MoneyPrinterTurbo](https://github.com/harry0703/MoneyPrinterTurbo/pull/2020) | ★ 151K | Built-in provider |
| [LangChain](https://github.com/langchain-ai/docs/pull/9259) | ★ 151K | Listed in the official provider docs |
| [claude-mem](https://github.com/thedotmack/claude-mem/pull/8192) | ★ 125K | Built-in provider preset |
| [OmniRoute](https://github.com/cheaper-inference/OmniRoute/pull/24272) | ★ 98K | Built-in provider |
| [Fabric](https://github.com/danielmiessler/Fabric/pull/2498) | ★ 45K | Built-in provider |
| [Cindy](https://github.com/makecindy/cindy/pull/28812) | ★ 12K | Built-in provider preset |
| [FunClip](https://github.com/modelscope/FunClip/pull/317) | ★ 6.7K | Built-in provider |
| [DeepChat](https://github.com/ThinkInAIXYZ/deepchat/pull/2839) | ★ 6.5K | Built-in provider |
| [Jantt](https://github.com/AhmadHassan-BTed/Jantt/pull/90) | ★ 6.2K | Built-in provider |
| [NVIDIA SkillEvaluator](https://github.com/NVIDIA/SkillEvaluator/pull/1291) | ★ 5.4K | Setup guide in the official docs |
| [nanoMuse](https://github.com/nano-muse/nanoMuse/pull/1188) | ★ 5.1K | Built-in provider |
| [TanStack AI](https://github.com/TanStack/ai/pull/2768) | ★ 3.4K | Listed in the official provider docs |
| [gajae-code](https://github.com/Yeachan-Heo/gajae-code/pull/8948) | ★ 3.2K | Built-in provider |
| [gortex](https://github.com/zzet/gortex/pull/3526) | ★ 3.1K | Built-in provider preset |
| [Paca](https://github.com/Paca-AI/paca/pull/1203) | ★ 2.3K | Built-in provider |
| [CyberVerse](https://github.com/dsd2077/CyberVerse/pull/77) | ★ 2.1K | Built-in provider |
| [chatgpt-web](https://github.com/Niek/chatgpt-web/pull/758) | ★ 2K | Built-in provider |
| [WebBrain](https://github.com/webbrain-one/webbrain/pull/3585) | ★ 2K | Built-in provider |
| [llama.vscode](https://github.com/ggml-org/llama.vscode/pull/327) | ★ 1.6K | Built-in provider |
| [npcpy](https://github.com/NPC-Worldwide/npcpy/pull/557) | ★ 1.5K | Built-in provider |
| [chunkhound](https://github.com/chunkhound/chunkhound/pull/822) | ★ 1.5K | Built-in provider |
| [octotools](https://github.com/octotools/octotools/pull/85) | ★ 1.5K | Built-in provider |
| [MouseTooltipTranslator](https://github.com/ttop32/MouseTooltipTranslator/pull/396) | ★ 1.4K | Built-in provider preset |
| [agenticos](https://github.com/vstorm-co/agenticos/blob/main/docs/models.md) | ★ 1.1K | Built-in provider |
| [TimeTracker](https://github.com/DRYTRIX/TimeTracker/pull/1192) | ★ 664 | Built-in provider |
| [OpenTerminalUI](https://github.com/Hitheshkaranth/OpenTerminalUI/pull/31) | ★ 437 | Built-in provider |
| [relay-ai](https://github.com/jacob-bd/relay-ai/pull/115) | ★ 231 | Built-in provider template |

Want Voight in your project? [Open an issue](https://github.com/Voightxyz/gateway/issues).

## Quick start

Start the gateway in front of your provider. Keys are read from environment variables, never from arguments.

```bash
export PROVIDER_API_KEY=...
npx @voightxyz/gateway \
  --upstream https://api.your-provider.com/v1 \
  --api-key-env PROVIDER_API_KEY \
  --model your-model-id
```

Then point any agent or app at it: `http://127.0.0.1:4000/v1` for OpenAI clients, `http://127.0.0.1:4000` for Anthropic ones. For example:

```bash
curl http://127.0.0.1:4000/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{"model": "your-model-id", "messages": [{"role": "user", "content": "Hello"}]}'
```

With `--model` set, every request goes to that model, whatever model name the client sends (some agents also make background calls with their own model names). For each coding agent, follow its [guide](#works-with).

A local model works the same way, for example Ollama:

```bash
npx @voightxyz/gateway --upstream http://127.0.0.1:11434/v1 --model qwen3:32b
```

### Without Node

**Container image** (Linux, amd64 and arm64). Inside the container the gateway listens on all interfaces:

```bash
docker run --rm -p 4000:4000 -e PROVIDER_API_KEY \
  ghcr.io/voightxyz/gateway \
  --upstream https://api.your-provider.com/v1 \
  --api-key-env PROVIDER_API_KEY \
  --model your-model-id
```

**Single-file binary** for Linux (x64, arm64), macOS (Apple Silicon, Intel) and Windows (x64), attached to every [release](https://github.com/Voightxyz/gateway/releases) with `SHA256SUMS`. The binaries are not signed by Apple or Microsoft, so the first run shows a warning. On macOS, after checking the checksum:

```bash
tar -xzf voight-gateway-macos-arm64.tar.gz
xattr -d com.apple.quarantine voight-gateway-macos-arm64
./voight-gateway-macos-arm64 --upstream http://127.0.0.1:11434/v1 --model qwen3:32b
```

Each release also carries an SBOM (`voight-gateway-sbom.cdx.json`) and build provenance for the binaries and the image, which you can verify with `gh attestation verify <file> --repo Voightxyz/gateway`. From 0.1.4 each binary's provenance is also attached next to it as `<file>.intoto.jsonl`, for offline checks with `--bundle`.

### Check a model first

[`voight-check`](python/README.md) (Python, `pip install voight-check`) tells you whether a model behind any OpenAI-compatible endpoint, the gateway included, is ready for coding agents: valid tool calls, tool results, tool calls in streams, JSON, long context and prompt caching.

## Configuration

### Fallback

Repeat the upstream group. Order is priority:

```bash
npx @voightxyz/gateway \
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
| `--tool-repair <mode>` | `translated` | Where broken tool-call arguments are repaired: `translated`, `all` or `off`. See [Tool call repair](#tool-call-repair) |
| `--cache-control <mode>` | `drop` | `keep` passes Anthropic `cache_control` markers on as `{"type": "ephemeral"}` on the OpenAI text parts, for upstreams that read them (Alibaba Model Studio, for example). Leave it at `drop` for upstreams that do not |

A single upstream can also come from `VOIGHT_GATEWAY_UPSTREAM`, `VOIGHT_GATEWAY_API_KEY` and `VOIGHT_GATEWAY_MODEL` (the older `VOIGHT_ROUTER_*` names still work).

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

| Field | What the gateway does |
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

The field-by-field tables are in [docs/translation.md](docs/translation.md). The translation layer runs in production in the hosted Voight Gateway and was tested with real sessions of Claude Code and Codex CLI.

## Tool call repair

Open models sometimes send tool-call arguments that are not valid JSON, or that are valid but do not match the tool's schema. Without repair, the agent gets a failed tool call and the model has to write it again. The gateway fixes what it can before the answer reaches the agent.

**JSON syntax:** trailing or missing commas, raw line breaks and stray quotes inside strings (common when the model writes code into a file), single quotes, unquoted keys, `True`/`None`, comments, a code fence or text around the object, and closing brackets left out.

**Values, against the tool's schema:** `"true"` where a boolean is expected, `"5"` where a number is, a number where a string is, and arrays or objects sent as a JSON string, such as a `todos` list.

What it never does:

- Repair an answer cut by the token limit. Finishing a half-written call would be a guess, so the agent sees that the model ran out of tokens.
- Add, rename or remove a field, or touch a value whose schema uses `anyOf`, `oneOf`, `allOf`, `not` or `$ref`.
- Keep a guess it cannot check. Reading a quote inside a string as part of the text, or adding a missing comma, is only kept when every field of the result is one the tool's schema declares. Otherwise, and whenever it cannot repair, the call stays as before: `{}` on the translated routes, and the model's own text on `/v1/chat/completions`.
- Convert a number that would lose digits, such as a long id.

| `--tool-repair` | Where |
|---|---|
| `translated` (default) | Answers translated for Claude Code, Codex and other Anthropic or Responses clients. Tool calls already arrive whole there, so streaming does not change. |
| `all` | Also `/v1/chat/completions`. Streamed tool calls are then held back and sent whole, repaired, at the end of the answer, instead of as they are written. |
| `off` | Nowhere. |

Each repaired call adds `repaired=N` to the gateway's log line for that request. The content is never logged.

## Use it as a library

```ts
import { anthropicToOpenAI, openAIToAnthropic, createAnthropicStream } from '@voightxyz/gateway'

const translated = anthropicToOpenAI(anthropicRequestBody)
if (!translated.ok) throw new Error(translated.message)
// send translated.body to any OpenAI-compatible API, then:
const message = openAIToAnthropic(openAIResponseJson, 'model-id')

// streaming: feed the upstream's SSE text, forward what comes out
const stream = createAnthropicStream({ publicModel: 'model-id' })
// stream.push(chunk) for each chunk, then stream.flush() + stream.end(failed)
```

The Responses API works the same way with `responsesToOpenAI`, `openAIToResponses` and `createResponsesStream`; pass the `context` the request translation returns to the answer builders.

The answer builders repair broken tool-call arguments by default; pass `repair: { schemas, onRepair }` (built with `toolSchemas(body.tools)`) to add the schema fixes and count repairs, or `repair: { enabled: false }` to turn it off. `repairToolArguments(args, schema)` repairs one call's arguments on its own.

Or mount the whole gateway in your own Node server:

```ts
import http from 'node:http'
import { createGatewayHandler } from '@voightxyz/gateway'

http.createServer(createGatewayHandler({ upstreams: [{ baseUrl: 'https://api.example.com/v1', apiKey: process.env.KEY, model: 'model-id' }] })).listen(4000)
```

## Security

- Binds to `127.0.0.1` by default. If you bind it elsewhere, set `--auth-token-env`; otherwise anyone who reaches it spends your keys.
- Upstream keys come only from environment variables, so they stay out of shell history.
- The upstream refusing the gateway's key is reported as a 502, never as the caller's authentication error.

To report a vulnerability, see [SECURITY.md](SECURITY.md).

## Known limits

- PDF and file documents are not supported yet.
- Nothing is stored, so `previous_response_id` is refused: send the whole conversation each time, as Codex does.
- `/v1/messages/count_tokens` is not implemented.
- Tool calls a model writes as plain text (for example `<tool_call>{...}</tool_call>` when its server does not parse them) are not turned into calls. Configure the model server's tool parser instead.
- Claude Code assumes a Claude-sized context window. On a model with a smaller one, run `/compact` or start a new session before you reach the model's limit.

## Roadmap

- Prompt caching.
- More tested agent guides.

## Hosted version

[Voight](https://voight.xyz/gateway), the open inference market, runs this same engine behind a single Voight key: open models from independent providers at the best available prices, one balance, a monthly limit per key and every call with its exact cost. Get a key at [dashboard.voight.xyz](https://dashboard.voight.xyz/models).

To open the coding agent you already use on it, with no key to copy, use [voight](https://github.com/Voightxyz/cli):

```bash
curl -fsSL https://voight.xyz/install | sh
```

On Windows (PowerShell):

```powershell
irm https://voight.xyz/install.ps1 | iex
```

Then:

```bash
voight run
```

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for the setup, the tests and how to add a tested guide for another agent.

## License

[Apache 2.0](LICENSE)
