# Changelog

All notable changes to `@voightxyz/router`. Versions follow [semantic versioning](https://semver.org/).

## Unreleased

### Added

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
- `voight-router` command (`npx @voightxyz/router`) and a library export with the translation functions and the gateway handler.
- Binds to `127.0.0.1` by default; optional client token with `--auth-token-env`; upstream keys only from environment variables.
