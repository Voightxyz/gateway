"""A minimal OpenAI-compatible client on the standard library (no SDK, no dependencies)."""

from __future__ import annotations

import json
import time
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from typing import Any, Dict, Iterator, List, Optional


class RequestFailed(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(f"HTTP {status}: {message}" if status else message)
        self.status = status
        self.message = message


@dataclass
class StreamResult:
    text: str = ""
    tool_calls: List[Dict[str, Any]] = field(default_factory=list)
    usage: Optional[Dict[str, Any]] = None
    finish_reason: Optional[str] = None
    chunks: int = 0
    saw_done: bool = False
    ttft_s: Optional[float] = None
    total_s: float = 0.0


class Client:
    def __init__(self, base_url: str, api_key: Optional[str] = None, timeout: float = 120.0):
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key
        self.timeout = timeout

    def _request(self, body: Dict[str, Any]) -> urllib.request.Request:
        headers = {"content-type": "application/json", "accept": "application/json"}
        if self.api_key:
            headers["authorization"] = f"Bearer {self.api_key}"
        return urllib.request.Request(f"{self.base_url}/chat/completions", data=json.dumps(body).encode(), headers=headers, method="POST")

    @staticmethod
    def _error(e: urllib.error.HTTPError) -> RequestFailed:
        try:
            raw = e.read().decode("utf-8", "replace")
        finally:
            e.close()
        try:
            j = json.loads(raw)
            err = j.get("error")
            msg = err.get("message") if isinstance(err, dict) else (err or j.get("message"))
        except Exception:
            msg = None
        return RequestFailed(e.code, str(msg or raw or e.reason)[:300])

    def chat(self, body: Dict[str, Any]) -> Dict[str, Any]:
        """Non-streaming chat completion; returns the JSON answer and adds `_elapsed_s`."""
        started = time.monotonic()
        try:
            with urllib.request.urlopen(self._request({**body, "stream": False}), timeout=self.timeout) as r:
                answer = json.loads(r.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            raise self._error(e) from None
        except (urllib.error.URLError, TimeoutError, OSError) as e:
            raise RequestFailed(0, f"could not reach {self.base_url}: {e}") from None
        if not isinstance(answer, dict):
            raise RequestFailed(0, "the answer is not a JSON object")
        answer["_elapsed_s"] = time.monotonic() - started
        return answer

    def stream(self, body: Dict[str, Any]) -> StreamResult:
        """Streaming chat completion; collects text, tool calls, usage and timings."""
        started = time.monotonic()
        res = StreamResult()
        req = self._request({**body, "stream": True, "stream_options": {"include_usage": True}})
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as r:
                for data in _sse_data(r):
                    if data == "[DONE]":
                        res.saw_done = True
                        break
                    try:
                        chunk = json.loads(data)
                    except json.JSONDecodeError:
                        continue
                    res.chunks += 1
                    if isinstance(chunk.get("usage"), dict):
                        res.usage = chunk["usage"]
                    for choice in chunk.get("choices") or []:
                        delta = choice.get("delta") or {}
                        if delta.get("content"):
                            if res.ttft_s is None:
                                res.ttft_s = time.monotonic() - started
                            res.text += delta["content"]
                        for tc in delta.get("tool_calls") or []:
                            if res.ttft_s is None:
                                res.ttft_s = time.monotonic() - started
                            _merge_tool_call(res.tool_calls, tc)
                        if choice.get("finish_reason"):
                            res.finish_reason = choice["finish_reason"]
        except urllib.error.HTTPError as e:
            raise self._error(e) from None
        except (urllib.error.URLError, TimeoutError, OSError) as e:
            raise RequestFailed(0, f"could not reach {self.base_url}: {e}") from None
        res.total_s = time.monotonic() - started
        return res


def _sse_data(resp: Any) -> Iterator[str]:
    """`data:` payloads of a server-sent event stream, one per event."""
    buf: List[str] = []
    for raw in resp:
        line = raw.decode("utf-8", "replace").rstrip("\r\n")
        if line == "":
            if buf:
                yield "\n".join(buf)
                buf = []
            continue
        if line.startswith("data:"):
            buf.append(line[5:].lstrip())
    if buf:
        yield "\n".join(buf)


def _merge_tool_call(calls: List[Dict[str, Any]], delta: Dict[str, Any]) -> None:
    """Streams send tool calls in pieces keyed by index; join them."""
    idx = delta.get("index", len(calls))
    while len(calls) <= idx:
        calls.append({"id": None, "type": "function", "function": {"name": "", "arguments": ""}})
    call = calls[idx]
    if delta.get("id"):
        call["id"] = delta["id"]
    fn = delta.get("function") or {}
    if fn.get("name"):
        call["function"]["name"] += fn["name"]
    if fn.get("arguments"):
        call["function"]["arguments"] += fn["arguments"]
