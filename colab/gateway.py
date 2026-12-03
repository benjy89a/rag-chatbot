"""OpenAI 호환 게이트웨이 (Colab / 로컬 공용).

  GET  /v1/models            -> 업스트림(vLLM 등)으로 프록시 + 임베딩 모델 항목 추가
  POST /v1/chat/completions  -> 업스트림으로 프록시 (stream=true면 SSE를 그대로 전달)
  POST /v1/embeddings        -> google/embeddinggemma-2 (텍스트 인코더만)
  GET  /health               -> 키 없이 상태 확인

접두어(task: search result | query: / title: ... | text: )는 클라이언트(web/js/embed.js)가 붙인다.
게이트웨이는 받은 문자열을 그대로 임베딩한다.

환경 변수
  GATEWAY_KEY      비어 있으면 키 검사 안 함. 값이 있으면 Authorization: Bearer <값> 필수(아니면 401)
  UPSTREAM_BASE    기본 http://127.0.0.1:8000/v1 (Colab vLLM). 로컬 테스트는 http://127.0.0.1:11434/v1 (Ollama)
  UPSTREAM_KEY     업스트림에 보낼 키 (기본 local)
  EMBED_MODEL      기본 google/embeddinggemma-2
  EMBED_DEVICE     cpu | cuda (기본: cuda 사용 가능하면 cuda)
  ALLOWED_ORIGINS  쉼표 구분. 기본 *  (예: https://계정.github.io,http://localhost:3000)
  HOST / PORT      기본 0.0.0.0 / 8010. 로컬 실행은 scripts/local-gateway.ps1 이 127.0.0.1 / 8010 으로 띄운다
"""

from __future__ import annotations

import os
import time
from typing import List, Optional, Union

import httpx
import torch
from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response, StreamingResponse
from pydantic import BaseModel
from sentence_transformers import SentenceTransformer

GATEWAY_KEY = os.environ.get("GATEWAY_KEY", "")
UPSTREAM_BASE = os.environ.get("UPSTREAM_BASE", "http://127.0.0.1:8000/v1").rstrip("/")
UPSTREAM_KEY = os.environ.get("UPSTREAM_KEY", "local")
EMBED_MODEL = os.environ.get("EMBED_MODEL", "google/embeddinggemma-2")
EMBED_DEVICE = os.environ.get("EMBED_DEVICE") or ("cuda" if torch.cuda.is_available() else "cpu")
ALLOWED_ORIGINS = [o.strip() for o in os.environ.get("ALLOWED_ORIGINS", "*").split(",") if o.strip()]

# 모델 카드: float16 금지. bf16 지원 GPU면 bf16, 아니면(T4, CPU) float32.
# is_bf16_supported()는 T4(7.5)에서도 에뮬레이션으로 True를 돌려주므로 GPU 세대(8.0 이상)로 판단한다.
if EMBED_DEVICE == "cuda" and torch.cuda.get_device_capability()[0] >= 8:
    EMBED_DTYPE = torch.bfloat16
else:
    EMBED_DTYPE = torch.float32

print(f"[gateway] loading {EMBED_MODEL} on {EMBED_DEVICE} ({EMBED_DTYPE}) ...", flush=True)
_t0 = time.time()
embedder = SentenceTransformer(
    EMBED_MODEL,
    device=EMBED_DEVICE,
    model_kwargs={"torch_dtype": EMBED_DTYPE},
    config_kwargs={"vision_config": None, "audio_config": None},  # 텍스트 인코더만 (270M)
)
EMBED_DIM = (getattr(embedder, "get_embedding_dimension", None) or embedder.get_sentence_embedding_dimension)()
print(f"[gateway] embedder ready: dim={EMBED_DIM}, {time.time() - _t0:.1f}s", flush=True)

app = FastAPI(title="RAG gateway")
app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "ngrok-skip-browser-warning"],
    expose_headers=["Retry-After"],
    max_age=600,
)


# Chrome 사설망 접근(PNA): 배포된 https 페이지가 http://127.0.0.1 로컬 게이트웨이를 부를 때
# 사전 요청에 Access-Control-Request-Private-Network가 오면 허용 헤더를 붙인다. (CORS 미들웨어보다 바깥에서 실행)
@app.middleware("http")
async def private_network_access(request: Request, call_next):
    response = await call_next(request)
    if request.headers.get("access-control-request-private-network") == "true":
        response.headers["Access-Control-Allow-Private-Network"] = "true"
    return response

client = httpx.AsyncClient(timeout=httpx.Timeout(connect=10.0, read=600.0, write=60.0, pool=10.0))


