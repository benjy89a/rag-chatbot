// 두 벡터스토어의 검색만 비교한다(생성·판정 없음). 평가 19문항의 질문 벡터는 한 번만 만든다.
//   GATEWAY_BASE=http://127.0.0.1:11434/v1 EMBED_MODEL=embeddinggemma-2:270m node scripts/compare-docs.mjs docs.json docs-ctx.json
// 출력: 질문별 기대 근거 순위·재현율·1위 코사인, 그리고 약한 근거 임계값을 정할 때 보는 두 분포(자료 안·경계 최저 / 범위 밖 최고).
import { readFile } from "node:fs/promises";
import { embedQuery } from "../web/js/embed.js";
import { buildBm25Index, hybridSearch, DEFAULT_SEARCH } from "../web/js/search.js";
import { gatewayEnv } from "./_env.mjs";

const [aName = "docs.json", bName = "docs-ctx.json"] = process.argv.slice(2);
const { base, key } = gatewayEnv();
const load = async (n) => {
  const { chunks } = JSON.parse(await readFile(new URL(`../web/data/${n}`, import.meta.url), "utf8"));
  return { name: n, docs: chunks, bm25: buildBm25Index(chunks) };
};
const stores = [await load(aName), await load(bName)];
const questions = JSON.parse(await readFile(new URL("../eval/questions.json", import.meta.url), "utf8"));

const stat = stores.map(() => ({ recall: [], inMin: 1, outMax: 0, outMaxQ: "" }));
console.log(`| Q | 유형 | 기대 근거 | ${stores.map((s) => `${s.name} 순위 / 1위 코사인`).join(" | ")} |`);
console.log(`|---|---|---|${stores.map(() => "---").join("|")}|`);
for (const q of questions) {
  const { vector } = await embedQuery({ base, key, question: q.question, model: process.env.EMBED_MODEL || undefined });
  const cells = stores.map((s, si) => {
    const r = hybridSearch({ queryVector: vector, query: q.question, docs: s.docs, bm25Index: s.bm25, settings: DEFAULT_SEARCH });
    const ids = r.results.map((x) => x.chunk.id);
    const ranks = q.expectIds.map((id) => (ids.includes(id) ? ids.indexOf(id) + 1 : "✗"));
    if (q.expectIds.length) stat[si].recall.push(ranks.filter((x) => x !== "✗").length / q.expectIds.length);
    if (q.type === "out") { if (r.top1Cosine > stat[si].outMax) { stat[si].outMax = r.top1Cosine; stat[si].outMaxQ = q.qid; } }
    else stat[si].inMin = Math.min(stat[si].inMin, r.top1Cosine);
    return `${ranks.join(",") || "-"} / ${r.top1Cosine.toFixed(3)}${r.weak ? "⚠" : ""}`;
  });
  console.log(`| ${q.qid} | ${q.type} | ${q.expectIds.join(",") || "-"} | ${cells.join(" | ")} |`);
}
console.log("");
stores.forEach((s, i) => {
  const t = stat[i];
  const rec = t.recall.reduce((a, b) => a + b, 0) / t.recall.length;
  console.log(`${s.name}: 재현율 ${rec.toFixed(3)} · 자료 안·경계 1위 최저 ${t.inMin.toFixed(3)} · 범위 밖 1위 최고 ${t.outMax.toFixed(3)}(${t.outMaxQ}) · 간격 ${(t.inMin - t.outMax).toFixed(3)}`);
});
