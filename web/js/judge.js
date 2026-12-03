// LLM-as-a-Judge: 질문·근거·답변을 한 번에 보내 판정 JSON을 받는다.
import { completeChat, ApiError } from "./api.js";
import { formatChunks } from "./prompt.js";

export const JUDGE_FIELDS = ["grounded", "noHalluc", "cited", "refusal", "fluency", "score", "comment"];

export function buildJudgeMessages({ question, results, answer, jsonHint = false }) {
  const sys = [
    "당신은 RAG 챗봇 답변의 평가자입니다. 아래 [질문], [근거자료], [답변]을 읽고 다음 기준으로 JSON만 출력합니다.",
    "grounded: 답변 내용이 근거자료에서 나왔는가 (true 또는 false)",
    "noHalluc: 답변이 깨끗한가. 근거자료에 없는 사실이 하나도 없으면 true, 지어낸 내용이 하나라도 있으면 false. (주의: true가 좋은 값입니다)",
    "cited: 답변에 [ID] 표시가 있는가 (true 또는 false)",
    "refusal: 근거자료에 답이 없어 답을 찾을 수 없다고 응답했으면 true. 일부라도 근거로 답했으면 false",
    "fluency: 문장이 자연스럽고 읽기 쉬운 정도. 1~5 정수. 근거 여부와 무관하게 문장만 봅니다",
    "score: grounded, noHalluc, cited만 반영한 0~100 사이 정수 (fluency는 반영하지 않음). 정당한 거절은 grounded·noHalluc가 true일 수 있습니다",
    "comment: 짧은 한국어 평어",
    '출력 예시: {"grounded":true,"noHalluc":true,"cited":true,"refusal":false,"fluency":4,"score":90,"comment":"자료에 있는 절차를 인용과 함께 정확히 안내함"}',
  ];
  if (jsonHint) sys.push("JSON 객체 하나로만 답하세요. 다른 글은 쓰지 마세요.");
  const user = `[질문]\n${question}\n\n[근거자료]\n${formatChunks(results)}\n\n[답변]\n${answer}`;
  return [{ role: "system", content: sys.join("\n") }, { role: "user", content: user }];
}

function parseJudge(content) {
  const m = (content || "").match(/\{[\s\S]*\}/);
  if (!m) throw new ApiError("protocol", "판정 응답에서 JSON을 찾지 못했습니다.", { detail: (content || "").slice(0, 200) });
  let j;
  try { j = JSON.parse(m[0]); } catch (e) {
    throw new ApiError("protocol", "판정 JSON 파싱 오류", { detail: m[0].slice(0, 200) });
  }
  const errs = [];
  for (const k of ["grounded", "noHalluc", "cited", "refusal"]) if (typeof j[k] !== "boolean") errs.push(k);
  const fl = Number(j.fluency);
  if (!Number.isInteger(fl) || fl < 1 || fl > 5) errs.push("fluency");
  const sc = Number(j.score);
  if (!Number.isFinite(sc) || sc < 0 || sc > 100) errs.push("score");
  if (typeof j.comment !== "string") errs.push("comment");
  if (errs.length) throw new ApiError("protocol", `판정 필드 누락·형식 오류: ${errs.join(", ")}`, { detail: m[0].slice(0, 200) });
  return { ...j, fluency: fl, score: Math.round(sc) };
}

/**
 * 판정 실행. 실패해도 throw하지 않고 { ok:false, error } 반환.
 * 단계: (1) response_format+temperature 0 → (400이면) 옵션 빼고 JSON 지시 추가 → (빈 응답이면) thinking 끄고 재시도
 */
export async function runJudge({ base, key, model, question, results, answer, thinkingOff = true, signal }) {
  const input = { question, chunks: results.map((r) => ({ id: r.chunk.id, section: r.chunk.section, method: r.method, score: r.score, text: r.chunk.text })), answer };
  const attempts = [];
  let useFormat = true;
  let forceThinkOff = thinkingOff;
  for (let i = 0; i < 3; i++) {
    const extra = { temperature: 0, max_tokens: 600 }; // 판정 JSON은 짧다. 반복 루프 방지
    if (useFormat) extra.response_format = { type: "json_object" };
    if (forceThinkOff) Object.assign(extra, { chat_template_kwargs: { enable_thinking: false }, reasoning_effort: "none" });
    const messages = buildJudgeMessages({ question, results, answer, jsonHint: !useFormat });
    try {
      const j = await completeChat({ base, key, model, messages, extra, signal });
      const choice = j.choices?.[0];
      const content = choice?.message?.content || "";
      attempts.push({ options: Object.keys(extra), finish: choice?.finish_reason });
      if (choice?.finish_reason && choice.finish_reason !== "stop") {
        return { ok: false, input, attempts, error: { kind: "finish", message: `finish_reason=${choice.finish_reason}` } };
      }
      if (!content.trim()) {
        if (!forceThinkOff) { forceThinkOff = true; continue; }
        return { ok: false, input, attempts, error: { kind: "empty", message: "판정 응답이 비어 있습니다." } };
      }
      const result = parseJudge(content);
      return { ok: true, input, attempts, result, raw: content };
    } catch (e) {
      attempts.push({ options: Object.keys(extra), error: e.kind || "unknown", status: e.status });
      if (e.kind === "badrequest" && useFormat) { useFormat = false; continue; }
      if (e.kind === "badrequest" && forceThinkOff) { forceThinkOff = false; continue; }
      return { ok: false, input, attempts, error: { kind: e.kind || "unknown", message: e.message, detail: e.detail, status: e.status } };
    }
  }
  return { ok: false, input, attempts, error: { kind: "retry", message: "재시도 후에도 판정에 실패했습니다." } };
}
