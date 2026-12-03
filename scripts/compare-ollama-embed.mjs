// Ollama embeddinggemma-2 와 HF(sentence-transformers) embeddinggemma-2 벡터가 같은지 비교한다.
//   node scripts/compare-ollama-embed.mjs [ollama모델=embeddinggemma-2:270m]
// 필요: Ollama(11434), 로컬 게이트웨이(8010, HF 모델). 키가 있으면 GATEWAY_KEY.
import { readFile } from "node:fs/promises";
import { queryInput, docInput, l2norm } from "../web/js/embed.js";

const OLLAMA = "http://127.0.0.1:11434/v1";
const GATEWAY = process.env.GATEWAY_BASE || "http://127.0.0.1:8010/v1";
const model = process.argv[2] || "embeddinggemma-2:270m";

async function embed(base, m, inputs, key) {
  const res = await fetch(`${base}/embeddings`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(key ? { Authorization: `Bearer ${key}` } : {}) },
    body: JSON.stringify({ model: m, input: inputs }),
  });
  if (!res.ok) throw new Error(`${base} ${res.status} ${await res.text()}`);
  return (await res.json()).data.map((d) => d.embedding);
}
const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
const unit = (v) => { const n = l2norm(v); return v.map((x) => x / n); };

const { chunks } = JSON.parse(await readFile(new URL("../web/data/docs.json", import.meta.url), "utf8"));
const qs = JSON.parse(await readFile(new URL("../eval/questions.json", import.meta.url), "utf8"));

const qIn = qs.map((q) => queryInput(q.question));
const dIn = chunks.map((c) => docInput(c));
const t0 = Date.now();
const oQ = (await embed(OLLAMA, model, qIn)).map(unit);
const oD = (await embed(OLLAMA, model, dIn)).map(unit);
const ms = Date.now() - t0;
console.log(`Ollama ${model}: dim=${oQ[0].length}, 36개 임베딩 ${ms}ms`);
if (oQ[0].length !== chunks[0].vector.length) {
  console.log(`차원이 다릅니다 (Ollama ${oQ[0].length} vs docs.json ${chunks[0].vector.length}) → 같은 벡터 공간이 아님. 비교 중단.`);
  process.exit(0);
}
const hQ = (await embed(GATEWAY, "google/embeddinggemma-2", qIn, process.env.GATEWAY_KEY)).map(unit);

const docCos = chunks.map((c, i) => dot(c.vector, oD[i]));
const qCos = hQ.map((v, i) => dot(v, oQ[i]));
const stat = (a) => `min ${Math.min(...a).toFixed(4)} · 평균 ${(a.reduce((s, x) => s + x, 0) / a.length).toFixed(4)}`;
console.log(`같은 문서 HF↔Ollama 코사인: ${stat(docCos)}`);
console.log(`같은 질문 HF↔Ollama 코사인: ${stat(qCos)}`);

// 섞어 쓸 때(질문=Ollama, 문서=docs.json HF) 검색 순위가 HF만 쓸 때와 같은가
const rank = (qv, docsV) => docsV.map((d, i) => [i, dot(qv, d)]).sort((a, b) => b[1] - a[1]);
let same1 = 0, overlap5 = 0;
console.log("\nqid | HF 1위 (cos) | Ollama질문×HF문서 1위 (cos) | Ollama×Ollama 1위 (cos)");
qs.forEach((q, i) => {
  const hf = rank(hQ[i], chunks.map((c) => c.vector));
  const mix = rank(oQ[i], chunks.map((c) => c.vector));
  const oo = rank(oQ[i], oD);
  if (hf[0][0] === mix[0][0]) same1++;
  const top5 = new Set(hf.slice(0, 5).map((x) => x[0]));
  overlap5 += mix.slice(0, 5).filter((x) => top5.has(x[0])).length / 5;
  const f = (r) => `${chunks[r[0][0]].id} (${r[0][1].toFixed(3)})`;
  console.log(`${q.qid.padEnd(3)} | ${f(hf)} | ${f(mix)} | ${f(oo)}`);
});
console.log(`\n1위 일치(HF vs Ollama질문×HF문서): ${same1}/${qs.length}, top-5 겹침 평균 ${(overlap5 / qs.length).toFixed(2)}`);
