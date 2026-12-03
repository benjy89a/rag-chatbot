// web/data/chunks-ctx.json → web/data/docs.json (청크마다 768차원 vector)
// 배포 docs.json은 컨텍스트 검색용 문맥이 붙은 chunks-ctx.json으로 만든다(eval/CONTEXTUAL.md).
// 순서: chunks.json 수정 → build-context.mjs → fix-context.mjs → 이 스크립트
// 브라우저와 같은 접두어 규칙(web/js/embed.js)을 사용한다.
import { readFile, writeFile } from "node:fs/promises";
import { EMBED_MODEL, EMBED_DIM, QUERY_PREFIX, DOC_TEMPLATE, docInput, embedTexts, checkVector, l2norm } from "../web/js/embed.js";
import { gatewayEnv } from "./_env.mjs";

const { base, key } = gatewayEnv();
// --in/--out으로 다른 청크 파일(예: chunks-ctx.json → docs-ctx.json)을 임베딩할 수 있다. EMBED_MODEL로 Ollama 모델명 지정.
const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const chunksPath = new URL(`../web/data/${arg("in", "chunks-ctx.json")}`, import.meta.url);
const outName = arg("out", "docs.json");
const outPath = new URL(`../web/data/${outName}`, import.meta.url);
const embedModel = process.env.EMBED_MODEL || EMBED_MODEL;

const chunks = JSON.parse(await readFile(chunksPath, "utf8"));
console.log(`청크 ${chunks.length}개 임베딩 → ${base}/embeddings`);

const ids = new Set();
for (const c of chunks) {
  if (ids.has(c.id)) throw new Error(`중복 ID ${c.id}`);
  ids.add(c.id);
  for (const f of ["id", "page", "section", "dcc", "text", "url", "checkedAt"]) if (!c[f]) throw new Error(`${c.id}: ${f} 누락`);
  if (c.text.length < 120) console.warn(`경고: ${c.id} text ${c.text.length}자 (< 120)`);
}

const out = [];
const BATCH = 8;
let gw = null;
for (let i = 0; i < chunks.length; i += BATCH) {
  const batch = chunks.slice(i, i + BATCH);
  const { vectors, ms, gateway } = await embedTexts({ base, key, inputs: batch.map(docInput), timeoutMs: 300000, model: embedModel });
  gw = gateway;
  batch.forEach((c, j) => out.push({ ...c, vector: vectors[j].map((x) => Number(x.toFixed(7))) }));
  console.log(`  ${i + batch.length}/${chunks.length}  (${ms}ms)`);
}

let bad = 0;
for (const c of out) {
  const err = checkVector(c.vector, EMBED_DIM);
  if (err) { console.error(`  ✗ ${c.id}: ${err}`); bad++; }
}
const norms = out.map((c) => l2norm(c.vector));
console.log(`검사: ${out.length}개 중 실패 ${bad} · L2 길이 범위 ${Math.min(...norms).toFixed(5)}~${Math.max(...norms).toFixed(5)}`);
if (bad) process.exit(1);

const doc = {
  meta: {
    model: EMBED_MODEL, servedModel: embedModel, dim: EMBED_DIM, normalized: true,
    docTemplate: DOC_TEMPLATE, contextual: out.some((c) => c.context), queryPrefix: QUERY_PREFIX,
    device: gw?.device || null, dtype: gw?.dtype || null,
    createdAt: new Date().toISOString(), count: out.length,
  },
  chunks: out,
};
await writeFile(outPath, JSON.stringify(doc));
console.log(`저장: web/data/${outName} (${(JSON.stringify(doc).length / 1024).toFixed(0)}KB)`);
