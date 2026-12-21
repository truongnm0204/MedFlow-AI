"""FastAPI AI Service. Model được nạp một lần khi khởi động."""
import hashlib
import importlib.util
import json
import logging
import os
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from pydantic import BaseModel, Field

from app.accent_linker import AccentLinker
from app.chat import ChatService
from app.gemini_client import GeminiClient
from app.knowledge import Catalog
from app.ml_predictor import MlPredictor
from app.ollama_client import OLLAMA_MODEL, OllamaClient
from app.pipeline import AnalysisPipeline

log = logging.getLogger("medflow.ai")
ROOT = Path(__file__).resolve().parents[1]

LLM_PROVIDER = os.getenv("LLM_PROVIDER", "ollama").strip().lower()  # ollama | gemini


def make_llm(provider=LLM_PROVIDER):
    """Chọn client LLM theo cấu hình; lỗi khởi tạo thì chat vẫn chạy với câu dự phòng."""
    if provider == "gemini":
        return GeminiClient(), os.getenv("GEMINI_MODEL", "gemini-4-hydrogen")
    return OllamaClient(), OLLAMA_MODEL


def load_nlp(model_dir):
    """Kiểm manifest rồi nạp inference.py đi kèm artifact."""
    folder = Path(model_dir)
    manifest = json.loads((folder / "manifest.json").read_text(encoding="utf-8"))
    for name, digest in manifest.items():
        sha = hashlib.sha256()
        with open(folder / name, "rb") as stream:
            for block in iter(lambda: stream.read(1 << 20), b""):
                sha.update(block)
        if sha.hexdigest() != digest:
            raise ValueError(f"sai hash: {name}")
    spec = importlib.util.spec_from_file_location("nlp_v2_inference", folder / "inference.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    model = module.Pipeline.load(folder)
    return lambda text, spans=None: model.predict([text], gold_spans=None if spans is None else [spans])[0]


def load_linker(model_dir):
    dictionary = json.loads((Path(model_dir) / "symptom_dictionary_v2.json").read_text(encoding="utf-8"))
    return AccentLinker(dictionary["entries"])


def _try_load(name, loader, path):
    try:
        return loader(path)
    except Exception as error:
        log.error("%s not loaded from %s: %s", name, path, error)
        return None


@asynccontextmanager
async def lifespan(app):
    nlp_dir = os.getenv("NLP_MODEL_DIR", ROOT / "models/nlp/v2")
    nlp = _try_load("nlp", load_nlp, nlp_dir)
    linker = _try_load("linker", load_linker, nlp_dir)
    ml = _try_load("ml", MlPredictor, os.getenv("ML_MODEL_DIR", ROOT / "models/ml"))
    app.state.pipeline = AnalysisPipeline(nlp, ml, linker)
    try:
        llm, llm_model = make_llm()
    except Exception as error:
        log.error("llm (%s) not configured: %s", LLM_PROVIDER, error)
        llm, llm_model = None, None
    app.state.llm_provider, app.state.llm_model = LLM_PROVIDER, llm_model
    if llm is not None:
        # Nạp model sẵn trong bộ nhớ: lần gọi đầu của Ollama có thể mất ~48 s để load weights.
        try:
            llm.generate("chào")
            log.info("llm (%s/%s) pre-loaded", LLM_PROVIDER, llm_model)
        except Exception as error:
            log.error("llm pre-load failed: %s", type(error).__name__)
    app.state.chat = ChatService(app.state.pipeline, Catalog(ROOT / "knowledge/hospital_catalog.json"), llm)
    yield


app = FastAPI(title="MedFlow AI Service", lifespan=lifespan)


class AnalyzeRequest(BaseModel):
    text: str = Field(min_length=1, max_length=1000)


@app.get("/health")
def health():
    pipeline = app.state.pipeline
    return {"status": "ok" if pipeline.nlp else "degraded",
            "nlp_loaded": pipeline.nlp is not None, "ml_loaded": pipeline.ml is not None,
            "llm_configured": app.state.chat.llm is not None,
            "llm_provider": getattr(app.state, "llm_provider", None),
            "llm_model": getattr(app.state, "llm_model", None)}


@app.post("/chat")
def chat(request: AnalyzeRequest):
    return app.state.chat.chat(request.text)


@app.post("/analyze")
def analyze(request: AnalyzeRequest):
    return app.state.pipeline.analyze(request.text)
