"""voight-check command line."""

from __future__ import annotations

import argparse
import json
import os
import sys
from typing import List, Optional

from . import __version__
from .checks import FAIL, PASS, SKIP, WARN, CheckResult, run_all
from .client import Client, RequestFailed

ICON = {PASS: "PASS", WARN: "WARN", FAIL: "FAIL", SKIP: "SKIP"}


def _parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        prog="voight-check",
        description="Check whether a model behind an OpenAI-compatible endpoint is ready for coding agents.",
        epilog="The key is read from an environment variable, never from the command line. Every check sends real requests, so it uses tokens on your account.",
    )
    p.add_argument("--base-url", required=True, help="OpenAI-compatible base URL, for example https://api.example.com/v1 or http://127.0.0.1:4000/v1")
    p.add_argument("--model", required=True, help="model id to test")
    p.add_argument("--api-key-env", default="OPENAI_API_KEY", help="environment variable holding the API key (default OPENAI_API_KEY; unset = no key)")
    p.add_argument("--runs", type=int, default=5, help="how many times to repeat the tool-call request (default 5)")
    p.add_argument("--context", type=int, default=0, metavar="TOKENS", help="also test recall in a prompt of about this many tokens (off by default; costs tokens)")
    p.add_argument("--cache", action="store_true", help="also check whether the provider reports cached prompt tokens on a repeat")
    p.add_argument("--json", metavar="PATH", help="write the full report as JSON to PATH ('-' for standard output)")
    p.add_argument("--timeout", type=float, default=120.0, help="seconds per request (default 120)")
    p.add_argument("--version", action="version", version=f"voight-check {__version__}")
    return p


def main(argv: Optional[List[str]] = None) -> int:
    args = _parser().parse_args(argv)
    if args.runs < 1 or args.runs > 100:
        print("--runs must be between 1 and 100", file=sys.stderr)
        return 2
    key = os.environ.get(args.api_key_env) or None
    client = Client(args.base_url, key, timeout=args.timeout)
    quiet = args.json == "-"

    def show(r: CheckResult) -> None:
        if not quiet:
            secs = f"{r.seconds:>6.1f} s" if r.seconds is not None else ""
            print(f"  {ICON[r.status]}  {r.name:<16} {secs}  {r.detail}", flush=True)

    if not quiet:
        print(f"voight-check {__version__}: {args.model} at {client.base_url}\n")
    try:
        report = run_all(client, args.model, runs=args.runs, context=args.context, cache=args.cache, on_result=show)
    except RequestFailed as e:  # pragma: no cover - checks catch their own failures
        print(f"error: {e}", file=sys.stderr)
        return 2
    if all(r.status == FAIL and "could not reach" in r.detail for r in report.results):
        print(f"\nerror: could not reach {client.base_url}", file=sys.stderr)
        return 2

    if not quiet:
        verdict = "READY for coding agents" if report.agent_ready else "NOT READY for coding agents"
        print(f"\n{verdict}: needs valid tool calls (90%+), tool results used, and tool calls in streams.")
    if args.json:
        out = json.dumps(report.to_dict(), indent=2)
        if args.json == "-":
            print(out)
        else:
            with open(args.json, "w", encoding="utf-8") as f:
                f.write(out + "\n")
    return 0 if report.agent_ready else 1


if __name__ == "__main__":  # pragma: no cover
    sys.exit(main())
