"""The checks. Each one sends real requests and returns a CheckResult."""

from __future__ import annotations

import json
import time
from dataclasses import asdict, dataclass, field
from typing import Any, Callable, Dict, List, Optional

from .client import Client, RequestFailed

PASS, WARN, FAIL, SKIP = "pass", "warn", "fail", "skip"

WEATHER_TOOL = {
    "type": "function",
    "function": {
        "name": "get_weather",
        "description": "Current weather for a city.",
        "parameters": {
            "type": "object",
            "properties": {
                "city": {"type": "string", "description": "City name, for example Paris"},
                "unit": {"type": "string", "enum": ["celsius", "fahrenheit"]},
            },
            "required": ["city"],
        },
    },
}
SYSTEM = "You are a helpful assistant. When a tool can answer, call it instead of guessing."
ASK_WEATHER = "What is the weather in Paris right now? Use celsius."
TOOL_RESULT = {"city": "Paris", "temperature": 21, "unit": "celsius", "conditions": "sunny"}


@dataclass
class CheckResult:
    name: str
    status: str
    detail: str
    seconds: Optional[float] = None
    data: Dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)


def validate_weather_call(call: Dict[str, Any]) -> Optional[str]:
    """None when the call is a valid get_weather call; otherwise why it is not."""
    fn = call.get("function") or {}
    if fn.get("name") != "get_weather":
        return f"called {fn.get('name')!r} instead of get_weather"
    raw = fn.get("arguments")
    if isinstance(raw, dict):
        args = raw
    else:
        try:
            args = json.loads(raw or "")
        except (TypeError, json.JSONDecodeError):
            return "arguments are not valid JSON"
    if not isinstance(args, dict):
        return "arguments are not a JSON object"
    city = args.get("city")
    if not isinstance(city, str) or not city.strip():
        return "missing the required string field city"
    if "unit" in args and args["unit"] not in ("celsius", "fahrenheit"):
        return f"unit {args['unit']!r} is not one of the allowed values"
    unknown = set(args) - {"city", "unit"}
    if unknown:
        return f"unknown fields {sorted(unknown)}"
    return None


def _message(answer: Dict[str, Any]) -> Dict[str, Any]:
    choices = answer.get("choices") or []
    return (choices[0].get("message") or {}) if choices else {}


def _wrote_call_as_text(text: Optional[str]) -> bool:
    return bool(text) and "get_weather" in text and ("{" in text or "(" in text)


def cached_tokens(usage: Optional[Dict[str, Any]]) -> int:
    """Prompt tokens served from the provider's cache (OpenAI shape, or DeepSeek's own field)."""
    if not isinstance(usage, dict):
        return 0
    details = usage.get("prompt_tokens_details")
    if isinstance(details, dict) and isinstance(details.get("cached_tokens"), int):
        return details["cached_tokens"]
    if isinstance(usage.get("prompt_cache_hit_tokens"), int):
        return usage["prompt_cache_hit_tokens"]
    return 0


def _timed(fn: Callable[[], CheckResult]) -> CheckResult:
    started = time.monotonic()
    try:
        res = fn()
    except RequestFailed as e:
        res = CheckResult("", FAIL, str(e))
    if res.seconds is None:
        res.seconds = round(time.monotonic() - started, 2)
    return res


def check_chat(c: Client, model: str) -> CheckResult:
    def run() -> CheckResult:
        a = c.chat({"model": model, "messages": [{"role": "user", "content": "Reply with exactly: OK"}], "max_tokens": 512})
        text = (_message(a).get("content") or "").strip()
        usage = a.get("usage") or {}
        if not text:
            return CheckResult("chat", FAIL, "empty answer", round(a["_elapsed_s"], 2))
        extra = "" if usage.get("prompt_tokens") else " (no token counts in usage)"
        return CheckResult("chat", PASS if usage.get("prompt_tokens") else WARN, f"answered in {a['_elapsed_s']:.1f} s{extra}", round(a["_elapsed_s"], 2), {"usage": usage})

    r = _timed(run)
    r.name = "chat"
    return r


def check_streaming(c: Client, model: str) -> CheckResult:
    def run() -> CheckResult:
        s = c.stream({"model": model, "messages": [{"role": "user", "content": "Count from 1 to 5, separated by spaces."}], "max_tokens": 512})
        if not s.text.strip():
            return CheckResult("streaming", FAIL, "the stream carried no text", round(s.total_s, 2))
        problems = []
        if not s.saw_done:
            problems.append("no [DONE] at the end")
        if not s.usage:
            problems.append("no usage in the stream (agents use it to track context)")
        ttft = f"first token after {s.ttft_s:.1f} s" if s.ttft_s is not None else "no timing"
        status = WARN if problems else PASS
        return CheckResult("streaming", status, ttft + ("; " + "; ".join(problems) if problems else ""), round(s.total_s, 2), {"chunks": s.chunks, "ttft_s": s.ttft_s})

    r = _timed(run)
    r.name = "streaming"
    return r


