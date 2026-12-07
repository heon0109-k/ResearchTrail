"""Serve the browser app and proxy structured AI requests to OpenAI.

The browser keeps its existing structured-response envelope so evidence and
memo-source validation remain shared with existing callers.
"""
import argparse
from datetime import datetime, timedelta, timezone
import getpass
import hashlib
import json
import os
from pathlib import Path
import re
import socket
import subprocess
import threading
import time
from uuid import uuid4
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

WEB_ROOT = Path(__file__).resolve().parents[1] / "web"
ROOT = WEB_ROOT.parent
MAX_BODY_BYTES = 200_000
MODEL = "gpt-6-luna"
# Operating trace: one JSON line per AI request (docs/ARCHITECTURE.md 8절).
TRACE_PATH = ROOT / "logs/trace.jsonl"
# Whole prompt and output, so a failure can be traced to retrieval or to the model.
# The request body itself is capped at MAX_BODY_BYTES, so a line stays bounded.
TRACE_TEXT_LIMIT = MAX_BODY_BYTES
KST = timezone(timedelta(hours=9))
# The browser builds each prompt; the file that defines it is the prompt version.
FEATURES = (
    ("ai_summary", {"done", "open", "next"}, "web/js/ai-summary.js"),
    ("ask", {"answer", "evidence"}, "web/js/chat.js"),
    ("query_expansion", {"terms"}, "web/js/chat-query-expansion.js"),
)


def feature_of(body):
    """Name the product feature from the requested output schema."""
    try:
        keys = set(body["generationConfig"]["responseSchema"]["properties"])
    except (KeyError, TypeError):
        return "unknown", None
    for name, required, source in FEATURES:
        if required <= keys:
            return name, source
    return "unknown", None


def file_version(relative):
    try:
        return hashlib.sha256((ROOT / relative).read_bytes()).hexdigest()[:8]
    except (OSError, TypeError):
        return None


def current_commit():
    try:
        run = lambda *a: subprocess.run(["git", *a], cwd=ROOT, capture_output=True, text=True, timeout=5)
        commit = run("rev-parse", "--short", "HEAD").stdout.strip() or "unknown"
        # The trace file and eval results change during normal use; only code counts as dirty.
        dirty = bool(run("status", "--porcelain", "--untracked-files=no", "--", ".",
                         ":(exclude)logs", ":(exclude)evals/results").stdout.strip())
        return commit + ("-dirty" if dirty else "")
    except (OSError, subprocess.SubprocessError):
        return "unknown"


# 지침: trace에 연락처를 남기지 않는다. 논문 본문에 인쇄된 저자 이메일도 기록 전에 가린다.
EMAIL = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}")


def clip(text, limit=TRACE_TEXT_LIMIT):
    text = EMAIL.sub("[이메일 가림]", str(text))
    return text if len(text) <= limit else text[:limit] + f"…(+{len(text) - limit}자)"


class TraceWriter:
    """Append-only JSONL. Never receives credentials, headers or client addresses."""

    def __init__(self, path):
        self.path = Path(path)
        self.lock = threading.Lock()

    def write(self, record):
        line = json.dumps(record, ensure_ascii=False) + "\n"
        with self.lock:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            with self.path.open("a", encoding="utf-8") as stream:
                stream.write(line)


def json_schema(schema):
    """Convert the browser schema to strict JSON Schema for Responses."""
    kind = schema["type"].lower()
    result = {"type": kind}
    if kind == "object":
        result["properties"] = {key: json_schema(value) for key, value in schema["properties"].items()}
        result["required"] = list(result["properties"])
        result["additionalProperties"] = False
    elif kind == "array":
        result["items"] = json_schema(schema["items"])
    elif kind not in ("string", "integer", "number", "boolean"):
        raise ValueError("Unsupported schema")
    return result


def response_request(body, model):
    config = body["generationConfig"]
    parts = body["contents"][0]["parts"]
    prompt = "\n".join(part["text"] for part in parts)
    if not prompt.strip():
        raise ValueError("Empty prompt")
    schema = json_schema(config["responseSchema"])
    limit = config.get("maxOutputTokens", 3000)
    if type(limit) is not int or not 128 <= limit <= 4000:
        raise ValueError("Invalid output limit")
    effort = config.get("reasoningEffort", "none")
    if effort not in ("none", "low", "medium", "high", "xhigh", "max"):
        raise ValueError("Invalid reasoning effort")
    if "maxOutputTokens" not in config and effort in ("high", "xhigh", "max"):
        limit = 8192
    return {
        "model": model,
        "input": prompt,
        "store": False,
        "reasoning": {"effort": effort},
        "max_output_tokens": limit,
        "text": {"format": {
            "type": "json_schema", "name": "researchtrail",
            "strict": True, "schema": schema,
        }},
    }


