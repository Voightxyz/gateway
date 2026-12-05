# Contributing

Issues and pull requests are welcome: bug reports, fixes, new translation cases and tested guides for more agents.

## Setup

Node 20 or later.

```bash
npm install
npm run typecheck
npm test
npm run build
```

CI runs the same four steps on Node 20, 22 and 24 for every pull request.

## Project layout

| Path | What it holds |
|---|---|
| `src/anthropic.ts` | Anthropic Messages ↔ Chat Completions translation, requests, answers and streams |
| `src/responses.ts` | OpenAI Responses ↔ Chat Completions translation |
| `src/openrouter.ts` | The OpenRouter request extras: fallback models, provider preferences, usage and reasoning options |
| `src/repair.ts` | Repair of broken tool-call arguments: JSON syntax and values against the tool's schema |
| `src/toolcalls.ts` | Tool-call repair for answers that pass through untouched otherwise (`--tool-repair all`) |
| `src/sse.ts` | Line-by-line rewriter for upstream streams |
| `src/upstream.ts` | Calls to upstreams and fallback between them |
| `src/server.ts` | The HTTP gateway: routes, auth token, errors |
| `src/cli.ts` | The `voight-gateway` command |
| `test/` | One test file per module, run with the Node test runner |
| `docs/guides/` | Tested setup guides, one per agent |

The translation modules are pure: no I/O, so they can be tested and imported on their own.

## Rules for code changes

- **No runtime dependencies.** The package ships with none, and it stays that way.
- **Tests with every change.** A fix comes with a test that fails without it.
- **Upstreams only receive plain OpenAI requests.** Anything a caller sends that the upstream would not understand is translated or taken out.
- **Keys stay out of logs and arguments.** Keys come from environment variables; logs hold method, path, upstream, status and time, never prompts, answers or keys.

## Adding a guide for an agent

A guide is only added after the agent was run end to end through the gateway.

1. Start the gateway in front of a model that handles tool calls well.
2. Point the agent at it and give it a real task: fix code until its tests pass, and create and run a new file. Check the result yourself (run the tests), not only what the agent reports.
3. Write `docs/guides/<agent>.md` with the structure the other guides use: a **Tested** line with the agent's version and the model, "Start the gateway", the agent's configuration, how to run it, and notes or troubleshooting for what you found.
4. Add the agent to the table in [docs/guides/README.md](docs/guides/README.md) and to "Works with" in the main README.

If the agent does not work, open an issue with what you saw instead: that is useful too.

## Pull requests

- One change per pull request, with a description of what changed and how you tested it.
- Commit messages describe the change in plain words.
- By contributing, you agree that your contribution is licensed under the [Apache 2.0 license](LICENSE).

## Security issues

Do not open a public issue for a vulnerability. See [SECURITY.md](SECURITY.md).
