# syntax=docker/dockerfile:1

FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    HF_HUB_OFFLINE=1 \
    TRANSFORMERS_OFFLINE=1

WORKDIR /app

# CPU-only PyTorch first; requirements.txt then keeps it satisfied instead of
# pulling the large CUDA wheels from PyPI.
COPY requirements.txt ./
RUN pip install --no-cache-dir --index-url https://download.pytorch.org/whl/cpu torch \
    && pip install --no-cache-dir -r requirements.txt

COPY app ./app
COPY knowledge ./knowledge

RUN useradd --create-home --uid 10001 --shell /usr/sbin/nologin medflow
USER medflow

EXPOSE 8000

# Models are NOT baked into the image; Compose mounts them read-only into
# /models/nlp/v2 and /models/ml and sets NLP_MODEL_DIR / ML_MODEL_DIR.
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1"]
