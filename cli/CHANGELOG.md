# Changelog

The voight launcher. Releases are tagged `voight-v<version>`.

## 0.1.0

### Added

- `voight run`: pick a tool (Claude Code, Codex, OpenCode) and a model, then open the tool connected to Voight for that session only.
- `voight login` / `voight logout`: browser sign-in with your Voight account, one key per computer, never shown.
- `voight update`, and a once-a-day notice when a newer version exists.
- `curl -fsSL https://voight.xyz/install | sh`: macOS and Linux binaries, checked against SHA256SUMS, with build provenance.
