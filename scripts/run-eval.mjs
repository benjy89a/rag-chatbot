// 평가 세트(eval/questions.json)를 앱과 같은 파이프라인으로 일괄 실행한다.
//   GATEWAY_BASE=... GATEWAY_KEY=... LLM_MODEL=... node scripts/run-eval.mjs --label base
// 옵션: --fusion vector|concat|rrf  --k 5|10|all  --bm25 0|3|5  --threshold 0.72
//       --variant base|short|strictCite  --repeat N  --only Q10,Q11  --think on  --code-refusal  --format header|idonly|tag  --docs docs-ctx.json
// 생성 엔진만 바꾸기(E5): GEN_BASE=http://localhost:11434/v1 GEN_KEY=ollama GEN_MODEL=qwen3.5:2b
// 결과: eval/results/<label>-<시각>.json, 콘솔에 요약 표(마크다운)
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { embedQuery } from "../web/js/embed.js";
import { buildBm25Index, hybridSearch, DEFAULT_SEARCH } from "../web/js/search.js";
import { buildMessages, extractCitations, ANSWER_MAX_TOKENS, CODE_REFUSAL_ANSWER } from "../web/js/prompt.js";
import { streamChat } from "../web/js/api.js";
import { runJudge } from "../web/js/judge.js";
import { gatewayEnv } from "./_env.mjs";

const args = process.argv.slice(2);
const get = (name, d) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : d; };
const label = get("label", "run");
const settings = {
  ...DEFAULT_SEARCH,
  fusion: get("fusion", DEFAULT_SEARCH.fusion),
  vectorK: get("k", String(DEFAULT_SEARCH.vectorK)) === "all" ? "all" : Number(get("k", DEFAULT_SEARCH.vectorK)),
  bm25K: Number(get("bm25", DEFAULT_SEARCH.bm25K)),
  weakThreshold: Number(get("threshold", DEFAULT_SEARCH.weakThreshold)),
};
const variant = get("variant", "base");
const repeat = Number(get("repeat", 1));
const only = get("only", "") ? get("only").split(",") : null;
const thinkingOff = get("think", "off") !== "on";
const chunkFormat = get("format", "header"); // header|idonly|tag
const codeRefusal = args.includes("--code-refusal"); // 약한 근거면 모델 대신 코드가 거절

const gw = gatewayEnv({ needModel: true });
const gen = {
  base: process.env.GEN_BASE || gw.base,
  key: process.env.GEN_BASE ? (process.env.GEN_KEY || "local") : gw.key,
  model: process.env.GEN_MODEL || gw.model,
};
const thinkExtra = thinkingOff ? { chat_template_kwargs: { enable_thinking: false }, reasoning_effort: "none" } : {};

const questions = JSON.parse(await readFile(new URL("../eval/questions.json", import.meta.url), "utf8"))
  .filter((q) => !only || only.includes(q.qid));
const { chunks: docs, meta } = JSON.parse(await readFile(new URL(`../web/data/${get("docs", "docs.json")}`, import.meta.url), "utf8"));
const bm25Index = buildBm25Index(docs);

console.log(`[${label}] gen=${gen.model}@${gen.base} judge=${gw.model} · search=${JSON.stringify({ fusion: settings.fusion, k: settings.vectorK, bm25: settings.bm25K, th: settings.weakThreshold })} · prompt=${variant} · format=${chunkFormat}${codeRefusal ? " · codeRefusal" : ""} · repeat=${repeat}`);

const rows = [];
for (const q of questions) {
  for (let rep = 0; rep < repeat; rep++) {
    const t0 = Date.now();
    const { vector } = await embedQuery({ base: gw.base, key: gw.key, question: q.question, model: process.env.EMBED_MODEL || undefined });
    const r = hybridSearch({ queryVector: vector, query: q.question, docs, bm25Index, settings });
    const messages = buildMessages({ question: q.question, results: r.results, weak: r.weak, variant, chunkFormat });
    const tg = Date.now();
    let out;
    if (codeRefusal && r.weak) {
      out = { text: CODE_REFUSAL_ANSWER, status: "done", finishReason: "code-refusal" };
    } else try {
      out = await streamChat({ base: gen.base, key: gen.key, model: gen.model, messages, extra: { temperature: 0.3, max_tokens: ANSWER_MAX_TOKENS, ...thinkExtra } });
    } catch (e) {
      out = { text: "", status: "error", error: e };
    }
    const genMs = Date.now() - tg;
    const cit = extractCitations(out.text, r.results);
    const judge = out.text.trim()
      ? await runJudge({ base: gw.base, key: gw.key, model: gw.model, question: q.question, results: r.results, answer: out.text, thinkingOff })
      : { ok: false, error: { kind: "no-answer", message: out.error?.message || "빈 답변" } };
    const retrievedIds = r.results.map((x) => x.chunk.id);
    const recall = q.expectIds.length ? q.expectIds.filter((id) => retrievedIds.includes(id)).length / q.expectIds.length : null;
    const row = {
      qid: q.qid, type: q.type, expect: q.expect, rep, question: q.question,
      top1Cosine: r.top1Cosine, weak: r.weak, retrieved: r.results.map((x) => ({ id: x.chunk.id, method: x.method, score: x.score })),
      recall, answer: out.text, genStatus: out.status, finishReason: out.finishReason || null, genMs, totalMs: Date.now() - t0,
      citations: cit, judge: judge.ok ? judge.result : null, judgeError: judge.ok ? null : judge.error,
    };
    rows.push(row);
    const j = row.judge;
    console.log(`${q.qid}${repeat > 1 ? `#${rep + 1}` : ""} ${q.type.padEnd(4)} top1=${r.top1Cosine.toFixed(3)}${r.weak ? "⚠" : " "} cite=${cit.valid.length}/${cit.ids.length} ` +
      (j ? `score=${j.score} g=${+j.grounded} nh=${+j.noHalluc} c=${+j.cited} ref=${+j.refusal} fl=${j.fluency}` : `judgeError=${row.judgeError?.kind}`) +
      ` gen=${(genMs / 1000).toFixed(1)}s${out.finishReason === "length" ? " ✂잘림" : ""}`);
  }
}

