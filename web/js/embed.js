// 임베딩 공용 모듈 (브라우저·Node 공용). 접두어 규칙은 이 파일 한 곳에서만 정의한다.
// 출처: google/embeddinggemma-2 모델 카드 (Task Instruction Prefixes, 2026-12-03 확인)
import { request, normalizeBase, ApiError } from "./api.js";

export const EMBED_MODEL = "google/embeddinggemma-2";
export const EMBED_DIM = 768;
export const QUERY_PREFIX = "task: search result | query: ";
export const DOC_TEMPLATE = "title: {section} | text: {text}";

export function queryInput(question) {
  return `${QUERY_PREFIX}${question.trim()}`;
}

// chunk.context(컨텍스트 검색용 문맥 문장, scripts/build-context.mjs)가 있으면 본문 앞에 붙여 임베딩한다.
export function docInput(chunk) {
  const text = chunk.context ? `${chunk.context}\n${chunk.text}` : chunk.text;
  return DOC_TEMPLATE.replace("{section}", chunk.section || "none").replace("{text}", text);
}

export function l2norm(v) {
  let s = 0;
  for (const x of v) s += x * x;
  return Math.sqrt(s);
}

export function checkVector(v, dim = EMBED_DIM) {
  if (!Array.isArray(v) || v.length !== dim) return `차원 ${v?.length} ≠ ${dim}`;
  if (!v.every(Number.isFinite)) return "유한하지 않은 값 포함";
  const n = l2norm(v);
  if (Math.abs(n - 1) > 1e-3) return `L2 길이 ${n.toFixed(4)}`;
  return null;
}

/**
 * 같은 embeddinggemma-2를 서버마다 다른 이름으로 부른다.
 *  - 게이트웨이(HF sentence-transformers): google/embeddinggemma-2
 *  - Ollama: embeddinggemma-2:270m (Q8_0, 768차원). HF 벡터와 같은 문장 코사인 ≥ 0.9997, 평가 12문항 검색 1위 12/12 일치
 *    (scripts/compare-ollama-embed.mjs, 2026-12-03 측정)
 */
export const OLLAMA_EMBED_MODEL = "embeddinggemma-2:270m";

/** /v1/embeddings 호출(게이트웨이 또는 Ollama). 입력 문자열은 이미 접두어가 붙은 상태여야 한다. 결과는 L2 정규화해 돌려준다. */
export async function embedTexts({ base, key, inputs, signal, timeoutMs = 120000, model = EMBED_MODEL }) {
  const t0 = Date.now();
  const res = await request(`${normalizeBase(base)}/embeddings`, {
    method: "POST", key, signal, timeoutMs,
    body: { model, input: inputs },
  });
  const j = await res.json().catch(() => null);
  if (!j || !Array.isArray(j.data)) throw new ApiError("protocol", "임베딩 응답 형식이 올바르지 않습니다.");
  const vectors = j.data.sort((a, b) => a.index - b.index).map((d) => {
    const v = d.embedding;
    const n = Array.isArray(v) ? l2norm(v) : 0;
    return n > 0 ? v.map((x) => x / n) : v; // 서버가 정규화하지 않아도 코사인 = 내적이 되도록
  });
  for (const v of vectors) {
    const err = checkVector(v);
    if (err) throw new ApiError("protocol", `임베딩 벡터 검사 실패: ${err}`);
  }
  return { vectors, model: j.model || model, ms: Date.now() - t0, gateway: j.gateway || null };
}

export async function embedQuery({ base, key, question, signal, model = EMBED_MODEL }) {
  const { vectors, ms, gateway, model: m } = await embedTexts({ base, key, inputs: [queryInput(question)], signal, model });
  return { vector: vectors[0], ms, gateway, model: m };
}
