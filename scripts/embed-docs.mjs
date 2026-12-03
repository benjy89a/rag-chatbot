// web/data/chunks.json → web/data/docs.json (청크마다 768차원 vector)
// 브라우저와 같은 접두어 규칙(web/js/embed.js)을 사용한다.
import { readFile, writeFile } from "node:fs/promises";
import { EMBED_MODEL, EMBED_DIM, QUERY_PREFIX, DOC_TEMPLATE, docInput, embedTexts, checkVector, l2norm } from "../web/js/embed.js";
import { gatewayEnv } from "./_env.mjs";

const { base, key } = gatewayEnv();
const chunksPath = new URL("../web/data/chunks.json", import.meta.url);
const outPath = new URL("../web/data/docs.json", import.meta.url);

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
  const { vectors, ms, gateway } = await embedTexts({ base, key, inputs: batch.map(docInput), timeoutMs: 300000 });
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
    model: EMBED_MODEL, dim: EMBED_DIM, normalized: true,
    docTemplate: DOC_TEMPLATE, queryPrefix: QUERY_PREFIX,
    device: gw?.device || null, dtype: gw?.dtype || null,
    createdAt: new Date().toISOString(), count: out.length,
  },
  chunks: out,
};
await writeFile(outPath, JSON.stringify(doc));
console.log(`저장: web/data/docs.json (${(JSON.stringify(doc).length / 1024).toFixed(0)}KB)`);