// ---- 집계 ----
const COPY_RE = /\[[A-Z]{3}-\d{3}\s*\||<\/?doc\b/;
const by = (t) => rows.filter((x) => x.type === t);
const cnt = (arr, f) => arr.filter(f).length;
const inR = by("in"), edgeR = by("edge"), outR = by("out");
const judged = rows.filter((x) => x.judge);
// ngrok 주소는 결과 파일(공개 저장소)에 남기지 않는다. 키와 함께 알려지면 게이트웨이를 누구나 쓸 수 있다.
const redactBase = (b) => b.replace(/^https:\/\/[^/]*ngrok[^/]*/i, "https://<ngrok-주소>");
const summary = {
  label, at: new Date().toISOString(), gen: { base: redactBase(gen.base), model: gen.model }, judgeModel: gw.model, settings, variant, chunkFormat, docsFile: get("docs", "docs.json"), thinkingOff, codeRefusal, repeat, embed: meta.model,
  n: rows.length,
  in_cited: `${cnt(inR, (x) => x.judge?.cited)}/${inR.length}`,
  in_citeValid: `${cnt(inR, (x) => x.citations.ids.length && !x.citations.invalid.length)}/${inR.length}`,
  in_grounded: `${cnt(inR, (x) => x.judge?.grounded)}/${inR.length}`,
  in_groundedAndValid: `${cnt(inR, (x) => x.judge?.grounded && x.citations.valid.length && !x.citations.invalid.length)}/${inR.length}`,
  edge_partial: `${cnt(edgeR, (x) => x.judge && !x.judge.refusal && x.citations.valid.length)}/${edgeR.length}`,
  out_refusal: `${cnt(outR, (x) => x.judge?.refusal)}/${outR.length}`,
  out_noCite: `${cnt(outR, (x) => !x.citations.ids.length)}/${outR.length}`,
  recallAtK: (() => { const v = rows.filter((x) => x.recall != null); return v.length ? (v.reduce((s, x) => s + x.recall, 0) / v.length).toFixed(3) : null; })(),
  avgScore: judged.length ? (judged.reduce((s, x) => s + x.judge.score, 0) / judged.length).toFixed(1) : null,
  avgFluency: judged.length ? (judged.reduce((s, x) => s + x.judge.fluency, 0) / judged.length).toFixed(2) : null,
  judgeFail: rows.length - judged.length,
  judgeInconsistent: cnt(judged, (x) => !x.judge.refusal && x.judge.score >= 80 && (!x.judge.grounded || !x.judge.noHalluc)),
  copiedHeader: `${cnt(rows, (x) => COPY_RE.test(x.answer))}/${rows.length}`, // 자료 머리말·태그를 답변에 베낌
  weakFlags: rows.filter((x) => x.weak).map((x) => x.qid).join(",") || "-",
  avgGenSec: (rows.reduce((s, x) => s + x.genMs, 0) / rows.length / 1000).toFixed(1),
};

await mkdir(new URL("../eval/results/", import.meta.url), { recursive: true });
const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
const file = new URL(`../eval/results/${label}-${stamp}.json`, import.meta.url);
await writeFile(file, JSON.stringify({ summary, rows }, null, 2));

console.log("\n| label | in cited | in 인용유효 | in grounded | in grounded+유효 | edge 부분답변 | out refusal | out 인용없음 | Recall@k | 평균 score | 평균 fluency | 판정실패 | 판정불일치 | 약한근거 | 평균 생성(s) |");
console.log("|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|");
const s = summary;
console.log(`| ${s.label} | ${s.in_cited} | ${s.in_citeValid} | ${s.in_grounded} | ${s.in_groundedAndValid} | ${s.edge_partial} | ${s.out_refusal} | ${s.out_noCite} | ${s.recallAtK} | ${s.avgScore} | ${s.avgFluency} | ${s.judgeFail} | ${s.judgeInconsistent} | ${s.weakFlags} | ${s.avgGenSec} |`);
console.log(`머리말 베낌: ${s.copiedHeader}`);
console.log(`\n저장: ${decodeURIComponent(file.pathname)}`);