def check_tool_calls(c: Client, model: str, runs: int) -> CheckResult:
    """The same tool request `runs` times: how often does the model return a valid call?"""
    ok = 0
    reasons: Dict[str, int] = {}
    started = time.monotonic()
    for _ in range(runs):
        try:
            a = c.chat({"model": model, "messages": [{"role": "system", "content": SYSTEM}, {"role": "user", "content": ASK_WEATHER}], "tools": [WEATHER_TOOL], "tool_choice": "auto", "max_tokens": 1024})
        except RequestFailed as e:
            reasons[str(e)] = reasons.get(str(e), 0) + 1
            continue
        msg = _message(a)
        calls = msg.get("tool_calls") or []
        if not calls:
            why = "wrote the call as text instead of a tool call" if _wrote_call_as_text(msg.get("content")) else "answered without calling the tool"
            reasons[why] = reasons.get(why, 0) + 1
            continue
        why = validate_weather_call(calls[0])
        if why:
            reasons[why] = reasons.get(why, 0) + 1
        else:
            ok += 1
    rate = ok / runs if runs else 0
    status = PASS if rate >= 0.9 else WARN if rate >= 0.6 else FAIL
    detail = f"{ok}/{runs} valid tool calls"
    if reasons:
        top = sorted(reasons.items(), key=lambda kv: -kv[1])[0]
        detail += f"; most common problem: {top[0]} ({top[1]}x)"
    return CheckResult("tool_calls", status, detail, round(time.monotonic() - started, 2), {"valid": ok, "runs": runs, "problems": reasons})


def check_tool_result(c: Client, model: str) -> CheckResult:
    def run() -> CheckResult:
        messages = [
            {"role": "system", "content": SYSTEM},
            {"role": "user", "content": ASK_WEATHER},
            {"role": "assistant", "content": None, "tool_calls": [{"id": "call_1", "type": "function", "function": {"name": "get_weather", "arguments": json.dumps({"city": "Paris", "unit": "celsius"})}}]},
            {"role": "tool", "tool_call_id": "call_1", "content": json.dumps(TOOL_RESULT)},
        ]
        a = c.chat({"model": model, "messages": messages, "tools": [WEATHER_TOOL], "max_tokens": 1024})
        msg = _message(a)
        text = msg.get("content") or ""
        if "21" in text:
            return CheckResult("tool_result", PASS, "used the tool result in its answer", round(a["_elapsed_s"], 2))
        if msg.get("tool_calls"):
            return CheckResult("tool_result", WARN, "called the tool again instead of answering", round(a["_elapsed_s"], 2))
        return CheckResult("tool_result", FAIL, "the answer ignores the tool result", round(a["_elapsed_s"], 2))

    r = _timed(run)
    r.name = "tool_result"
    return r


def check_streaming_tools(c: Client, model: str) -> CheckResult:
    def run() -> CheckResult:
        s = c.stream({"model": model, "messages": [{"role": "system", "content": SYSTEM}, {"role": "user", "content": ASK_WEATHER}], "tools": [WEATHER_TOOL], "tool_choice": "auto", "max_tokens": 1024})
        if not s.tool_calls:
            return CheckResult("streaming_tools", FAIL, "no tool call in the stream" + (" (wrote it as text)" if _wrote_call_as_text(s.text) else ""), round(s.total_s, 2))
        why = validate_weather_call(s.tool_calls[0])
        if why:
            return CheckResult("streaming_tools", FAIL, f"streamed tool call is broken: {why}", round(s.total_s, 2))
        return CheckResult("streaming_tools", PASS, "valid tool call assembled from the stream", round(s.total_s, 2))

    r = _timed(run)
    r.name = "streaming_tools"
    return r


def check_parallel_tools(c: Client, model: str) -> CheckResult:
    def run() -> CheckResult:
        a = c.chat({"model": model, "messages": [{"role": "system", "content": SYSTEM}, {"role": "user", "content": "What is the weather in Paris and in Tokyo right now?"}], "tools": [WEATHER_TOOL], "tool_choice": "auto", "max_tokens": 1024})
        calls = _message(a).get("tool_calls") or []
        valid = [c_ for c_ in calls if validate_weather_call(c_) is None]
        if len(valid) >= 2:
            return CheckResult("parallel_tools", PASS, f"{len(valid)} tool calls in one turn", round(a["_elapsed_s"], 2))
        if len(valid) == 1:
            return CheckResult("parallel_tools", WARN, "one call per turn (agents still work, just slower)", round(a["_elapsed_s"], 2))
        return CheckResult("parallel_tools", FAIL, "no valid tool call", round(a["_elapsed_s"], 2))

    r = _timed(run)
    r.name = "parallel_tools"
    return r


