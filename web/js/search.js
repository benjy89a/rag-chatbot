// 하이브리드 검색: 코사인(벡터) + BM25. 브라우저·Node 공용.
import { PAGE_KEYS } from "./pages.js";

export const DEFAULT_SEARCH = {
  vectorK: 10,          // 벡터 상위 k
  bm25K: 5,             // 겹치지 않는 BM25 후보 최대 개수
  fusion: "concat",     // "vector" | "concat" | "rrf"
  // 벡터 1위 코사인이 이 값보다 낮으면 약한 근거.
  // 교안 값 0.55는 embeddinggemma-2에 맞지 않음(날씨 질문 0.554). 평가 세트 측정(2026-12-03):
  // 자료 안·경계 최저 0.758, 범위 밖 최고 0.678 → 중간값 0.72. README 실험 E3 참고.
  weakThreshold: 0.72,
  pages: PAGE_KEYS,
  dcc: ["common", "maya"],
  rrfK: 60,
};

export function dot(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

// ---------- BM25 ----------
const STOPWORDS = new Set([
  "그리고", "그런데", "하지만", "어떻게", "무엇", "뭐야", "뭐가", "뭔가", "알려줘", "알려", "주세요", "해줘",
  "어떤", "있나요", "있어", "있는", "하는", "하나요", "할까", "인가요", "이야", "대해", "대한", "관련",
  "방법", "그것", "이것", "저것", "the", "and", "for", "with", "how", "what",
]);
// 조사·어미를 가볍게 떼어 낸다(길이가 2자 이상 남을 때만).
const SUFFIXES = ["에서는", "으로는", "에서", "으로", "하려면", "하는데", "할때", "하기", "하는", "해야", "할까",
  "인가요", "인가", "이란", "란", "을", "를", "이", "가", "은", "는", "에", "의", "와", "과", "로", "도", "만", "할", "해", "야", "요"];

export function tokenize(text) {
  const raw = (text || "").toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  const out = [];
  for (let t of raw) {
    for (const s of SUFFIXES) {
      if (t.length - s.length >= 2 && t.endsWith(s)) { t = t.slice(0, -s.length); break; }
    }
    if (t.length < 2 || STOPWORDS.has(t)) continue;
    out.push(t);
  }
  return out;
}

export function buildBm25Index(docs) {
  // 청크 본문만 검색(ID·section 제외). 컨텍스트 검색용 문맥(d.context)이 있으면 함께 색인한다.
  const toks = docs.map((d) => tokenize(d.context ? `${d.context} ${d.text}` : d.text));
  const avgdl = toks.reduce((s, t) => s + t.length, 0) / Math.max(1, toks.length);
  return { toks, avgdl, N: docs.length };
}

/** 질문 토큰이 본문 토큰의 일부와 일치해도 센다(부분 일치). */
export function bm25Scores(index, query, { k1 = 1.2, b = 0.75 } = {}) {
  const qt = [...new Set(tokenize(query))];
  const scores = new Array(index.N).fill(0);
  for (const q of qt) {
    const tf = index.toks.map((dt) => dt.filter((t) => t.includes(q)).length);
    const df = tf.filter((x) => x > 0).length;
    if (!df) continue;
    const idf = Math.log(1 + (index.N - df + 0.5) / (df + 0.5));
    tf.forEach((f, i) => {
      if (!f) return;
      const dl = index.toks[i].length;
      scores[i] += idf * (f * (k1 + 1)) / (f + k1 * (1 - b + b * (dl / index.avgdl)));
    });
  }
  return { scores, queryTokens: qt };
}

// ---------- 하이브리드 ----------
/**
 * docs: [{id, text, section, url, page, dcc, vector}]
 * 반환: { results:[{chunk, rank, method, score, cosine, bm25}], top1Cosine, weak, queryTokens, settings }
 */
export function hybridSearch({ queryVector, query, docs, bm25Index, settings = {} }) {
  const s = { ...DEFAULT_SEARCH, ...settings };
  const allowed = docs
    .map((d, i) => ({ d, i }))
    .filter(({ d }) => s.pages.includes(d.page) && s.dcc.includes(d.dcc));

  const cos = allowed.map(({ d, i }) => ({ i, cosine: dot(queryVector, d.vector) }))
    .sort((a, b) => b.cosine - a.cosine);
  const { scores: bmAll, queryTokens } = bm25Scores(bm25Index, query);
  const bm = allowed.map(({ i }) => ({ i, bm25: bmAll[i] }))
    .filter((x) => x.bm25 > 0)
    .sort((a, b) => b.bm25 - a.bm25);

  const cosOf = new Map(cos.map((x) => [x.i, x.cosine]));
  const bmOf = new Map(bm.map((x) => [x.i, x.bm25]));
  const top1Cosine = cos.length ? cos[0].cosine : 0;
  const vectorK = s.vectorK === "all" ? cos.length : Number(s.vectorK);

  let picked = [];
  if (s.fusion === "vector") {
    picked = cos.slice(0, vectorK).map((x) => ({ i: x.i, method: "vector", score: x.cosine }));
  } else if (s.fusion === "concat") {
    const vec = cos.slice(0, vectorK);
    const inVec = new Set(vec.map((x) => x.i));
    const extra = bm.filter((x) => !inVec.has(x.i)).slice(0, Number(s.bm25K));
    const maxExtra = extra.length ? extra[0].bm25 : 1;
    picked = [
      ...vec.map((x) => ({ i: x.i, method: "vector", score: x.cosine })),
      ...extra.map((x) => ({ i: x.i, method: "bm25", score: x.bm25 / maxExtra })),
    ];
  } else if (s.fusion === "rrf") {
    const rrf = new Map();
    cos.forEach((x, r) => rrf.set(x.i, (rrf.get(x.i) || 0) + 1 / (s.rrfK + r + 1)));
    bm.forEach((x, r) => rrf.set(x.i, (rrf.get(x.i) || 0) + 1 / (s.rrfK + r + 1)));
    const n = vectorK + Number(s.bm25K);
    picked = [...rrf.entries()].sort((a, b) => b[1] - a[1]).slice(0, n)
      .map(([i, v]) => ({ i, method: "rrf", score: v }));
  }

  const results = picked.map((p, r) => ({
    chunk: docs[p.i],
    rank: r + 1,
    method: p.method,
    score: p.score,
    cosine: cosOf.get(p.i) ?? null,
    bm25: bmOf.get(p.i) ?? null,
  }));
  return { results, top1Cosine, weak: top1Cosine < Number(s.weakThreshold), queryTokens, settings: s };
}
