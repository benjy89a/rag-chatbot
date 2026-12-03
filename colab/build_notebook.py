"""colab/gateway.ipynb 생성기.  사용: python colab/build_notebook.py

수업 노트북(use_lm)의 vLLM 실행 방식(uv 가상환경, 포트 8010, 검증된 옵션)을 그대로 쓰고,
그 앞에 게이트웨이(임베딩 + 키 검사 + 프록시, 포트 8020)를 붙인다. ngrok은 게이트웨이에만 연결한다.
"""
import json, pathlib, sys

root = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else pathlib.Path(__file__).resolve().parent.parent
gateway_src = (root / "colab" / "gateway.py").read_text(encoding="utf-8")

def md(s): return {"cell_type": "markdown", "metadata": {}, "source": s.strip("\n").splitlines(keepends=True)}
def code(s): return {"cell_type": "code", "metadata": {}, "execution_count": None, "outputs": [], "source": s.strip("\n").splitlines(keepends=True)}

cells = [
md("""
# UE5 FBX RAG 챗봇 — Colab 서버 (vLLM + 게이트웨이)

수업 노트북(use_lm)의 vLLM 설정을 그대로 쓰고, 앞에 **게이트웨이**를 하나 더 둡니다.
브라우저는 ngrok 주소 **하나**로 답변 모델과 임베딩을 모두 씁니다.

```
브라우저 ──https──▶ ngrok ──▶ 게이트웨이 :8020 ─┬ /v1/embeddings       → embeddinggemma-2 (CPU, float32)
                                              ├ /v1/chat/completions → vLLM :8010 (use_lm 설정 그대로)
                                              └ /v1/models           → vLLM :8010
```

| 순서 | 셀 | 입력할 것 |
|---|---|---|
| ① | 런타임 → 런타임 유형 변경 → **T4 GPU** | — |
| ② | 설치 (5~10분) | — |
| ③ | 설정 | **게이트웨이 키**: 직접 정한 비밀번호. 웹앱 '키' 칸에 같은 값 |
| ④ | vLLM 시작 (5~15분) | — |
| ⑤ | 게이트웨이 시작 | — |
| ⑥ | ngrok | **ngrok authtoken** |
| ⑦ | 확인 | — |

> 키는 이 노트북에서만 입력하고 저장소·README·채팅에 적지 마세요.
> 모든 셀은 다시 실행해도 안전합니다(이미 떠 있는 서버는 건너뜀).
"""),
md("## ② 설치\nvLLM은 수업 노트북처럼 별도 uv 가상환경(`/content/.venv`)에, 게이트웨이 패키지는 Colab 기본 파이썬에 설치합니다. 둘을 나눠 버전 충돌을 피합니다."),
code("""
# vLLM (답변·판정) — use_lm과 같은 방식, 별도 가상환경
!uv venv /content/.venv --python 3.12 --seed --allow-existing
!cd /content && uv pip install --python /content/.venv/bin/python vllm --torch-backend=auto -q
!uv pip install --python /content/.venv/bin/python ninja -q
!/content/.venv/bin/vllm --version; /content/.venv/bin/ninja --version

# 게이트웨이 (임베딩·프록시) — Colab 기본 파이썬
# embeddinggemma-2는 sentence-transformers>=6.1.0, transformers>=5.18 필요. 텍스트만 써도 Pillow·torchvision이 필요합니다.
!pip install -q "sentence-transformers>=6.1.0" "transformers>=5.18" fastapi "uvicorn[standard]" httpx pillow torchvision pyngrok
import torch, transformers, sentence_transformers
print("torch", torch.__version__, "| transformers", transformers.__version__, "| sentence-transformers", sentence_transformers.__version__)
print("GPU:", torch.cuda.get_device_name(0) if torch.cuda.is_available() else "없음 — 런타임 유형을 T4 GPU로 바꾸세요")
# 위에 'pip's dependency resolver ... incompatible' 경고가 떠도 google-colab·numba 등 이 프로젝트가 쓰지 않는 패키지라 무시해도 됩니다.
"""),
md("## ③ 설정"),
code("""
import os, getpass
# 게이트웨이 키: 직접 정한 비밀번호. 웹앱 연결 설정의 '키' 칸에 같은 값을 넣습니다.
os.environ["GATEWAY_KEY"] = getpass.getpass("게이트웨이 키(직접 정한 비밀번호) 입력: ")
os.environ["LLM_MODEL"] = "cyankiwi/Qwen3.5-4B-AWQ-4bit"   # 답변·판정 모델 (수업과 동일)
VLLM_PORT, GATEWAY_PORT = 8010, 8020
os.environ["UPSTREAM_BASE"] = f"http://127.0.0.1:{VLLM_PORT}/v1"
os.environ["PORT"] = str(GATEWAY_PORT)
# 임베딩은 CPU(float32): vLLM이 GPU 메모리를 대부분 쓰고, 문서 벡터(docs.json)도 CPU float32로 만들었기 때문.
os.environ["EMBED_DEVICE"] = "cpu"
# 허용 출처: 배포 후 Pages 주소로 좁힐 수 있습니다. 예) "https://계정.github.io,http://localhost:5173"
os.environ["ALLOWED_ORIGINS"] = "*"
# Hugging Face 토큰(있으면): 🔑 보안 비밀의 HF_TOKEN을 vLLM·게이트웨이 프로세스에 넘깁니다. 없어도 됩니다.
try:
    from google.colab import userdata
    os.environ["HF_TOKEN"] = userdata.get("HF_TOKEN")
    print("HF_TOKEN: 보안 비밀에서 읽음")
except Exception:
    print("HF_TOKEN: 없음 (모델 다운로드가 401/gated로 실패할 때만 추가하세요)")
print("설정 완료 | 모델:", os.environ["LLM_MODEL"], "| 키 검사:", "켜짐" if os.environ["GATEWAY_KEY"] else "꺼짐(비권장)")
"""),
md("## ④ vLLM 시작 (내부 포트 8010)\n수업 노트북과 같은 옵션입니다. 다른 점은 백그라운드로 띄워서 다음 셀을 바로 실행할 수 있다는 것과, 외부가 아닌 내부 주소(127.0.0.1)로만 연다는 것입니다."),
code("""
import subprocess, sys, time, urllib.request, json

def up(url):
    try:
        with urllib.request.urlopen(url, timeout=3) as r: return json.load(r)
    except Exception: return None

if up(f"http://127.0.0.1:{VLLM_PORT}/v1/models"):
    print("vLLM이 이미 실행 중입니다.")
else:
    vllm_log = open("/content/vllm.log", "w")
    # 수업 노트북의 `uv run`처럼 가상환경 bin을 PATH 앞에 둔다. vLLM이 커널을 컴파일할 때 그 안의 ninja를 쓰기 때문.
    vllm_env = {**os.environ, "PATH": "/content/.venv/bin:" + os.environ["PATH"], "VIRTUAL_ENV": "/content/.venv"}
    vllm = subprocess.Popen([
        "/content/.venv/bin/vllm", "serve", os.environ["LLM_MODEL"],
        "--host", "127.0.0.1", "--port", str(VLLM_PORT),
        "--max-model-len", "100000",
        "--dtype", "half",
        "--reasoning-parser", "qwen3",
        "--enable-auto-tool-choice", "--tool-call-parser", "qwen3_coder",
        "--generation-config", "vllm",
        "--max-num-seqs", "4",
        "--kv-cache-memory=9663576720",
    ], stdout=vllm_log, stderr=subprocess.STDOUT, env=vllm_env)
    for i in range(180):  # 최대 15분
        j = up(f"http://127.0.0.1:{VLLM_PORT}/v1/models")
        if j: print("vLLM 준비됨:", [m["id"] for m in j["data"]], f"({i*5}s)"); break
        if vllm.poll() is not None:
            import re
            log = open("/content/vllm.log").read()
            causes = [l for l in log.splitlines() if re.search(r"Error|CUDA|memory|OOM|not support|Exception", l) and 'File "' not in l]
            print("vLLM이 종료되었습니다. 원인으로 보이는 줄:"); print("\\n".join(causes[:30]) or "(없음 — 아래 '로그 보기' 셀 확인)")
            !nvidia-smi --query-gpu=name,memory.used,memory.total --format=csv
            break
        time.sleep(5)
    else:
        print("15분 안에 뜨지 않았습니다. 아래 '로그 보기' 셀을 실행하세요.")
"""),
md("## ⑤ 게이트웨이 시작 (포트 8020)\n저장소의 `colab/gateway.py`와 같은 내용입니다. 첫 실행 때 embeddinggemma-2를 내려받습니다."),
code("%%writefile /content/gateway.py\n" + gateway_src),
code("""
if up(f"http://127.0.0.1:{GATEWAY_PORT}/health"):
    print("게이트웨이가 이미 실행 중입니다:", up(f"http://127.0.0.1:{GATEWAY_PORT}/health"))
else:
    gw_log = open("/content/gateway.log", "w")
    gateway = subprocess.Popen([sys.executable, "/content/gateway.py"], stdout=gw_log, stderr=subprocess.STDOUT, env=dict(os.environ))
    for i in range(60):
        h = up(f"http://127.0.0.1:{GATEWAY_PORT}/health")
        if h: print("게이트웨이 준비됨:", h); break
        if gateway.poll() is not None:
            print("게이트웨이가 종료되었습니다. 로그:"); print(open("/content/gateway.log").read()[-3000:]); break
        time.sleep(5)
    else:
        print("게이트웨이가 뜨지 않았습니다. 아래 '로그 보기' 셀을 실행하세요.")
# 정상: dim 768, device cpu, dtype torch.float32
# 'gated repo' / 401 오류: Hugging Face에서 google/embeddinggemma-2 라이선스에 동의하고,
#   왼쪽 🔑 보안 비밀에 HF_TOKEN을 추가(노트북 액세스 켜기)한 뒤 이 셀을 다시 실행하세요.
!nvidia-smi --query-gpu=memory.used,memory.total --format=csv
"""),
md("## ⑥ ngrok 터널 (게이트웨이 8020에 연결)\n[ngrok 대시보드](https://dashboard.ngrok.com/get-started/your-authtoken)의 authtoken을 입력합니다."),
code("""
from pyngrok import ngrok
ngrok.kill()  # 다시 실행할 때 이전 터널 정리
ngrok.set_auth_token(getpass.getpass("ngrok authtoken 입력: "))
tunnel = ngrok.connect(GATEWAY_PORT, "http")
BASE = tunnel.public_url.replace("http://", "https://") + "/v1"
print("웹앱 연결 설정에 넣을 값")
print("  주소  :", BASE)
print("  키    : ③에서 입력한 게이트웨이 키")
print("  모델명:", os.environ["LLM_MODEL"])
"""),
md("## ⑦ 확인 (ngrok 경유)"),
code("""
def call(path, body=None, key=None):
    key = os.environ["GATEWAY_KEY"] if key is None else key
    req = urllib.request.Request(BASE + path, data=None if body is None else json.dumps(body).encode(),
                                 headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json",
                                          "ngrok-skip-browser-warning": "1"})
    try:
        with urllib.request.urlopen(req, timeout=180) as r: return r.status, json.load(r)
    except urllib.error.HTTPError as e: return e.code, e.read().decode()[:300]

s, j = call("/models");  print("1) 모델 목록:", s, [m["id"] for m in j["data"]] if s == 200 else j)
s, j = call("/embeddings", {"input": ["task: search result | query: 스켈레탈 메시의 피벗 포인트는 어디에 위치해?"]})
print("2) 임베딩:", s, (len(j["data"][0]["embedding"]), j.get("gateway")) if s == 200 else j)
t = time.time()
s, j = call("/chat/completions", {"model": os.environ["LLM_MODEL"], "temperature": 0, "max_tokens": 60,
          "messages": [{"role": "user", "content": "한 문장으로 자기소개해 주세요."}],
          "chat_template_kwargs": {"enable_thinking": False}})
print("3) 답변:", s, (j["choices"][0]["message"]["content"], f"{time.time()-t:.1f}s") if s == 200 else j)
s, _ = call("/models", key="wrong-key"); print("4) 틀린 키:", s, "← 401이면 정상")
"""),
md("""
## 웹앱 GPU 벡터 점검 (선택, 로컬 PC에서)
저장소 루트에서 실행합니다. 주소·키는 환경 변수로만 넘깁니다.

```powershell
$env:GATEWAY_BASE="https://xxxx.ngrok-free.app/v1"; $env:GATEWAY_KEY="..."; $env:LLM_MODEL="cyankiwi/Qwen3.5-4B-AWQ-4bit"
node scripts/check-retrieval.mjs --hybrid "스켈레탈 메시의 피벗 포인트는 어디에 위치해?"
node scripts/run-eval.mjs --label colab-base
```

## 로그 보기
"""),
code("!tail -30 /content/gateway.log; echo ----; tail -30 /content/vllm.log"),
]

nb = {"cells": cells, "metadata": {"accelerator": "GPU", "colab": {"gpuType": "T4", "provenance": []},
      "kernelspec": {"display_name": "Python 3", "name": "python3"}, "language_info": {"name": "python"}},
      "nbformat": 4, "nbformat_minor": 0}
(root / "colab" / "gateway.ipynb").write_text(json.dumps(nb, ensure_ascii=False, indent=1), encoding="utf-8")
print("written", len(cells), "cells")