def check_json_output(c: Client, model: str) -> CheckResult:
    def run() -> CheckResult:
        try:
            a = c.chat({"model": model, "messages": [{"role": "user", "content": 'Return a JSON object with the keys "city" and "country" for Paris. JSON only.'}], "response_format": {"type": "json_object"}, "max_tokens": 512})
        except RequestFailed as e:
            if e.status in (400, 422):
                return CheckResult("json_output", WARN, "response_format json_object is not supported")
            raise
        text = (_message(a).get("content") or "").strip()
        try:
            obj = json.loads(text)
        except json.JSONDecodeError:
            return CheckResult("json_output", FAIL, "the answer is not valid JSON", round(a["_elapsed_s"], 2))
        if not isinstance(obj, dict) or "city" not in obj:
            return CheckResult("json_output", WARN, "valid JSON, but not the object asked for", round(a["_elapsed_s"], 2))
        return CheckResult("json_output", PASS, "valid JSON object", round(a["_elapsed_s"], 2))

    r = _timed(run)
    r.name = "json_output"
    return r


def haystack(tokens: int, needle: str) -> str:
    """About `tokens` tokens of filler (4 characters per token) with the needle in the middle."""
    line = "The archive lists ordinary records that do not matter for the question. "
    n = max(1, (tokens * 4) // len(line))
    lines = [line] * n
    lines.insert(n // 2, needle + " ")
    return "".join(lines)


def check_long_context(c: Client, model: str, tokens: int) -> CheckResult:
    def run() -> CheckResult:
        needle = "The secret access code is 4719-VK."
        a = c.chat({"model": model, "messages": [{"role": "user", "content": haystack(tokens, needle) + "\n\nWhat is the secret access code? Reply with the code only."}], "max_tokens": 256})
        text = _message(a).get("content") or ""
        sent = (a.get("usage") or {}).get("prompt_tokens")
        size = f"{sent:,} prompt tokens" if isinstance(sent, int) else f"about {tokens:,} tokens"
        if "4719" in text:
            return CheckResult("long_context", PASS, f"found the code in {size}", round(a["_elapsed_s"], 2))
        return CheckResult("long_context", FAIL, f"did not find the code in {size}", round(a["_elapsed_s"], 2))

    r = _timed(run)
    r.name = "long_context"
    return r


def check_prompt_cache(c: Client, model: str) -> CheckResult:
    def run() -> CheckResult:
        prefix = "You are a careful assistant. " + haystack(2500, "Reference id 22.")
        body = {"model": model, "messages": [{"role": "system", "content": prefix}, {"role": "user", "content": "Reply with OK."}], "max_tokens": 64}
        c.chat(body)
        time.sleep(1)
        a = c.chat(body)
        cached = cached_tokens(a.get("usage"))
        if cached > 0:
            total = (a.get("usage") or {}).get("prompt_tokens") or 0
            return CheckResult("prompt_cache", PASS, f"{cached:,} of {total:,} prompt tokens came from the cache on the repeat", round(a["_elapsed_s"], 2), {"cached": cached})
        return CheckResult("prompt_cache", WARN, "no cached tokens reported on an identical repeat", round(a["_elapsed_s"], 2))

    r = _timed(run)
    r.name = "prompt_cache"
    return r


@dataclass
class Report:
    base_url: str
    model: str
    results: List[CheckResult]

    @property
    def agent_ready(self) -> bool:
        by = {r.name: r.status for r in self.results}
        return by.get("tool_calls") == PASS and by.get("tool_result") == PASS and by.get("streaming_tools") == PASS and by.get("streaming") in (PASS, WARN)

    def to_dict(self) -> Dict[str, Any]:
        return {"base_url": self.base_url, "model": self.model, "agent_ready": self.agent_ready, "results": [r.to_dict() for r in self.results]}


def run_all(c: Client, model: str, runs: int = 5, context: int = 0, cache: bool = False, on_result: Optional[Callable[[CheckResult], None]] = None) -> Report:
    steps: List[Callable[[], CheckResult]] = [
        lambda: check_chat(c, model),
        lambda: check_streaming(c, model),
        lambda: check_tool_calls(c, model, runs),
        lambda: check_tool_result(c, model),
        lambda: check_streaming_tools(c, model),
        lambda: check_parallel_tools(c, model),
        lambda: check_json_output(c, model),
    ]
    if context > 0:
        steps.append(lambda: check_long_context(c, model, context))
    if cache:
        steps.append(lambda: check_prompt_cache(c, model))
    results: List[CheckResult] = []
    for step in steps:
        r = step()
        results.append(r)
        if on_result:
            on_result(r)
    return Report(c.base_url, model, results)
