// 질문별 상위 청크와 점수를 출력한다.
//   node scripts/check-retrieval.mjs "질문1" "질문2"            벡터 상위 10 (+11위)
//   node scripts/check-retrieval.mjs --hybrid "질문"             하이브리드(벡터10 + BM25 5)
//   node scripts/check-retrieval.mjs --fusion rrf --k 5 "질문"   결합 방식·k 변경
//   node scripts/check-retrieval.mjs --compare "질문"            web/question-vector.json(브라우저 벡터)과 코사인 비교
import { readFile } from "node:fs/promises";
import { embedQuery } from "../web/js/embed.js";
import { buildBm25Index, hybridSearch, dot } from "../web/js/search.js";
import { gatewayEnv } from "./_env.mjs";

const args = process.argv.slice(2);
const opt = { hybrid: false, compare: false, fusion: null, k: 10 };
const questions = [];
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === "--hybrid") opt.hybrid = true;
  else if (a === "--compare") opt.compare = true;
  else if (a === "--fusion") opt.fusion = args[++i];
  else if (a === "--k") opt.k = args[++i] === "all" ? "all" : Number(args[i]);
  else questions.push(a);
}
if (!questions.length) { console.error("질문을 1개 이상 넣으세요."); process.exit(2); }

const { base, key } = gatewayEnv();
const { chunks: docs, meta } = JSON.parse(await readFile(new URL("../web/data/docs.json", import.meta.url), "utf8"));
const bm25Index = buildBm25Index(docs);
console.log(`벡터스토어: ${docs.length}개 · ${meta.model} · ${meta.dim}차원 · ${meta.createdAt}\n`);

for (const q of questions) {
  const { vector, ms } = await embedQuery({ base, key, question: q, model: process.env.EMBED_MODEL || undefined });
  console.log(`■ ${q}   (임베딩 ${ms}ms)`);

  if (opt.compare) {
    const bv = JSON.parse(await readFile(new URL("../web/question-vector.json", import.meta.url), "utf8"));
    const cos = dot(vector, bv);
    console.log(`  브라우저 questionVector와 코사인 ${cos.toFixed(5)} ${cos >= 0.99 ? "✓" : "✗ (0.99 미만: 접두어·모델·정규화 확인)"}`);
  }

  if (opt.hybrid || opt.fusion) {
    const r = hybridSearch({ queryVector: vector, query: q, docs, bm25Index,
      settings: { fusion: opt.fusion || "concat", vectorK: opt.k } });
    console.log(`  fusion=${r.settings.fusion} · 1위 코사인 ${r.top1Cosine.toFixed(4)}${r.weak ? " ⚠ 약한 근거" : ""} · BM25 토큰 [${r.queryTokens.join(", ")}]`);
    for (const it of r.results) {
      console.log(`  #${String(it.rank).padStart(2)} ${it.chunk.id} ${it.method.padEnd(6)} ${it.score.toFixed(4)}  cos=${it.cosine?.toFixed(4) ?? "-"}  ${it.chunk.section}`);
    }
    const ids = r.results.map((x) => x.chunk.id);
    if (new Set(ids).size !== ids.length) console.log("  ✗ 중복 청크가 있습니다");
  } else {
    const ranked = docs.map((d) => ({ d, s: dot(vector, d.vector) })).sort((a, b) => b.s - a.s);
    const k = opt.k === "all" ? ranked.length : opt.k;
    ranked.slice(0, k).forEach((x, i) => console.log(`  #${String(i + 1).padStart(2)} ${x.d.id} ${x.s.toFixed(4)}  ${x.d.section}`));
    if (ranked[k]) console.log(`  (11위) ${ranked[k].d.id} ${ranked[k].s.toFixed(4)}`);
  }
  console.log();
}
