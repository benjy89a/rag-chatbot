// 답변 기록 + 사람 피드백 (localStorage). 로그인·서버 저장은 비목표.
const KEY = "fbxrag.records.v1";

function load() {
  try { return JSON.parse(localStorage.getItem(KEY) || "[]"); } catch { return []; }
}
function save(list) {
  try { localStorage.setItem(KEY, JSON.stringify(list)); return true; } catch { return false; }
}

export function saveRecord(rec) {
  const list = load().filter((r) => r.id !== rec.id);
  list.push(rec);
  save(list);
}

export function updateRecord(id, patch) {
  const list = load();
  const r = list.find((x) => x.id === id);
  if (!r) return null;
  Object.assign(r, patch);
  save(list);
  return r;
}

export function allRecords() { return load(); }
export function clearRecords() { save([]); }

/** 사람 피드백과 자동 판정이 엇갈리는지. */
export function disagreement(judge, feedback) {
  if (!judge || !feedback?.vote) return null;
  if (feedback.vote === "down" && judge.score >= 80) return "👎인데 자동 판정 score가 80 이상";
  if (feedback.vote === "up" && judge.grounded === false) return "👍인데 자동 판정 grounded=false";
  if (feedback.vote === "up" && judge.score < 50) return "👍인데 자동 판정 score가 50 미만";
  return null;
}

export function exportJSON() {
  const blob = new Blob([JSON.stringify(load(), null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `fbxrag-records-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
