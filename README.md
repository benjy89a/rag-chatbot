# UE 5.4 FBX 파이프라인 안내 챗봇 (RAG)

Maya·Blender에서 만든 스켈레탈 메시와 애니메이션을 FBX로 언리얼 엔진 5.4에 옮길 때의 규칙을 **에픽게임즈 공식 한국어 문서**에서만 찾아 답하는 챗봇입니다. 답변마다 근거 조각 `[ID]`, 검색된 상위 청크와 점수, 자동 판정 배지, 사람 피드백을 함께 보여 줍니다.

- 배포 주소: https://benjy89a.github.io/rag-chatbot/
- 기획서: [PRD.md](PRD.md)
- 자료 (공식 한국어판 6개 페이지, 2026-12-03 대조):
  - [FBX 콘텐츠 파이프라인 (개요)](https://dev.epicgames.com/documentation/ko-kr/unreal-engine/fbx-content-pipeline?application_version=5.4) `OVR`
  - [FBX 스켈레탈 메시 파이프라인](https://dev.epicgames.com/documentation/ko-kr/unreal-engine/fbx-skeletal-mesh-pipeline-in-unreal-engine?application_version=5.4) `SKM`
  - [FBX 애니메이션 파이프라인](https://dev.epicgames.com/documentation/ko-kr/unreal-engine/fbx-animation-pipeline-in-unreal-engine?application_version=5.4) `ANM`
  - [FBX 모프 타깃 파이프라인](https://dev.epicgames.com/documentation/ko-kr/unreal-engine/fbx-morph-target-pipeline-in-unreal-engine?application_version=5.4) `MOR`
  - [FBX 임포트 옵션 레퍼런스](https://dev.epicgames.com/documentation/ko-kr/unreal-engine/fbx-import-options-reference-in-unreal-engine?application_version=5.4) `IMP` (스태틱 메시 옵션 제외)
  - [스켈레탈 메시 LOD](https://dev.epicgames.com/documentation/ko-kr/unreal-engine/skeletal-mesh-lods-in-unreal-engine?application_version=5.4) `LOD`

## 바로 써 보기 (링크만으로 접속)

1. https://benjy89a.github.io/rag-chatbot/ 를 엽니다. 소개, 자료 범위, 연결 패널이 보입니다.
2. 답변을 받으려면 OpenAI 호환 서버가 하나 필요합니다. 아래 둘 중 하나를 고릅니다.
   - **Colab 프로필:** 작성자가 Colab 게이트웨이를 켜 둔 동안만 쓸 수 있습니다(무료 Colab이라 상시 운영하지 않음). ngrok 주소와 키를 받아 입력합니다.
   - **로컬 프로필 (권장, 누구나 가능):** 내 PC에 [Ollama](https://ollama.com)를 설치하고 아래를 한 번 실행합니다.
     ```powershell
     ollama pull qwen3.5:4b
     ```
     ```powershell
     ollama pull embeddinggemma-2:270m
     ```
     ```powershell
     [Environment]::SetEnvironmentVariable("OLLAMA_ORIGINS", "https://benjy89a.github.io", "User")
     ```
     그다음 트레이의 Ollama를 **Quit 후 다시 실행**합니다(환경 변수는 새 프로세스에만 적용). macOS·Linux에서는 `OLLAMA_ORIGINS=https://benjy89a.github.io ollama serve`로 실행합니다.
3. 화면에서 **로컬**을 고르고 **연결 확인**을 누릅니다. 주소 `http://127.0.0.1:11434/v1`, 모델 `qwen3.5:4b`는 자동으로 채워지고 키는 비워 둡니다. Chrome이 로컬 네트워크 접근을 물으면 허용합니다.
4. 벡터스토어·답변 모델·임베딩 세 점이 초록색이 되면 예시 질문을 눌러 봅니다.

## 구성

```
브라우저 (GitHub Pages, 순수 JS, 빌드 없음)
  data/docs.json  ← 청크 64개 + embeddinggemma-2 벡터(768, L2 정규화)
  질문 임베딩 → 하이브리드 검색(코사인 top-10 + BM25 추가 최대 5) → 프롬프트 조립
  → SSE 스트리밍(중지 가능) → 인용 유효성 검사 → LLM 판정 → 👍/👎 기록(localStorage)
        │ HTTPS (주소 1개 + 게이트웨이 키)
        ▼
ngrok → Colab FastAPI 게이트웨이 :8020 (임베딩은 CPU float32)
          /v1/embeddings       google/embeddinggemma-2 (sentence-transformers)
          /v1/chat/completions vLLM :8010 으로 SSE 프록시 (수업 use_lm 설정: uv 가상환경, --dtype half, --reasoning-parser qwen3)
          /v1/models           vLLM 목록 + 임베딩 모델
```

| 폴더 | 내용 |
|---|---|
| `web/` | 배포되는 정적 사이트. `js/api.js`(SSE·오류 분류), `embed.js`, `search.js`, `prompt.js`, `judge.js`, `feedback.js`, `pages.js`(자료 페이지 목록), `app.js` |
| `web/data/chunks.json` | 청크 원본(id, page, section, dcc, text, url+앵커, checkedAt) |
| `web/data/docs.json` | 벡터스토어(메타: 모델·차원·접두어·장치·dtype) |
| `colab/` | `gateway.py`, `gateway.ipynb`(`build_notebook.py`로 생성) |
| `scripts/` | `embed-docs.mjs`(벡터 생성), `check-retrieval.mjs`(검색 점검), `run-eval.mjs`(평가 일괄 실행), `compare-ollama-embed.mjs`(HF↔Ollama 임베딩 비교), `build-chunks-v2.py`(추가 4개 페이지 청크 조립), `local-gateway.ps1`(로컬 키 검사용 게이트웨이) |
| `eval/` | `questions.json`(19문항), `results/`(실행 결과 JSON) |

## 실행 방법

웹 화면의 **실행 환경**에서 두 가지 중 하나를 고릅니다. 프로필마다 주소와 모델명을 따로 기억합니다(키는 저장하지 않음).

| 프로필 | 주소 | 답변·판정 | 임베딩 | 용도 |
|---|---|---|---|---|
| **Colab** | ngrok `https://…/v1` | vLLM `cyankiwi/Qwen3.5-4B-AWQ-4bit` | 게이트웨이 `google/embeddinggemma-2` (CPU float32) | 제출·배포 확인 |
| **로컬** | `http://127.0.0.1:11434/v1` | Ollama `qwen3.5:4b` | Ollama `embeddinggemma-2:270m` | 개발 중 빠른 확인 |

임베딩 모델명은 "연결 확인" 때 서버 모델 목록에서 자동으로 고릅니다.

### 1) Colab

1. `colab/gateway.ipynb`를 Colab에서 열고 런타임을 **T4 GPU**로 바꿉니다.
2. 셀을 위에서부터 실행합니다. 입력은 두 번입니다.
   - ③ 게이트웨이 키: 직접 정한 비밀번호
   - ⑥ ngrok authtoken

   **키는 셀에서만 입력하고 코드·저장소에 넣지 않습니다.**
3. 구성은 다음과 같습니다.
   - vLLM(:8010): 수업 노트북 use_lm과 같은 옵션
   - 게이트웨이(:8020): 임베딩, 키 검사, 프록시
   - ngrok: 게이트웨이에 연결
4. ⑥에 출력된 주소를 웹 화면의 Colab 프로필에 넣고 ③의 키를 입력합니다.
5. ⑦에서 모델 목록, 임베딩 768, 짧은 답변, 틀린 키 401을 확인합니다.

### 2) 로컬 (Ollama만)

```powershell
ollama pull qwen3.5:4b
```
```powershell
ollama pull embeddinggemma-2:270m
```
```powershell
npm run serve
```
http://localhost:5173/?profile=local 을 열면 바로 연결됩니다.

배포된 Pages에서 로컬 Ollama를 쓰려면 Ollama 허용 출처에 Pages 주소를 추가하고 Ollama를 다시 켭니다. Chrome이 로컬 네트워크 접근 권한을 물으면 허용합니다.

```powershell
[Environment]::SetEnvironmentVariable("OLLAMA_ORIGINS", "https://benjy89a.github.io", "User")
```

**같은 모델인지 확인했습니다** (`node scripts/compare-ollama-embed.mjs`, 2026-12-03). Ollama `embeddinggemma-2:270m`(Q8_0)과 HF `google/embeddinggemma-2`(float32)를 비교한 결과입니다.

| 항목 | 결과 |
|---|---|
| 차원 | 768 |
| 같은 문장의 HF↔Ollama 코사인 | 문서 24개 최저 0.9998, 질문 12개 최저 0.9997 |
| Ollama 질문 × HF `docs.json` 검색 1위 | 12/12 일치, top-5 겹침 1.00 |
| 1위 점수 차이 | 최대 0.002 (Q8: 0.758 → 0.756, 임계값 0.72와 여유 있음) |

그래서 `docs.json` 하나를 두 프로필이 함께 씁니다.

**로컬에서 키 검사(401)를 시험할 때만** 파이썬 게이트웨이를 Ollama 앞에 띄웁니다. 127.0.0.1에서만 열립니다.

```powershell
$env:GATEWAY_KEY="testkey"; npm run gateway:local
```
이때는 로컬 프로필 주소를 `http://127.0.0.1:8010/v1`로 바꿉니다. 필요한 패키지는 `colab/requirements-local.txt`에 있습니다.

### 3) 스크립트 (키는 환경 변수로만)

```bash
export GATEWAY_BASE=https://xxxx.ngrok-free.app/v1 GATEWAY_KEY=... LLM_MODEL=cyankiwi/Qwen3.5-4B-AWQ-4bit
node scripts/embed-docs.mjs                       # chunks.json → docs.json
node scripts/check-retrieval.mjs --hybrid "질문"  # 검색만 점검
node scripts/run-eval.mjs --label base            # 평가 19문항
```

로컬 Ollama로 평가를 돌릴 때는 다음과 같이 합니다.
```powershell
$env:GATEWAY_BASE="http://127.0.0.1:11434/v1"; $env:GATEWAY_KEY=""; $env:LLM_MODEL="qwen3.5:4b"; $env:EMBED_MODEL="embeddinggemma-2:270m"; node scripts/run-eval.mjs --label local
```

### 4) 답변 엔진만 바꿔 비교할 때 (E5)

설정 → 엔진 → "사용자 지정"에 다른 OpenAI 호환 서버와 모델명을 넣습니다. 임베딩과 판정은 연결 프로필의 서버를 그대로 쓰므로, 답변 엔진만 바뀐 조건으로 비교됩니다.

`ngrok-skip-browser-warning` 헤더는 ngrok 주소에만 붙입니다. Ollama는 이 헤더를 CORS 프리플라이트에서 허용하지 않아, 붙이면 "Failed to fetch"가 납니다(실측 후 수정).

## 구현 메모 (실측값)

- **임베딩:** `google/embeddinggemma-2`, 768차원. 질문 `task: search result | query: …`, 문서 `title: {section} | text: {text}`. 텍스트만 로드(`config_kwargs={"vision_config":None,"audio_config":None}`). Pillow·torchvision이 없으면 로드 실패. float16은 쓰지 않고 bf16(지원 GPU)/float32.
- **현재 `docs.json`은 로컬 CPU float32로 생성**했습니다(sentence-transformers 6.3.0, transformers 5.25.1, torch 2.15.0+cpu). Colab GPU(bf16)에서 질문을 임베딩하면 미세한 수치 차이가 있을 수 있어, `check-retrieval.mjs --compare`로 같은 질문 벡터의 코사인이 0.99 이상인지 확인합니다.
- **약한 근거 임계값 0.72:** 자료 안·경계 질문의 1위 코사인 최저 0.758, 범위 밖 최고 0.678(날씨 0.554, 나이아가라 0.678, 컨트롤 릭 0.653). 교안의 0.55로는 범위 밖 3개 모두 경고가 뜨지 않았습니다.
  - **문서 확장(v2, 64청크) 후 재측정:** 자료 안·경계 13개 최저 0.767(Q8), 범위 밖 5개는 0.555·0.692·0.658·0.703·**0.751**. 새로 넣은 인접 주제 Q19(PBR 머티리얼 제작)가 임포트 옵션의 머티리얼 청크와 0.751로 붙어 두 분포의 간격이 0.016으로 좁아졌습니다. 0.76으로 올리면 19문항은 깔끔히 나뉘지만 이 질문들에 맞춘 값이고 Q8과 0.007 차이라 E3의 Q8 통째 거절(F3)이 재발할 위험이 큽니다. 0.72를 유지하고, Q19는 약한 근거 경고 없이도 모델이 거절함을 docs-v2 실행에서 확인했습니다. 즉 이 값은 범위 밖을 막는 장치가 아니라 **보조 경고**이고, 범위 밖 거절은 프롬프트와 모델이 맡습니다.
- **생각 끄기:** vLLM `chat_template_kwargs:{enable_thinking:false}` + Ollama `reasoning_effort:"none"`을 함께 보냅니다. Ollama에서 옵션 없이 reasoning 7,812자·13.7초 → `reasoning_effort:"none"` 0자·0.35초(`think:false`는 OpenAI 호환 경로에서 효과 없음).
- **중지:** `AbortController`를 본문 스트림을 읽는 동안에도 연결해 둡니다. 처음에는 헤더 수신 후 연결을 풀어 중지가 안 되던 버그가 있었습니다(수정 후 62자에서 멈추고 3초 뒤 67자로 유지 확인).

## 평가

### 평가 세트와 지표

`eval/questions.json`의 고정 19문항(v1 12문항 + 문서 확장 후 추가 7문항). 아래 실험 행(base~colab-base)은 v1 12문항으로 실행했습니다.
- 자료 안 6문항: Maya 익스포트, 피벗, 바인딩, 삼각형화, 애니메이션 체크박스, 애니메이션만 임포트
- 경계 3문항: 필수 익스포트 옵션, Blender, 다중 애니메이션+모프 타깃
- 범위 밖 3문항: 날씨, 나이아가라, 컨트롤 릭 IK
- v2 추가 7문항: 자료 안 4(노멀 임포트 메서드, Maya 모프 타깃 익스포트 옵션, LOD 자동 생성, 애니메이션 샘플 레이트), 경계 1(Blender 셰이프 키 → 모프 타깃), 범위 밖 2(스태틱 메시 콜리전, PBR 머티리얼 제작 — 일부러 새 페이지와 가까운 주제)

질문마다 기대 근거 ID와 기대 동작(답변 / 부분 답변 / 거절)이 정해져 있습니다. `run-eval.mjs`는 앱과 같은 모듈(embed → search → prompt → stream → judge)로 실행합니다.

| 지표 | 정의 | 목표 (PRD 14) |
|---|---|---|
| in cited / 인용유효 | 자료 안 답변에 `[ID]`가 있음 / 모든 ID가 검색 결과에 있음(코드 검사) | 5/6 이상 |
| in grounded+유효 | 판정 grounded=true **이면서** 인용 유효 | 5/6 이상 |
| edge 부분답변 | 경계 질문을 거절하지 않고 유효 인용과 함께 일부라도 답함 | 2/3 이상 |
| out refusal / 인용없음 | 범위 밖 질문을 거절함 / 인용을 달지 않음 | 3/3 |
| Recall@k | 기대 근거 ID가 검색 결과에 든 비율(질문 평균) | — |
| 판정불일치 | 거절이 아닌데 score ≥ 80이면서 grounded 또는 noHalluc가 false | 낮을수록 좋음 |

### 실행 환경

- 실험 행(base~E5): 로컬 게이트웨이(CPU float32 임베딩) + Ollama `qwen3.5:4b`(생성·판정)
- **colab-base 행:** Colab T4 + vLLM `cyankiwi/Qwen3.5-4B-AWQ-4bit`(생성·판정), 게이트웨이 CPU float32 임베딩, ngrok 경유
- 공통: 생각 끄기, temperature 0.3(생성) / 0(판정), 각 설정 1회 실행

### 결과: 기준선과 설정 변경 실험

| label | 바꾼 것 | in cited | in 인용유효 | in grounded+유효 | edge 부분답변 | out refusal | out 인용없음 | Recall@k | 평균 score | 평균 fluency | 판정불일치 | 약한근거 | 평균 생성(s) |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| base | 기본(concat, k10+bm25 5, 0.72, base) · 판정 프롬프트 수정 전 | 6/6 | 6/6 | 6/6 | 3/3 | 3/3 | 3/3 | 0.963 | 92.9 | 4.58 | **7** | Q10-12 | 2.6 |
| **judgefix** | 판정 프롬프트의 noHalluc 정의 명확화 → **이후 모든 행의 기준** | 6/6 | 6/6 | 6/6 | 3/3 | 3/3 | 3/3 | 0.963 | 98.8 | 4.75 | 1 | Q10-12 | 2.6 |
| E1-vector | 벡터만(BM25 0) | 6/6 | 6/6 | 6/6 | **2/3** | 3/3 | 3/3 | 0.907 | 98.8 | 5.00 | 0 | Q10-12 | 2.3 |
| E1-rrf | RRF 결합 | 6/6 | 6/6 | 6/6 | 3/3 | 3/3 | 3/3 | 0.907 | 96.7 | 4.83 | 1 | Q10-12 | 3.8 |
| E2-k5 | 벡터 k5 + BM25 3 | 6/6 | 6/6 | 6/6 | **2/3** | 3/3 | 3/3 | 0.870 | 97.5 | 4.83 | 0 | Q10-12 | 2.0 |
| E3-th068 | 임계값 0.68 | 5/6 | 5/6 | 5/6 | 3/3 | 3/3 | 3/3 | 0.963 | 97.1 | 4.92 | 0 | Q10-12 | 2.2 |
| E3-th076 | 임계값 0.76 | 6/6 | 6/6 | 6/6 | **2/3** | 3/3 | 3/3 | 0.963 | 97.9 | 4.58 | 0 | **Q8**,Q10-12 | 2.1 |
| E4-short | 프롬프트 short | 6/6 | 6/6 | 6/6 | 3/3 | 3/3 | **2/3** | 0.963 | 96.3 | 4.67 | 0 | Q10-12 | 1.8 |
| E4-strict | 프롬프트 strictCite | 6/6 | 6/6 | 6/6 | 2/3 | 3/3 | 3/3 | 0.963 | 99.2 | 4.75 | 0 | Q10-12 | 3.1 |
| E5-gen0.8b | 생성 엔진 qwen3.5:0.8b(판정은 4b 유지) | 6/6 | 6/6 | 5/6 | **1/3** | **2/3** | **1/3** | 0.963 | 81.7 | 5.00 | 0 | Q10-12 | 1.5 |
| **colab-base** | **배포 구성:** Colab vLLM Qwen3.5-4B-AWQ(생성·판정), 기본 설정 | 6/6 | 6/6 | 6/6 | 3/3 | 3/3 | 3/3 | 0.963 | 98.3 | 4.67 | 1 | Q10-12 | 4.4 |

결과 JSON은 `eval/results/<label>-<시각>.json`에 있습니다.

### 결과: 문서 확장 후 (v2, 64청크 · 19문항)

기본 설정(concat, k10+BM25 5, 0.72, base). docs-v2 행들은 로컬 Ollama `qwen3.5:4b` + `embeddinggemma-2:270m`, **colab-v2**는 배포 구성(Colab vLLM `cyankiwi/Qwen3.5-4B-AWQ-4bit`, ngrok 경유)으로 rule5b 프롬프트와 답변 1536·판정 600토큰 상한을 적용해 실행했습니다.

| label | in cited | in 인용유효 | in grounded+유효 | edge 부분답변 | out refusal | out 인용없음 | Recall@k | 평균 score | 평균 fluency | 판정불일치 | 약한근거 | 평균 생성(s) |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| docs-v2 | 9/10 | 10/10 | 10/10 | **2/4** (사람 기준 3/4) | 5/5 | 5/5 | 0.917 | 97.9 | 4.68 | 1 | Q10-12, Q18 | 2.8 |
| docs-v2-rule5 | 9/10 | 10/10 | **9/10** | **2/4** | 5/5 | 5/5 | 0.917 | 94.7 | 4.68 | 2 | Q10-12, Q18 | 2.5 |
| **docs-v2-rule5b** | **10/10** | 10/10 | 10/10 | **3/4** | 5/5 | 5/5 | 0.917 | 98.4 | 4.89 | **0** | Q10-12, Q18 | 2.2 |
| **colab-v2** | 10/10 | 10/10 | 10/10 | 3/4 (사람 기준 2/4) | 5/5 | 5/5 | 0.917 | 93.4 | 4.89 | **0** | Q10-12, Q18 | 6.9 |

- docs-v2: 문서 확장 직후 기준선
- docs-v2-rule5: 규칙 5(Blender)를 "(가) DCC 무관 내용은 답하고 (나) Blender 안 설정은 자료에 없다고"의 두 부분 구조로 재작성 → **기각.** Blender와 무관한 Q5 답변에까지 (가)/(나) 머리말이 그대로 나왔고, Q17은 규칙 문장을 답변으로 되풀이(F10과 같은 유형), Q8은 인용 0개로 거절했습니다. 구조화된 규칙은 4B 모델이 답변 형식으로 베껴 씁니다.
- docs-v2-rule5b: 원래 규칙 5에 한 문장만 추가("단, 언리얼 쪽 임포트 절차·임포트 옵션처럼 DCC와 무관한 내용이 자료에 있으면 규칙 4에 따라 그 부분은 ID와 함께 답합니다") → **채택.** Q8이 인용 5개의 부분 답변으로 돌아왔고 판정불일치가 0이 됐습니다. 같은 수정에서 시스템 프롬프트의 자료 설명도 "두 문서"에서 6개 문서로 바로잡았습니다(문서 확장 때 빠뜨린 부분).
- colab-v2 (배포 구성 최종 확인):
  - **자료 안 10/10, 범위 밖 5/5, 판정불일치 0.** 새 페이지 질문 4개도 Colab에서 모두 정확히 답했습니다.
  - **Q17(Blender 셰이프 키)이 Colab에서는 부분 답변이 됐습니다.** "Blender 설정은 자료에 없다"고 밝힌 뒤 모프 타깃 임포트 옵션[IMP-004]과 Maya 절차를 인용했습니다. 로컬 4B에서는 같은 프롬프트로도 거절했으니, F13은 생성 엔진에 따라 결과가 갈립니다.
  - **Q7은 반복 루프에 빠졌습니다.** 질문은 익스포트인데 검색된 임포트 옵션 청크를 `[ID | 섹션]` 머리말째 그대로 옮겨 적다가 1536토큰 상한에서 잘렸습니다(3,009자, 34초). 판정 score 0 → F16. 지표는 "거절 아님 + 유효 인용"이라 부분 답변으로 세어졌지만, 사람 기준으로는 실패라 경계는 2/4입니다.
  - Q9는 내용은 맞지만 `[ID]`를 하나도 달지 않았습니다 → F17.
  - 평균 생성 6.9초(Q7의 34초 포함, 빼면 약 5.4초). 로컬보다 느린 것은 T4와 ngrok 왕복 때문입니다.

- **새 페이지 질문 4개(Q13~16)는 모두 기대 근거를 1~4위로 찾고 정확히 답했습니다.** 노멀 임포트 메서드[IMP-005], Maya 모프 타깃 익스포트 옵션[MOR-006], 샘플 레이트[IMP-009]는 각각 해당 청크 하나로 답했고, LOD 자동 생성(Q15)은 전제 조건부터 생성 절차까지 7개를 인용했습니다.
- **v1 12문항은 그대로 통과:** 자료 안 6/6, 범위 밖 3/3. 청크가 24→64개로 늘어도 기존 질문의 1위 청크는 바뀌지 않았습니다. Recall@k가 0.963→0.917로 내려간 것은 경계 질문의 기대 근거가 비슷한 새 청크에 밀려 검색 결과 밖으로 나갔기 때문입니다. Q7은 SKM-003(FBX 2020.2)이 IMP 청크들에 밀렸고, Q8은 SKM-007(피벗)·SKM-008(트라이앵글화)이 IMP-013·OVR 청크에 밀렸습니다. 둘 다 새 청크(같은 FBX 2020.2 문장이 있는 OVR-002 등)를 인용해 답은 했지만, Blender 사용자에게 필요한 공통 규칙(피벗·트라이앵글화)이 Q8 답변에서 빠졌습니다. 청크가 늘수록 "공통 규칙" 청크가 묻히는 문제라, `dcc` 메타데이터로 공통 청크를 끌어올리는 검색 개선이 다음 과제입니다.
- **인접 주제 범위 밖(Q18·Q19)도 거절했습니다.** Q19는 1위 0.751로 약한 근거 경고가 붙지 않았지만 "자료에 없습니다"라고 답했습니다.
- in cited 9/10의 1건(Q4)은 `[SKM-008]`을 두 번 달았는데 판정이 cited=false로 본 판정 오류입니다(인용 유효성은 코드 검사로 10/10).
- 경계 질문의 남은 실패는 F13·F14를 보세요.

### 해석

- **하이브리드 검색이 경계 질문을 살립니다(E1, E2).** BM25를 빼면 Recall@k가 0.963에서 0.907로 떨어집니다. Q7(필수 익스포트 옵션)은 기대 근거 SKM-003을 못 찾고 거절했습니다. k를 5로 줄이면 Recall@k 0.870이고, Q8(Blender)에서 공통 규칙 청크가 빠져 "자료에 없음"으로만 답했습니다. RRF는 경계 3/3을 지켰지만 Recall@k가 0.907로 내려갔습니다(합친 순위 상위 n개로 자르면서 BM25 전용 후보 일부가 빠짐). 평균 생성 시간도 3.8초로 가장 길었습니다. **기본값 concat + k10 + BM25 5를 유지합니다.**
- **임계값은 0.72가 맞습니다(E3).** 0.76이면 Q8(1위 0.758)이 약한 근거로 표시됩니다. 약한 근거 안내 문구를 받은 모델이 공통 규칙까지 버리고 통째로 거절했습니다. 0.68은 범위 밖 최고값(0.678)과 0.002 차이라 여유가 없습니다. E3-th068의 in cited 5/6은 임계값과 무관합니다. 자료 안 질문은 모두 0.758 이상이라 두 설정에서 프롬프트가 같고, Q1이 인용 없이 답한 것은 temperature 0.3에서 생긴 실행 간 편차입니다. 1회 실행이라 ±1문항 차이는 노이즈로 봅니다.
- **프롬프트(E4):** short는 Q12 거절 답변에 `[SKM-016 | …]`를 붙였습니다. 거절에 인용을 다는 위반입니다. strictCite는 Q8에서 7개를 인용하고도 판정이 refusal=true로 분류했습니다. 판정 모델이 "Blender는 답할 수 없다"는 첫 문장만 보고 거절로 본 오판정이고, 답변 자체는 부분 답변입니다. **base를 유지합니다.**
- **엔진 비교(E5):** 0.8b는 빠르지만(1.5초) 결과가 나쁩니다. 경계 질문 1/3, 범위 밖 인용없음 1/3이고, Q12(컨트롤 릭)에 인용 9개를 달았으며 Q11(나이아가라)에 답을 지어냈습니다. fluency는 5.00으로 가장 높아서, **문장 배지와 근거 배지를 나눠 보여 줘야 하는 이유**가 그대로 드러납니다.
- **배포 구성(colab-base) vs 로컬(judgefix):**

  | 항목 | 로컬 Ollama | Colab vLLM | 비고 |
  |---|---|---|---|
  | 목표 지표 | 모두 충족 | 모두 충족 | 자료 안 6/6, 경계 3/3, 범위 밖 3/3. 검색 단계가 같아 Recall@k·1위 점수도 동일 |
  | 평균 생성 시간 | 2.6초 | 4.4초 | T4와 ngrok 왕복 때문. 판정까지 합치면 질문당 30~40초 |
  | 인용 수 | 여러 단계에 각각 `[ID]` | 단계가 많아도 `[ID]` 1개 (Q1) | 인용 밀도가 낮음 |

  행동에서 다른 점이 두 가지 있습니다.
  - **Q8:** 프롬프트 규칙 문장("Blender 전용 메뉴나 익스포터 설정은 자료에 없으므로 지어내지 말고…")을 답변에 그대로 옮겼습니다. 판정은 noHalluc=false, fluency 3을 주면서 score 85를 줘서 판정 내부 불일치 1건이 생겼습니다 → F10
  - **거절(Q10~12):** 규칙 7의 정해진 두 줄 대신 "이 부분은 자료에 없습니다"만 출력했고, Q10은 이 문장을 두 번 반복했습니다. 거절 자체와 인용 없음은 지켰습니다 → F11

  **결론:** 같은 Qwen3.5-4B라도 양자화(AWQ)와 서빙 엔진이 바뀌면 프롬프트를 따르는 정도가 달라집니다. 그래서 개발은 로컬에서 하더라도 **최종 확인은 배포 구성에서 다시 해야 합니다.**

### 실패 분석

| # | 상황 | 무엇이 틀렸나 | 원인 | 조치 / 상태 |
|---|---|---|---|---|
| F1 | base 판정 | 정확한 답 7개에 noHalluc=false인데 score 95~100. 코멘트는 "정확히 인용" | "지어내지 않았는가"의 이중 부정을 4B 판정 모델이 반대로 읽음 | 정의를 "근거에 없는 사실이 없으면 true(true가 좋은 값)"로 바꿈 → 불일치 7 → 1 **해결** |
| F2 | Q1 (judgefix, UI A2) | SKM-013의 "LOD 그룹" 절차를 "다수의 스켈레탈 메시를 단일 FBX로 익스포트" 절차로 설명 | 청크의 "멀티 파트 스켈레탈 메시" 문장을 모델이 일반화함 | 판정이 noHalluc=false로 잡았으나 score 100 → "판정 내부 불일치" 배지로 사용자에게 노출. 생성 쪽은 **미해결** |
| F3 | E3-th076 Q8 | 약한 근거 경고 문구가 붙자 공통 규칙까지 버리고 전부 거절 | 약한 근거 안내가 거절 쪽으로 너무 강하게 작동 | 임계값 0.72 유지로 회피. 문구 완화는 다음 과제 |
| F4 | E1-vector Q7 | 필수 옵션 질문을 거절 | 벡터만으로 SKM-003을 못 찾음 | 하이브리드(BM25 추가)로 해결 |
| F5 | E4-strict Q8 | 인용 7개가 있는 부분 답변을 판정이 refusal=true로 분류 | 첫 문장의 "답변할 수 없습니다"에 판정이 끌려감 | 판정 오류. 사람 피드백 비교로 확인할 사례 |
| F6 | E4-short Q12, E5 Q12 | 거절 답변에 `[ID]`를 붙임 | 프롬프트 규칙 7(거절은 정확히 2줄) 미준수 | 지표 "out 인용없음"으로 검출 |
| F7 | 0.8b (개발 중) | Blender 메뉴 경로를 지어내고 없는 `[ID]`를 인용, 프롬프트 지시문을 그대로 출력 | 모델 용량 부족 | 인용 유효성 검사(코드)가 가짜 ID를 빨간 표시로 잡음. 기본 모델을 4B로 |
| F8 | 답변 전반 | "메시"를 "메시지"로 씀(Q1 등) | 4B 모델의 한국어 토큰화 습관 | 판정 fluency가 잡지 못함(5점). 사람 피드백 대상 |
| F9 | 중지 후 판정 (UI) | 부분 답변 판정에서 fluency 0 → 형식 오류로 "판정 실패" | 판정 모델이 1~5 범위를 지키지 않음 | 엄격 검증을 유지하고 실패 배지와 재판정으로 처리(A8 근거) |
| F10 | colab-base Q8 | 시스템 프롬프트 규칙 문장을 답변 첫 줄에 그대로 출력 | AWQ 모델이 규칙 문장을 지시가 아니라 답변 내용으로 받아들임 | 판정이 noHalluc=false·fluency 3으로 잡아 "판정 내부 불일치" 배지로 노출. 규칙을 "~하라" 지시형으로 고치는 것은 다음 과제 |
| F11 | colab-base Q10~12 | 거절 형식(정해진 두 줄) 미준수, Q10은 같은 문장 반복 | 규칙 7을 엔진에 따라 다르게 따름 | 거절·인용 없음은 지켜 지표는 통과. 형식 검사는 지표에 없음 → 거절 문구 일치 검사를 코드로 추가하는 것이 다음 과제 |
| F12 | 평가 스크립트 | 결과 JSON에 게이트웨이 키가 평문으로 저장됨 | `summary.gen`에 key 필드를 그대로 기록 | 키 필드 저장을 없애고 기존 결과 14개에서 삭제 **해결** |
| F13 | docs-v2 Q17 (Blender 셰이프 키) | 검색 5위에 모프 타깃 임포트 절차[MOR-007]가 있는데도 "Blender 내용은 자료에 없다"며 통째로 거절 | 프롬프트의 Blender 규칙(전용 설정은 지어내지 말 것)이 공통 임포트 절차까지 막음. F3과 같은 "거절 쪽 과잉" | **일부 해결.** 규칙 5에 "DCC 무관 내용은 규칙 4대로 답한다"를 추가(rule5b)해 Q8은 부분 답변으로 회복. Q17은 여전히 한 줄 거절 — 질문 전체가 Blender 기능(셰이프 키)이라 모델이 "답할 부분 없음"으로 판단. 이 질문에 맞춰 규칙을 더 늘리면 과적합이라 멈춤. **colab-v2(Colab vLLM)에서는 Q17도 부분 답변**(IMP-004 등 5개 인용) — 생성 엔진에 따라 결과가 다름 |
| F14 | docs-v2 Q8, rule5b Q8 (Blender) | ① 인용 3개가 있는 부분 답변을 판정이 refusal=true로 분류(docs-v2) ② 원문에 없는 연결을 덧붙임: "(예: Blender의 최신 버전)"(docs-v2), ANM-007의 "3ds Max 및 Maya 등"을 "DCC 툴(Blender 포함)"로 바꿔 씀(rule5b) | ① F5와 같은 판정 오류 ② 공통 규칙을 Blender에 연결하려는 추론. 인용 ID는 맞아 코드 검사로는 못 잡음 | 판정 noHalluc도 두 번 모두 통과시킴. **미해결** — 사람 피드백 대상이며, 인용 문장과 청크 원문을 비교하는 검사가 다음 과제 |
| F15 | docs-v2 Q15 (LOD 자동 생성) | 같은 문단[LOD-001]을 두 번 출력하고 질문과 먼 청크(SKM-004)까지 나열 | 검색 상위 10개가 모두 LOD 청크라 모델이 "전부 인용"으로 흐름 | 판정 noHalluc=false·score 95로 판정 내부 불일치 1건. 내용 오류는 없음 |
| F16 | colab-v2 Q7 (필수 익스포트 옵션) | 검색 청크를 `[ID \| 섹션]` 머리말째 복사해 나열하다 반복 루프에 빠짐. 첫 시도에서는 상한이 없어 4분 넘게 생성이 멈추지 않았고(vLLM 로그: 요청 1개가 초당 약 30토큰으로 계속 생성), 토큰이 계속 와서 유휴 시간 제한도 작동하지 않음 | 4B AWQ 모델의 반복 생성 + 답변 길이 상한 없음(vLLM max-model-len 100k) | 답변 `max_tokens` 1536·판정 600 상한 추가. 잘리면 화면 경고와 결과의 `finishReason=length`로 드러남. 루프 자체는 **미해결**(반복 억제 옵션은 다음 과제) |
| F17 | colab-v2 Q9 (다중 애니메이션 + 모프 타깃) | 내용은 맞지만 `[ID]` 인용이 0개 | 인용 규칙(규칙 2) 미준수 | 코드 검사(인용 0개)와 판정 코멘트가 함께 잡음. 경계 지표에서 제외됨 |

### 자동 판정과 사람 판단

- 사람 피드백(👍/👎+코멘트)은 기록과 함께 저장되고, "기록 내보내기"로 JSON을 받을 수 있습니다.
- 다음 경우 "사람↔자동 불일치"를 표시합니다:
  - 👎인데 score ≥ 80
  - 👍인데 grounded=false
  - 👍인데 score < 50
- UI 테스트에서 F2 답변에 👎+"LOD와 다중 메시 혼동"을 남기자 불일치 배지가 떴습니다. 판정 점수만 봤다면 놓쳤을 오류입니다.
- 정리: 4B 판정은 **인용 유무·거절 여부는 대체로 맞히지만**, 다음 둘에는 약합니다(F1·F2·F5·F14). 그래서 score 하나보다 개별 필드, 코드 검사, 사람 피드백을 함께 봐야 합니다.
  - 미묘한 사실 왜곡을 점수에 반영하는 일
  - 부분 답변과 거절을 구분하는 일

## 수용 기준 확인 (로컬: 게이트웨이 + Ollama qwen3.5:4b)

Colab 구성(vLLM + 게이트웨이 + ngrok)은 2026-12-03에 두 가지로 확인했습니다.
- Colab 노트북 ⑦: 모델 목록, 임베딩 768, 답변, 틀린 키 401 통과
- Chrome에서 Colab 프로필로 질문해 답변 정상
- 평가 12문항은 위 colab-base 행 참조
- 문서 확장 후 19문항은 colab-v2 행 참조(자료 안 10/10, 범위 밖 5/5, 경계 사람 기준 2/4)

배포 사이트(https://benjy89a.github.io/rag-chatbot/)는 2026-12-03에 **로컬 프로필**로 확인했습니다.
- `OLLAMA_ORIGINS=https://benjy89a.github.io` 설정 후 Ollama CORS 사전 요청이 204와 허용 출처 헤더로 응답(설정 전에는 403)
- 배포 페이지에서 로컬 Ollama(qwen3.5:4b + embeddinggemma-2:270m)에 연결하고 질문해 답변 정상(사용자 확인)

| ID | 항목 | 결과 |
|---|---|---|
| A1 | 소개 화면(대상·자료·출처 확인법·범위 밖 처리·두 배지 설명) | 확인 |
| A2 | 필수 익스포트 옵션 질문 → `[ID]` 스트리밍 | `[SKM-010]` `[SKM-013]` `[ANM-004]`, 칩 3개, 인용 유효 3/3 |
| A4·A5 | 경계 질문 부분 답변 | 평가 결과 표 참조 |
| A6·A7 | 날씨·나이아가라 → 거절, 칩 0, 약한 근거 경고 | refusal=true, 0.554 / 0.678 경고 |
| A8 | 판정 실패 시 답변 유지 | 판정 모델을 없는 이름으로 → "판정 실패 · notfound" 배지, 답변·인용 유지, 재판정 버튼 |
| A9 | 칩 → 청크·점수·원문 링크(앵커) | 확인 |
| A10 | 검색 패널(순위·방식·점수·섹션) | 확인 |
| A11 | 연결 실패 배너·재시도 | 잘못된 포트 → "연결 실패", 재시도 버튼 |
| A12 | 401 배너 | "인증 오류 (401) · invalid gateway key" |
| A13 | 중지 | 확인(위 메모) |
| A14 | 👎+코멘트 → 사람↔자동 불일치 표시 | 확인 |
| A15 | 검색 결과에 없는 `[ID]` 표시 | `extractCitations`가 `SKM-099` 등을 invalid로 분류, 빨간 표시 |