def openai_error(status: int, message: str, etype: str) -> JSONResponse:
    return JSONResponse(status_code=status, content={"error": {"message": message, "type": etype}})


async def check_key(request: Request) -> None:
    if not GATEWAY_KEY:
        return
    auth = request.headers.get("authorization", "")
    if auth != f"Bearer {GATEWAY_KEY}":
        raise HTTPException(status_code=401, detail="invalid gateway key")


@app.exception_handler(HTTPException)
async def http_exc_handler(_request: Request, exc: HTTPException):
    etype = "invalid_api_key" if exc.status_code == 401 else "gateway_error"
    return openai_error(exc.status_code, str(exc.detail), etype)


def upstream_headers() -> dict:
    return {"Authorization": f"Bearer {UPSTREAM_KEY}", "Content-Type": "application/json"}


@app.get("/health")
async def health():
    return {"ok": True, "embedModel": EMBED_MODEL, "dim": EMBED_DIM, "device": EMBED_DEVICE,
            "dtype": str(EMBED_DTYPE), "upstream": UPSTREAM_BASE, "keyRequired": bool(GATEWAY_KEY)}


@app.get("/v1/models", dependencies=[Depends(check_key)])
async def models():
    data = []
    upstream_ok = True
    try:
        r = await client.get(f"{UPSTREAM_BASE}/models", headers=upstream_headers())
        if r.status_code == 200:
            data = r.json().get("data", [])
        else:
            upstream_ok = False
    except httpx.HTTPError:
        upstream_ok = False
    data.append({"id": EMBED_MODEL, "object": "model", "owned_by": "gateway-embeddings",
                 "dim": EMBED_DIM})
    return {"object": "list", "data": data, "upstream_ok": upstream_ok}


class EmbeddingRequest(BaseModel):
    input: Union[str, List[str]]
    model: Optional[str] = None
    dimensions: Optional[int] = None  # MRL: 768/512/256/128


@app.post("/v1/embeddings", dependencies=[Depends(check_key)])
async def embeddings(req: EmbeddingRequest):
    texts = [req.input] if isinstance(req.input, str) else list(req.input)
    if not texts or any(not isinstance(t, str) or not t for t in texts):
        return openai_error(400, "input must be a non-empty string or list of strings", "invalid_request_error")
    if req.dimensions not in (None, 768, 512, 256, 128):
        return openai_error(400, "dimensions must be one of 768, 512, 256, 128", "invalid_request_error")
    t0 = time.time()
    vecs = embedder.encode(texts, normalize_embeddings=True, truncate_dim=req.dimensions,
                           convert_to_numpy=True, batch_size=16)
    ms = int((time.time() - t0) * 1000)
    return {
        "object": "list",
        "model": EMBED_MODEL,
        "data": [{"object": "embedding", "index": i, "embedding": v.astype(float).tolist()}
                 for i, v in enumerate(vecs)],
        "usage": {"prompt_tokens": 0, "total_tokens": 0},
        "gateway": {"ms": ms, "device": EMBED_DEVICE, "dtype": str(EMBED_DTYPE)},
    }


@app.post("/v1/chat/completions", dependencies=[Depends(check_key)])
async def chat(request: Request):
    body = await request.body()
    try:
        is_stream = bool((await request.json()).get("stream"))
    except Exception:
        return openai_error(400, "invalid JSON body", "invalid_request_error")

    url = f"{UPSTREAM_BASE}/chat/completions"
    try:
        upstream_req = client.build_request("POST", url, content=body, headers=upstream_headers())
        r = await client.send(upstream_req, stream=True)
    except httpx.HTTPError as e:
        return openai_error(502, f"upstream unreachable: {e.__class__.__name__}", "upstream_error")

    passthrough = {}
    if "retry-after" in r.headers:
        passthrough["Retry-After"] = r.headers["retry-after"]

    if not is_stream or r.status_code != 200:
        content = await r.aread()
        await r.aclose()
        return Response(content=content, status_code=r.status_code, headers=passthrough,
                        media_type=r.headers.get("content-type", "application/json"))

    async def relay():
        try:
            async for chunk in r.aiter_raw():
                yield chunk
        finally:
            await r.aclose()

    return StreamingResponse(relay(), status_code=200, headers=passthrough, media_type="text/event-stream")


if __name__ == "__main__":
    import uvicorn

    # HOST: Colab은 0.0.0.0(기본, ngrok이 연결), 로컬은 127.0.0.1(내 PC에서만 접속)
    uvicorn.run(app, host=os.environ.get("HOST", "0.0.0.0"), port=int(os.environ.get("PORT", "8010")))
