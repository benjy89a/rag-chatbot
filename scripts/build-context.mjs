// 컨텍스트 검색(Contextual Retrieval): 청크마다 "문서 전체에서 이 조각이 무엇에 관한 부분인지" 문맥 문장을 만든다.
//   web/data/chunks.json → web/data/chunks-ctx.json (각 청크에 context 필드 추가, 본문은 그대로)
//   이어서: node scripts/embed-docs.mjs --in chunks-ctx.json --out docs-ctx.json
// 생성은 로컬 Ollama 네이티브 API(/api/chat)를 쓴다. OpenAI 호환 경로는 num_ctx를 못 넘겨
// 긴 페이지(IMP 6,435자)가 잘릴 수 있기 때문이다.
//   OLLAMA_HOST=http://127.0.0.1:11434  CTX_MODEL=qwen3.5:4b  node scripts/build-context.mjs [--only SKM-003,SKM-007]
import { readFile, writeFile } from "node:fs/promises";
import { pageTitle } from "../web/js/pages.js";

const host = (process.env.OLLAMA_HOST || "http://127.0.0.1:11434").replace(/\/$/, "");
const model = process.env.CTX_MODEL || "qwen3.5:4b";
const argv = process.argv.slice(2);
const onlyArg = argv.indexOf("--only");
const only = onlyArg >= 0 ? argv[onlyArg + 1].split(",") : null;

const chunks = JSON.parse(await readFile(new URL("../web/data/chunks.json", import.meta.url), "utf8"));
const outUrl = new URL("../web/data/chunks-ctx.json", import.meta.url);
// --only로 일부만 다시 만들 때는 기존 결과를 이어 쓴다.
const prev = only ? Object.fromEntries(JSON.parse(await readFile(outUrl, "utf8")).map((c) => [c.id, c.context])) : {};

const pageText = (key) => chunks.filter((c) => c.page === key).map((c) => `## ${c.section}\n${c.text}`).join("\n\n");

const SYSTEM = [
  "당신은 검색 색인을 돕는 도우미입니다.",
  "주어진 [문서] 안에서 [조각]이 어떤 위치와 역할을 갖는지 설명하는 짧은 문맥을 한국어로 씁니다.",
  "규칙:",
  "- 2~3문장, 200자 이내.",
  "- 문서 이름과, 이 조각이 다루는 대상(예: Maya 익스포트, 언리얼 임포트 옵션, LOD, 모프 타깃, 애니메이션)을 밝힙니다.",
  "- 이 조각의 내용이 특정 DCC(Maya 등)에만 해당하는지, DCC와 무관한 공통 규칙(언리얼 쪽 임포트 절차·옵션 등)인지 밝힙니다.",
  "- [문서]에 없는 사실, 옵션 이름, 수치, 다른 툴 이름을 덧붙이지 않습니다.",
  "- 조각 본문을 다시 요약하거나 옮겨 적지 말고, 문맥만 씁니다. 머리말이나 따옴표 없이 문장만 출력합니다.",
].join("\n");

async function makeContext(c) {
  const user = `[문서: ${pageTitle(c.page)}]\n${pageText(c.page)}\n\n[조각: ${c.section}]\n${c.text}`;
  const t0 = Date.now();
  const res = await fetch(`${host}/api/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model, stream: false, think: false,
      options: { temperature: 0, num_ctx: 16384, num_predict: 300 },
      messages: [{ role: "system", content: SYSTEM }, { role: "user", content: user }],
    }),
  });
  if (!res.ok) throw new Error(`${c.id}: HTTP ${res.status} ${await res.text()}`);
  const j = await res.json();
  const text = (j.message?.content || "").trim().replace(/\s*\n+\s*/g, " ");
  return { text, ms: Date.now() - t0, promptTokens: j.prompt_eval_count };
}

const out = [];
for (const c of chunks) {
  if (only && !only.includes(c.id)) { out.push({ ...c, context: prev[c.id] }); continue; }
  const { text, ms, promptTokens } = await makeContext(c);
  if (!text) throw new Error(`${c.id}: 빈 문맥`);
  out.push({ ...c, context: text });
  console.log(`${c.id} (${(ms / 1000).toFixed(1)}s, 입력 ${promptTokens}토큰, ${text.length}자) ${text}`);
}
await writeFile(outUrl, JSON.stringify(out, null, 2));
console.log(`\n저장: web/data/chunks-ctx.json (${out.length}개, 모델 ${model})`);