def response_envelope(data):
    if data.get("status") != "completed":
        raise ValueError("Incomplete response")
    texts = []
    for item in data.get("output", []):
        for part in item.get("content", []):
            if part.get("type") == "refusal":
                return {"candidates": [{"finishReason": "SAFETY"}]}
            if part.get("type") == "output_text":
                texts.append(part["text"])
    if not texts:
        raise ValueError("Empty response")
    text = "".join(texts)
    json.loads(text)
    return {"candidates": [{"content": {"parts": [{"text": text}]}}]}


class OpenAIServer(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, address, api_key, model=MODEL, trace_path=None, commit=None):
        self.api_key = api_key
        self.model = model
        self.slots = threading.BoundedSemaphore(2)
        # Tests and imports do not trace unless a path is given; main() traces to logs/.
        self.trace = TraceWriter(trace_path) if trace_path else None
        self.commit = commit or "unknown"
        super().__init__(address, Handler)


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(WEB_ROOT), **kwargs)

    def log_message(self, *_args):
        # Prompts, credentials and upstream response bodies never enter access logs.
        pass

    def send_json(self, status, value):
        data = json.dumps(value, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        try:
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def error(self, status, message):
        self.send_json(status, {"error": {"message": message}})

    def local_request(self):
        # Bind to loopback and reject foreign origins and DNS-rebinding hosts.
        port = self.server.server_port
        hosts = {f"127.0.0.1:{port}", f"localhost:{port}"}
        origin = self.headers.get("Origin")
        return self.headers.get("Host") in hosts and (
            origin is None or origin in {f"http://{host}" for host in hosts}
        ) and self.headers.get("Sec-Fetch-Site") != "cross-site"

    def do_GET(self):
        if not self.local_request():
            self.error(403, "이 서버의 로컬 화면에서 접속해 주세요.")
            return
        if re.fullmatch(r"/api/openai/models/[^/?]+", self.path):
            self.send_json(200, {"configured": bool(self.server.api_key), "model": self.server.model})
        elif self.path.startswith("/api/"):
            self.error(404, "지원하지 않는 요청이에요.")
        else:
            super().do_GET()

    def do_POST(self):
        if not self.local_request():
            self.error(403, "이 서버의 로컬 화면에서 접속해 주세요.")
            return
        if not re.fullmatch(r"/api/openai/models/[^/?]+:generateContent", self.path):
            self.error(404, "지원하지 않는 요청이에요.")
            return
        started = time.monotonic()
        trace = {"request_id": "q-" + uuid4().hex[:10],
                 "ts": datetime.now(KST).isoformat(timespec="seconds"),
                 "feature": "unknown", "input": None, "steps": [], "output": None,
                 "outcome": None, "commit": self.server.commit, "model": self.server.model,
                 "prompt_version": None, "latency_ms": None, "error": None}
        try:
            status, payload = self.generate(trace)
        except Exception:
            trace["outcome"] = "error"
            trace["error"] = {"status": 500, "code": "server_error"}
            status, payload = 500, {"error": {"message": "서버 오류가 발생했어요."}}
        trace["latency_ms"] = round((time.monotonic() - started) * 1000)
        if self.server.trace:
            try:
                # Written before replying, so a finished request is always in the log.
                self.server.trace.write(trace)
            except OSError:
                pass  # Tracing must never break the user's request.
        self.send_json(status, payload)

    @staticmethod
    def fail(trace, status, message, code):
        trace["outcome"] = "error"
        trace["error"] = {"status": status, "code": code}
        return status, {"error": {"message": message}}

    def generate(self, trace):
        if self.headers.get("Content-Type", "").split(";")[0] != "application/json":
            trace["steps"].append({"step": "validate_request", "ok": False, "reason": "content_type"})
            return self.fail(trace, 415, "JSON 요청이 필요해요.", "unsupported_media_type")
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= MAX_BODY_BYTES:
                raise ValueError("Invalid size")
            self.connection.settimeout(10)
            body = json.loads(self.rfile.read(length))
            feature, source = feature_of(body)
            trace["feature"] = feature
            trace["prompt_version"] = f"{source} {file_version(source)}" if source else None
            request_body = response_request(body, self.server.model)
            prompt = request_body["input"]
            trace["input"] = {"prompt": clip(prompt), "chars": len(prompt),
                              "sha256": hashlib.sha256(prompt.encode()).hexdigest()[:16],
                              "effort": request_body["reasoning"]["effort"]}
            trace["steps"].append({"step": "validate_request", "ok": True})
        except (ValueError, TypeError, KeyError, IndexError, RecursionError, socket.timeout) as exc:
            trace["steps"].append({"step": "validate_request", "ok": False, "reason": type(exc).__name__})
            return self.fail(trace, 400, "요청 형식이나 크기를 확인해 주세요.", "invalid_request")
        if not self.server.api_key:
            return self.fail(trace, 503, "서버를 시작할 때 OpenAI API 키를 입력해 주세요.", "missing_server_key")
        if not self.server.slots.acquire(blocking=False):
            return self.fail(trace, 429, "처리 중인 요청이 많아요. 잠시 뒤 다시 시도해 주세요.", "busy")
        call = {"step": "upstream_call", "ok": False, "status": None, "latency_ms": None}
        trace["steps"].append(call)
        sent = time.monotonic()
        try:
            request = Request(
                "https://api.openai.com/v1/responses",
                data=json.dumps(request_body).encode(),
                headers={"Content-Type": "application/json",
                         "Authorization": f"Bearer {self.server.api_key}"},
                method="POST",
            )
            timeout = 40 if request_body["reasoning"]["effort"] == "none" else 120
            with urlopen(request, timeout=timeout) as reply:
                result = json.load(reply)
            call.update(ok=True, status=200, latency_ms=round((time.monotonic() - sent) * 1000))
            usage = result.get("usage") if isinstance(result, dict) else None
            if isinstance(usage, dict):
                call["tokens"] = {k: usage.get(k) for k in ("input_tokens", "output_tokens")}
            parse = {"step": "parse_response", "ok": False}
            trace["steps"].append(parse)
            envelope = response_envelope(result)
            candidate = envelope["candidates"][0]
            if candidate.get("finishReason") == "SAFETY":
                parse.update(ok=True, result="refusal")
                trace["outcome"] = "refusal"
            else:
                text = candidate["content"]["parts"][0]["text"]
                parse.update(ok=True, result="json")
                trace["output"] = clip(text)
                trace["outcome"] = "answered"
            return 200, envelope
        except HTTPError as exc:
            call.update(status=exc.code, latency_ms=round((time.monotonic() - sent) * 1000))
            status = exc.code if exc.code in (400, 401, 403, 404, 429) else 503
            messages = {
                400: "OpenAI 모델의 Structured Outputs 지원과 요청 설정을 확인해 주세요.",
                401: "서버에 설정한 OpenAI API 키를 확인해 주세요.",
                403: "OpenAI 프로젝트의 모델 접근 권한을 확인해 주세요.",
                404: "OPENAI_MODEL 설정과 모델 접근 권한을 확인해 주세요.",
                429: "OpenAI API 사용 한도 또는 결제 잔액을 확인해 주세요.",
                503: "OpenAI에 일시적으로 연결할 수 없어요.",
            }
            return self.fail(trace, status, messages[status], f"upstream_http_{exc.code}")
        except (TimeoutError, URLError):
            call["latency_ms"] = round((time.monotonic() - sent) * 1000)
            return self.fail(trace, 504, "OpenAI 응답 시간이 초과됐어요.", "upstream_timeout")
        except (ValueError, KeyError, TypeError) as exc:
            return self.fail(trace, 502, "OpenAI의 정리 결과를 읽지 못했어요. 다시 시도해 주세요.",
                      "unreadable_response:" + type(exc).__name__)
        finally:
            self.server.slots.release()


def load_env():
    """Runtime-only secret loading. .env is ignored by Git and outside web/."""
    config_path = WEB_ROOT.parent / ".env"
    if config_path.exists():
        for line in config_path.read_text().splitlines():
            name, separator, value = line.partition("=")
            if separator and name.strip() in ("OPENAI_API_KEY", "OPENAI_MODEL"):
                os.environ.setdefault(name.strip(), value.strip().strip("\"'"))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=5500)
    parser.add_argument("--trace", type=Path, default=TRACE_PATH,
                        help="요청마다 한 줄을 남길 추적 기록 파일 (기본 logs/trace.jsonl)")
    args = parser.parse_args()
    load_env()
    key = os.environ.get("OPENAI_API_KEY", "").strip()
    if not key:
        key = getpass.getpass("OpenAI API 키 입력 (화면에 표시되지 않음): ").strip()
    if not key:
        parser.error("OpenAI API 키가 필요합니다.")
    model = os.environ.get("OPENAI_MODEL", "").strip() or MODEL
    try:
        server = OpenAIServer(("127.0.0.1", args.port), key, model,
                              trace_path=args.trace, commit=current_commit())
    except OSError:
        parser.exit(1, f"{args.port}번 포트가 사용 중입니다. 기존 서버를 종료하거나 --port로 바꿔 주세요.\n")
    print(f"ResearchTrail · OpenAI {model}\nhttp://127.0.0.1:{args.port}/\n추적 기록: {args.trace}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
