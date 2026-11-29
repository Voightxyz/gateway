"""voight-check: is this model ready for coding agents?

Runs a short set of real requests against any OpenAI-compatible endpoint and
reports what agents such as Claude Code, Codex or OpenCode depend on: tool
calls with valid arguments, tool results, streaming, JSON output, long context
and prompt caching. Standard library only.
"""

__version__ = "0.1.0"
