"""OllamaClient nói chuyện với server HTTP giả lập (http.server): kiểm payload, timeout, chọn provider."""
import json
import threading
import time
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest

from app.llm_config import SYSTEM
from app.main import make_llm
from app.ollama_client import OllamaClient


class _Handler(BaseHTTPRequestHandler):
    """Ghi lại payload, trả content cố định; có thể chậm hoặc lỗi theo class attr."""

    answer = "Câu trả lời thử."
    delay_s = 0.0
    status = 200
    last_payload = None

    def do_POST(self):
        length = int(self.headers.get("Content-Length", 0))
        type(self).last_payload = json.loads(self.rfile.read(length).decode("utf-8"))
        if self.delay_s:
            time.sleep(self.delay_s)
        if self.status != 200:
            self.send_error(self.status)
            return
        body = json.dumps({"message": {"role": "assistant", "content": self.answer}}).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):  # im lặng trong test
        pass


@pytest.fixture()
def server():
    _Handler.answer, _Handler.delay_s, _Handler.status, _Handler.last_payload = "Câu trả lời thử.", 0.0, 200, None
    httpd = HTTPServer(("127.0.0.1", 0), _Handler)
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    yield f"http://127.0.0.1:{httpd.server_address[1]}"
    httpd.shutdown()
    httpd.server_close()
    thread.join(timeout=2)


def test_payload_shape(server):
    client = OllamaClient(base_url=server, model="medflow-gemma4:e4b-v1")
    assert client.generate("xin chào") == "Câu trả lời thử."
    payload = _Handler.last_payload
    assert payload["model"] == "medflow-gemma4:e4b-v1"
    assert payload["stream"] is False and payload["think"] is False and payload["keep_alive"] == "30m"
    assert payload["options"] == {"temperature": 0.2, "num_predict": 220}
    assert payload["messages"][0] == {"role": "system", "content": SYSTEM}
    assert payload["messages"][1] == {"role": "user", "content": "xin chào"}


def test_timeout_raises(server):
    _Handler.delay_s = 1.5
    client = OllamaClient(base_url=server, timeout_s=0.3)
    with pytest.raises(Exception):
        client.generate("chậm")


def test_http_error_raises(server):
    _Handler.status = 500
    client = OllamaClient(base_url=server)
    with pytest.raises(Exception):
        client.generate("lỗi")


def test_unreachable_raises():
    client = OllamaClient(base_url="http://127.0.0.1:1", timeout_s=1)
    with pytest.raises(Exception):
        client.generate("không có server")


def test_provider_selection_defaults_to_ollama(monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    llm, model = make_llm("ollama")
    assert isinstance(llm, OllamaClient) and model == "medflow-gemma4:e4b-v1"


def test_provider_selection_gemini_requires_key(monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    with pytest.raises(RuntimeError):
        make_llm("gemini")
