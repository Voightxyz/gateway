# Changelog

All notable changes to `@voightxyz/gateway`. Versions follow [semantic versioning](https://semver.org/).

## 0.1.4 (2026-12-05)

### Changed

- **Renamed from `@voightxyz/router` to `@voightxyz/gateway`** (Voight Router is now Voight Gateway). Nothing breaks: the `voight-router` command stays as an alias of `voight-gateway`, the `VOIGHT_ROUTER_*` variables still work next to the new `VOIGHT_GATEWAY_*` ones, and `createRouterHandler`, `startRouter` and `RouterOptions` are still exported next to `createGatewayHandler`, `startGateway` and `GatewayOptions`.
- The container image moves to `ghcr.io/voightxyz/gateway` and the release binaries to `voight-gateway-<os>-<arch>`.
- The health check and `/` report `service: "voight-gateway"`; `/v1/models` lists models as `owned_by: "voight-gateway"`.
- The container base image, the CI actions and the Python build tools are pinned by digest or hash.

### Fixed

- Trailing slashes come off the upstream URL with a plain loop instead of a regex, so a URL with a very long run of slashes can no longer make a call slow (CodeQL `js/polynomial-redos`).

### Added

- Property-based tests with [fast-check](https://fast-check.dev) (development only; the package still has no dependencies): streams give the same output wherever the network splits them, tool-call arguments come out whole and unchanged however they arrive, repaired arguments are always a JSON object or nothing, and Anthropic text conversations keep every turn.
- Each release binary's build provenance is also attached to the release as `<file>.intoto.jsonl`.
- CodeQL analysis of the engine, the Python checker and the workflows.
- Dependabot version updates: monthly, grouped, only versions public for at least 14 days.

## 0.1.3 (2026-11-29)

### Added

- **Prompt caching.** `--cache-control keep` (library: `anthropicToOpenAI(body, { keepCacheControl: true })`) passes Claude Code's `cache_control` markers on to upstreams that read them, as `{"type": "ephemeral"}` on the OpenAI text parts of the marked system, text and tool-result blocks, at most 4. Default unchanged: dropped.
- Cached prompt tokens reported by the upstream (OpenAI's `cached_tokens` or DeepSeek's `prompt_cache_hit_tokens`) come back to Anthropic callers as `cache_read_input_tokens`, with `input_tokens` counting the rest, as Anthropic does. `anthropicUsageOf` is exported.

- **Container image** `ghcr.io/voightxyz/gateway` (linux/amd64 and linux/arm64), built from this repository on every release, running as a non-root user with a health check.
- **Single-file binaries** for Linux (x64, arm64), macOS (arm64, x64) and Windows (x64) on every release, built with Node's single executable applications. Not signed by Apple or Microsoft. `npm run build:binary` builds one for the current machine.
- Every release carries `SHA256SUMS`, a CycloneDX SBOM and build provenance attestations for the binaries and the image.
- OpenSSF Scorecard analysis, with its badge in the README.
- **voight-check** ([python/](python/README.md)): a Python command (3.10+), standard library only, that tells whether a model behind any OpenAI-compatible endpoint is ready for coding agents (tool calls repeated and validated against the schema, tool results, tool calls in streams, parallel calls, JSON output, long context, prompt caching).

## 0.1.2 (2026-11-28)

### Added

- **Tool call repair.** Broken tool-call arguments are fixed before they reach the agent: JSON syntax (trailing or missing commas, raw line breaks and stray quotes in strings, single quotes, unquoted keys, Python literals, comments, a code fence or text around the object, missing closing brackets) and values that do not match the tool's schema (booleans, numbers and strings, arrays and objects sent as JSON strings). Nothing is invented: a guessed reading is only kept when every field is one the tool's schema declares, numbers that would lose digits are not converted, and an answer cut by the token limit is never repaired. On by default for Anthropic and Responses callers; `--tool-repair all` adds `/v1/chat/completions`, `--tool-repair off` turns it off. Repairs are counted in the log line, never with content.
- Library: `repairToolArguments`, `repairJson`, `coerceToSchema`, `toolSchemas`, `repairChatCompletion`, `createToolCallRepairStream`, and a `repair` option on the answer builders.
- Tested setup guides for 12 coding agents in [docs/guides](docs/guides/README.md): Claude Code, Codex CLI, OpenCode, Pi, Oh My Pi, Crush, Cline, Roo Code, Kilo Code, Continue, Aider and Goose.
- Field-by-field translation reference in [docs/translation.md](docs/translation.md).
- Contributing guide and security policy.

### Changed

- README reorganized: supported agents first, configuration in its own section, translation details moved to `docs/`.

## 0.1.1 (2026-11-28)

### Added

- **OpenAI Responses API** (`POST /v1/responses`), so Codex CLI works with any OpenAI-compatible model. Developer and system messages fold into the first system message; function, custom (freeform) and namespaced tools are supported; the stream carries the events Codex and the OpenAI SDKs read, ending in `response.completed`, `response.incomplete` or a retryable `response.failed`. `previous_response_id` is refused, since nothing is stored.
- **OpenRouter request shape.** OpenRouter code works by changing only the base URL and the key: fallback models (`models`), provider preferences (`order`, `only`, `ignore`, `allow_fallbacks`, matched by upstream name), `usage.include`, `reasoning.effort` and `reasoning.exclude`. `route`, `transforms` and `plugins` are dropped, and `/api/v1/...` paths answer like `/v1/...`.
- `--name` labels an upstream for logs and provider preferences.
- Usage carries cached tokens when the upstream reports them.

## 0.1.0 (2026-11-28)

First release.

- Anthropic Messages (`POST /v1/messages`) translated to OpenAI Chat Completions and back, so Claude Code and the Anthropic SDKs work with any OpenAI-compatible model. Streaming, tool calls, images and tool errors included.
- OpenAI Chat Completions passthrough (`POST /v1/chat/completions`), `GET /v1/models` and `GET /health`.
- Fallback across several upstreams.
- `voight-gateway` command (`npx @voightxyz/gateway`) and a library export with the translation functions and the gateway handler.
- Binds to `127.0.0.1` by default; optional client token with `--auth-token-env`; upstream keys only from environment variables.
