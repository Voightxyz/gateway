# Format translation

Voight Gateway sends every call to the model as OpenAI Chat Completions, the format almost every model server speaks. Callers that speak another format are translated on the way in, and the answer is translated back to their format on the way out.

## Anthropic Messages

Used by Claude Code and the Anthropic SDKs, on `POST /v1/messages`.

| Anthropic | OpenAI |
|---|---|
| `system` (string or blocks) | First `system` message |
| Mid-conversation `system` messages | Folded in: open models accept one system message, first |
| `text` and `image` blocks (base64 or URL) | Text and `image_url` parts |
| `tool_use` / `tool_result` | `tool_calls` / `tool` messages; images a tool returns follow as a user turn; an `is_error` result is prefixed `Error: `, since OpenAI tool messages have no error flag |
| `tools`, `tool_choice` (`auto`, `any`, `tool`, `none`), `disable_parallel_tool_use` | `tools`, `tool_choice`, `parallel_tool_calls` |
| `max_tokens`, `stop_sequences`, `temperature`, `top_p` | `max_tokens`, `stop`, `temperature`, `top_p` |
| `thinking`, `metadata`, `top_k`, server tools | Dropped |
| `cache_control` | Dropped by default; with `--cache-control keep`, each marked system, text or tool-result block keeps `{"type": "ephemeral"}` on its OpenAI text part (at most 4, the last ones) |

On the way back:

- Text streams as it arrives.
- Tool calls are sent whole at the end of the answer, one `tool_use` block each, so their JSON is valid even when the upstream splits or interleaves them. Broken arguments are repaired first; see [Tool call repair](../README.md#tool-call-repair).
- Reasoning from the model is counted in the usage but not shown. While the model only reasons, a `ping` event goes out every 5 seconds so the connection never looks idle.
- A stream that stops before the answer is finished ends with an Anthropic `error` event, never with a fake end.
- Errors use the caller's format: Anthropic error types on `/v1/messages`, OpenAI errors on `/v1/chat/completions` and `/v1/responses`.

## OpenAI Responses API

Used by Codex CLI and `responses.create` in the OpenAI SDKs, on `POST /v1/responses`.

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

## Where it runs

The translation layer runs in production in the hosted Voight Gateway and was tested with real sessions of Claude Code and Codex CLI: writing, editing and reading files, running commands, parallel tool calls and failing tools.
