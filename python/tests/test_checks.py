"""voight-check against a fake OpenAI-compatible server: a good model and a bad one."""

import io
import json
import os
import sys
import threading
import unittest
from contextlib import redirect_stdout
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))

from voight_check.checks import FAIL, PASS, WARN, cached_tokens, haystack, run_all, validate_weather_call  # noqa: E402
from voight_check.cli import main  # noqa: E402
from voight_check.client import Client  # noqa: E402


def make_handler(mode: str, seen: list):
    class H(BaseHTTPRequestHandler):
        def log_message(self, *a):  # quiet
            pass

        def _json(self, status, obj):
            body = json.dumps(obj).encode()
            self.send_response(status)
            self.send_header("content-type", "application/json")
            self.send_header("content-length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_POST(self):
            req = json.loads(self.rfile.read(int(self.headers["content-length"])))
            seen.append({"auth": self.headers.get("authorization"), "body": req})
            msgs = req["messages"]
            last = msgs[-1]
            tools = req.get("tools")
            usage = {"prompt_tokens": 50, "completion_tokens": 5, "prompt_tokens_details": {"cached_tokens": 40 if mode == "good" else 0}}
            if req.get("response_format") and mode == "bad":
                return self._json(400, {"error": {"message": "response_format not supported"}})
            if last["role"] == "tool":
                text = "It is 21 C and sunny in Paris." if mode == "good" else "I cannot tell."
                msg = {"role": "assistant", "content": text}
            elif tools:
                two = "Tokyo" in last.get("content", "")
                if mode == "good":
                    calls = [{"id": "c1", "type": "function", "function": {"name": "get_weather", "arguments": '{"city": "Paris", "unit": "celsius"}'}}]
                    if two:
                        calls.append({"id": "c2", "type": "function", "function": {"name": "get_weather", "arguments": '{"city": "Tokyo"}'}})
                    msg = {"role": "assistant", "content": None, "tool_calls": calls}
                else:
                    msg = {"role": "assistant", "content": 'get_weather({"city": "Paris"})'}
            elif req.get("response_format"):
                msg = {"role": "assistant", "content": '{"city": "Paris", "country": "France"}'}
            else:
                content = last.get("content", "")
                if "secret access code" in content:
                    msg = {"role": "assistant", "content": "4719-VK" if mode == "good" else "unknown"}
                else:
                    msg = {"role": "assistant", "content": "OK 1 2 3 4 5"}
            if not req.get("stream"):
                return self._json(200, {"id": "x", "object": "chat.completion", "choices": [{"index": 0, "message": msg, "finish_reason": "stop"}], "usage": usage})
            self.send_response(200)
            self.send_header("content-type", "text/event-stream")
            self.end_headers()

            def ev(obj):
                self.wfile.write(f"data: {json.dumps(obj)}\n\n".encode())

            if msg.get("tool_calls"):
                tc = msg["tool_calls"][0]
                args = tc["function"]["arguments"]
                ev({"choices": [{"index": 0, "delta": {"tool_calls": [{"index": 0, "id": tc["id"], "function": {"name": "get_weather", "arguments": args[:10]}}]}}]})
                ev({"choices": [{"index": 0, "delta": {"tool_calls": [{"index": 0, "function": {"arguments": args[10:]}}]}, "finish_reason": "tool_calls"}]})
            else:
                for piece in (msg["content"] or "").split(" "):
                    ev({"choices": [{"index": 0, "delta": {"content": piece + " "}}]})
                ev({"choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}]})
            if mode == "good":
                ev({"choices": [], "usage": usage})
                self.wfile.write(b"data: [DONE]\n\n")

    return H


class FakeServer:
    def __init__(self, mode):
        self.seen = []
        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(mode, self.seen))
        self.url = f"http://127.0.0.1:{self.httpd.server_address[1]}/v1"
        self.t = threading.Thread(target=self.httpd.serve_forever, daemon=True)

    def __enter__(self):
        self.t.start()
        return self

    def __exit__(self, *a):
        self.httpd.shutdown()
        self.httpd.server_close()


class Unit(unittest.TestCase):
    def test_validate_weather_call(self):
        ok = {"function": {"name": "get_weather", "arguments": '{"city": "Paris"}'}}
        self.assertIsNone(validate_weather_call(ok))
        self.assertIn("JSON", validate_weather_call({"function": {"name": "get_weather", "arguments": '{"city": "Paris"'}}))
        self.assertIn("city", validate_weather_call({"function": {"name": "get_weather", "arguments": "{}"}}))
        self.assertIn("unit", validate_weather_call({"function": {"name": "get_weather", "arguments": '{"city": "P", "unit": "kelvin"}'}}))
        self.assertIn("unknown", validate_weather_call({"function": {"name": "get_weather", "arguments": '{"city": "P", "x": 1}'}}))
        self.assertIn("instead", validate_weather_call({"function": {"name": "other", "arguments": "{}"}}))

    def test_cached_tokens_shapes(self):
        self.assertEqual(cached_tokens({"prompt_tokens_details": {"cached_tokens": 12}}), 12)
        self.assertEqual(cached_tokens({"prompt_cache_hit_tokens": 7}), 7)
        self.assertEqual(cached_tokens({"prompt_tokens": 3}), 0)
        self.assertEqual(cached_tokens(None), 0)

    def test_haystack_size_and_needle(self):
        text = haystack(1000, "NEEDLE")
        self.assertIn("NEEDLE", text)
        self.assertTrue(3500 <= len(text) <= 4600)


class EndToEnd(unittest.TestCase):
    def test_good_model_is_ready(self):
        with FakeServer("good") as s:
            report = run_all(Client(s.url, "sk-test"), "m", runs=3, context=500, cache=True)
            by = {r.name: r.status for r in report.results}
            self.assertEqual(by, {"chat": PASS, "streaming": PASS, "tool_calls": PASS, "tool_result": PASS, "streaming_tools": PASS, "parallel_tools": PASS, "json_output": PASS, "long_context": PASS, "prompt_cache": PASS})
            self.assertTrue(report.agent_ready)
            self.assertTrue(all(x["auth"] == "Bearer sk-test" for x in s.seen))
            streamed = [x["body"] for x in s.seen if x["body"].get("stream")]
            self.assertTrue(all(b.get("stream_options") == {"include_usage": True} for b in streamed))

    def test_bad_model_is_not_ready_and_says_why(self):
        with FakeServer("bad") as s:
            report = run_all(Client(s.url), "m", runs=2)
            by = {r.name: r for r in report.results}
            self.assertFalse(report.agent_ready)
            self.assertEqual(by["tool_calls"].status, FAIL)
            self.assertIn("wrote the call as text", by["tool_calls"].detail)
            self.assertEqual(by["streaming"].status, WARN)  # no [DONE], no usage
            self.assertEqual(by["json_output"].status, WARN)  # 400 = not supported
            self.assertEqual(by["tool_result"].status, FAIL)
            self.assertTrue(all(x["auth"] is None for x in s.seen), "no key when none is set")

    def test_cli_exit_codes_and_json(self):
        with FakeServer("good") as s:
            buf = io.StringIO()
            with redirect_stdout(buf):
                code = main(["--base-url", s.url, "--model", "m", "--runs", "1", "--api-key-env", "VOIGHT_CHECK_TEST_UNSET", "--json", "-"])
            self.assertEqual(code, 0)
            data = json.loads(buf.getvalue())
            self.assertTrue(data["agent_ready"])
            self.assertNotIn("sk-", buf.getvalue())
        with FakeServer("bad") as s:
            with redirect_stdout(io.StringIO()):
                self.assertEqual(main(["--base-url", s.url, "--model", "m", "--runs", "1"]), 1)
        with redirect_stdout(io.StringIO()), redirect_stdout(io.StringIO()):
            import contextlib

            with contextlib.redirect_stderr(io.StringIO()):
                self.assertEqual(main(["--base-url", "http://127.0.0.1:9/v1", "--model", "m", "--runs", "1", "--timeout", "2"]), 2)


if __name__ == "__main__":
    unittest.main()
