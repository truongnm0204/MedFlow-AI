"""Gọi Ollama local qua HTTP /api/chat. Không log nội dung câu hỏi/câu trả lời."""
import json
import os
import urllib.error
import urllib.request

from app.llm_config import SYSTEM

__all__ = ["OllamaClient", "OLLAMA_MODEL", "OLLAMA_URL"]

OLLAMA_URL = os.getenv("OLLAMA_URL", "http://localhost:11434")
OLLAMA_MODEL = os.getenv("OLLAMA_MODEL", "medflow-gemma4:e4b-v1")
TIMEOUT_S = float(os.getenv("OLLAMA_TIMEOUT_S", "30"))  # quá hạn thì chat dùng câu dự phòng


class OllamaClient:
    """Client tối thiểu cho Ollama /api/chat: cùng chữ ký generate(prompt) như GeminiClient."""

    def __init__(self, base_url=OLLAMA_URL, model=OLLAMA_MODEL, timeout_s=TIMEOUT_S):
        self.base_url, self.model, self.timeout_s = base_url.rstrip("/"), model, timeout_s

    def generate(self, prompt):
        payload = {
            "model": self.model,
            "stream": False,
            "think": False,
            "keep_alive": "30m",
            "options": {"temperature": 0.2, "num_predict": 220},
            "messages": [
                {"role": "system", "content": SYSTEM},
                {"role": "user", "content": prompt},
            ],
        }
        body = json.dumps(payload).encode("utf-8")
        request = urllib.request.Request(
            f"{self.base_url}/api/chat", data=body,
            headers={"Content-Type": "application/json"}, method="POST")
        try:
            with urllib.request.urlopen(request, timeout=self.timeout_s) as response:
                data = json.loads(response.read().decode("utf-8"))
        except urllib.error.HTTPError as error:
            raise RuntimeError(f"ollama http {error.code}") from error
        except (urllib.error.URLError, TimeoutError, OSError) as error:
            raise RuntimeError(f"ollama unreachable: {type(error).__name__}") from error
        return ((data.get("message") or {}).get("content") or "").strip()
