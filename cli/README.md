# voight

Open the coding agent you already use, connected to Voight, with one command.

```bash
curl -fsSL https://voight.xyz/install | sh
```

```bash
voight run
```

1. **The first time**, your browser opens and you approve this computer in your Voight account. Voight creates a key for this computer only: you never see it, copy it or paste it, and you can revoke it in [dashboard.voight.xyz/router/keys](https://dashboard.voight.xyz/router/keys).
2. **Pick your tool.** Installed ones are marked; for the others, voight shows the tool's own install command.
3. **Pick a model**, with its price per million tokens and its context window.
4. **The tool opens**, connected to Voight for that session.

## Tools

| Tool | How Voight is set for the session |
|---|---|
| Claude Code | Environment variables (`ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN`, the model variables) |
| Codex | `-c` overrides for a `voight` provider, with the key in `VOIGHT_API_KEY` |
| OpenCode | Inline config in `OPENCODE_CONFIG_CONTENT`, with the key in `VOIGHT_API_KEY` |

Open one directly with `voight run codex` (or `claude`, `opencode`). Anything after the tool name goes to the tool:

```bash
voight run codex exec "fix the failing test"
```

## Commands

```
voight run              choose a tool and a model, then open it
voight run <tool>       open a tool directly
voight login            sign in with your Voight account
voight logout           remove this computer's key
voight update           install the latest version
voight --version
```

Options for `run`: `--model <id>` skips the model menu, `--url <gateway>` uses another Voight Gateway.

## What it does not do

- **It never edits a tool's own settings** (`~/.claude`, `~/.codex`, `opencode.json`). Close the tool and it is exactly as before.
- **It never shows the key**, never puts it in a URL or your shell history, and passes it only to the tool it opens.
- **It never sends an Anthropic key you already have** to Voight: Claude Code gets an empty `ANTHROPIC_API_KEY` for the session.
- **No telemetry.** The only requests are to the gateway (models and your key's status) and, once a day, to GitHub to see if a newer voight exists.

The key lives in `~/.config/voight/credentials.json`, readable only by your user.

## Servers and CI

Without a browser, set `VOIGHT_API_KEY` to a key from [dashboard.voight.xyz/router/keys](https://dashboard.voight.xyz/router/keys):

```bash
VOIGHT_API_KEY=vk_... voight run codex --model qwen/qwen3.8-27b exec "run the tests"
```

## Your own gateway

voight works with any [Voight Gateway](https://github.com/Voightxyz/gateway), including one you run yourself:

```bash
voight run --url http://127.0.0.1:4000
```

Or set `VOIGHT_GATEWAY_URL`.

## Install options

| Variable | Default |
|---|---|
| `VOIGHT_VERSION` | the latest release |
| `VOIGHT_INSTALL_DIR` | `~/.local/bin` |

The installer supports macOS and Linux (x64 and arm64), needs no sudo, and checks every download against the release's `SHA256SUMS`. Each archive also has build provenance: `gh attestation verify voight-macos-arm64.tar.gz --repo Voightxyz/gateway`.

To uninstall: `rm ~/.local/bin/voight` and `rm -r ~/.config/voight`.

## License

Apache 2.0
