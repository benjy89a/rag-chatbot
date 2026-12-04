import { ApiError, ERROR_GUIDE, listModels, normalizeBase, streamChat } from "./api.js";
import { PAGES, PAGE_KEYS, pageTitle } from "./pages.js";
import { EMBED_MODEL, EMBED_DIM, OLLAMA_EMBED_MODEL, checkVector, embedQuery, embedTexts, queryInput } from "./embed.js";
import { buildBm25Index, hybridSearch, DEFAULT_SEARCH } from "./search.js";
import { buildMessages, extractCitations, nowKST, ANSWER_MAX_TOKENS } from "./prompt.js";
import { runJudge } from "./judge.js";
import { saveRecord, updateRecord, allRecords, clearRecords, exportJSON, disagreement } from "./feedback.js";

const $ = (id) => document.getElementById(id);
const LS = { conn: "fbxrag.conn.v1", settings: "fbxrag.settings.v1" };

const EXAMPLES = [
  "Maya에서 스켈레탈 메시를 FBX로 익스포트하는 절차는?",
  "애니메이션을 FBX로 익스포트할 때 꼭 켜야 하는 옵션은?",
  "스켈레탈 메시를 FBX로 익스포트할 때 필수 옵션이 뭐야?",
  "Blender에서 UE로 FBX 넘길 때 주의할 점은?",
  "내일 서울 날씨 어때?",
  "언리얼 나이아가라 파티클 만드는 법 알려줘",
];

const state = {
  docs: null, meta: null, bm25: null,
  busy: false, controller: null,
  turns: new Map(), selected: null,
};

// ---------------- 유틸 ----------------
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const lsGet = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* 저장 불가 환경 */ } };
const fmt = (n, d = 3) => (n == null ? "–" : Number(n).toFixed(d));
const uid = () => `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
function el(tag, cls, html) { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; }

// 실행 환경 프로필. 임베딩 모델명은 연결 확인 때 서버 목록에서 고른다(pickEmbedModel).
const PROFILES = {
  colab: {
    base: "", model: "cyankiwi/Qwen3.5-4B-AWQ-4bit",
    basePh: "https://xxxx.ngrok-free.app/v1", keyPh: "게이트웨이 키 (키 없는 서버면 비워 두세요)",
    hint: "Colab 노트북 ⑥에서 출력된 ngrok 주소를 넣습니다. 키 검사가 없는 서버면 키 칸은 비워 둡니다. 답변·판정: vLLM · 임베딩: google/embeddinggemma-2 (질문·문서 벡터 모두 이 모델로 만들었으므로 서버에 embeddinggemma-2가 있어야 검색됩니다).",
  },
  local: {
    base: "http://127.0.0.1:11434/v1", model: "qwen3.5:4b",
    basePh: "http://127.0.0.1:11434/v1", keyPh: "Ollama는 비워 둡니다",
    hint: `내 PC의 Ollama에 바로 연결합니다. 답변·판정: qwen3.5:4b, 임베딩: ${OLLAMA_EMBED_MODEL} (ollama pull 필요).`,
  },
};
let profile = "colab";

/** 서버 모델 목록에서 embeddinggemma-2를 찾는다. 게이트웨이: google/embeddinggemma-2, Ollama: embeddinggemma-2:270m 등 */
function pickEmbedModel(ids) {
  if (ids.includes(EMBED_MODEL)) return EMBED_MODEL;
  if (ids.includes(OLLAMA_EMBED_MODEL)) return OLLAMA_EMBED_MODEL;
  return ids.find((i) => /^embeddinggemma-2(:|$)/.test(i)) || null;
}
const isEmbedId = (i) => i === EMBED_MODEL || /^embeddinggemma/.test(i);

/** 저장 형식: { profile, colab:{base,model}, local:{base,model} }. 예전 형식({base,model})은 주소로 프로필을 추정해 옮긴다. */
function loadConnStore() {
  const s = lsGet(LS.conn, {});
  if (s && typeof s.base === "string") {
    const p = /127\.0\.0\.1|localhost/.test(s.base) ? "local" : "colab";
    return { profile: p, [p]: { base: s.base, model: s.model || "" } };
  }
  return s || {};
}
function saveConnFields() {
  const s = loadConnStore();
  s.profile = profile;
  s[profile] = { base: normalizeBase($("baseUrl").value), model: $("model").value.trim() };
  lsSet(LS.conn, s);
}
function applyProfile(p, { fromStore = true } = {}) {
  profile = PROFILES[p] ? p : "colab";
  const def = PROFILES[profile];
  const saved = fromStore ? (loadConnStore()[profile] || {}) : {};
  for (const r of document.querySelectorAll('input[name="profile"]')) r.checked = r.value === profile;
  $("baseUrl").value = saved.base || def.base;
  $("model").value = saved.model || def.model;
  $("baseUrl").placeholder = def.basePh;
  $("model").placeholder = def.model;
  $("apiKey").value = "";
  $("apiKey").placeholder = def.keyPh;
  $("profileHint").textContent = def.hint;
  $("modelList").innerHTML = "";
  state.embedModel = null;
  setDot("Gen", "", "확인 전"); setDot("Emb", "", "확인 전");
  setPill("", "연결 전");
}

function conn() {
  return { base: normalizeBase($("baseUrl").value), key: $("apiKey").value.trim(), model: $("model").value.trim() };
}
function genEngine() {
  const c = conn();
  if ($("sEngine").value === "custom") {
    return { name: "custom", base: normalizeBase($("cBase").value), key: $("cKey").value.trim() || "local", model: $("cModel").value.trim() };
  }
  return { name: "gateway", ...c };
}
function searchSettings() {
  const pages = PAGE_KEYS.filter((k) => $(`f${k}`)?.checked);
  const dcc = []; if ($("fCommon").checked) dcc.push("common"); if ($("fMaya").checked) dcc.push("maya");
  const vk = $("sVectorK").value;
  return {
    vectorK: vk === "all" ? "all" : Number(vk), bm25K: Number($("sBm25K").value), fusion: $("sFusion").value,
    weakThreshold: Number($("sWeak").value), pages, dcc,
  };
}
function promptSettings() { return { variant: $("sVariant").value, thinkingOff: $("sThinkOff").checked }; }
function thinkExtra(off) { return off ? { chat_template_kwargs: { enable_thinking: false }, reasoning_effort: "none" } : {}; }

// ---------------- 배너 ----------------
let bannerRetry = null;
function showBanner(err, retry) {
  const kind = err?.kind || "http";
  const titles = { network: "연결 실패", auth: "인증 오류 (401)", notfound: "찾을 수 없음 (404)", ratelimit: "요청 제한 (429)",
    server: "서버 오류 (5xx)", timeout: "응답 없음", badrequest: "잘못된 요청 (400)", protocol: "응답 형식 오류", http: "HTTP 오류" };
  $("bannerTitle").textContent = titles[kind] || "오류";
  let text = ERROR_GUIDE[kind] || err?.message || "";
  if (kind === "ratelimit" && err?.retryAfter) text += ` (Retry-After: ${err.retryAfter}초)`;
  if (kind === "protocol") text = err.message;
  if (kind === "network" && profile === "local") {
    text = "로컬 Ollama에 연결하지 못했습니다. Ollama가 실행 중인지 확인하세요.";
    if (location.protocol === "https:") text += ` 배포 사이트에서 쓰려면 OLLAMA_ORIGINS에 ${location.origin} 을 넣고 Ollama를 완전히 종료 후 다시 켠 뒤, Chrome의 로컬 네트워크 접근 요청을 허용하세요(README "바로 써 보기").`;
  }
  $("bannerText").textContent = text;
  $("bannerDetail").textContent = [err?.status ? `HTTP ${err.status}` : "", err?.detail || ""].filter(Boolean).join(" · ").slice(0, 300);
  bannerRetry = retry || null;
  $("bannerRetry").hidden = !retry;
  $("banner").hidden = false;
}
function hideBanner() { $("banner").hidden = true; bannerRetry = null; }

function setPill(kind, text) { const p = $("statusPill"); p.className = `pill pill-${kind}`; p.textContent = text; }
function setDot(name, kind, text) { $(`dot${name}`).className = `dot ${kind}`; $(`txt${name}`).textContent = text; }

// ---------------- 벡터스토어 ----------------
async function loadDocs() {
  setDot("Data", "busy", "불러오는 중…");
  try {
    const res = await fetch("data/docs.json", { cache: "no-cache" });
    if (!res.ok) throw new ApiError("http", `docs.json HTTP ${res.status}`, { status: res.status });
    const total = Number(res.headers.get("content-length")) || 0;
    let loaded = 0; const parts = [];
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value); loaded += value.length;
      setDot("Data", "busy", total ? `불러오는 중… ${Math.round((loaded / total) * 100)}%` : `불러오는 중… ${(loaded / 1024).toFixed(0)}KB`);
    }
    const blob = new Blob(parts);
    const j = JSON.parse(await blob.text());
    const problems = [];
    if (j.meta?.model !== EMBED_MODEL) problems.push(`모델 ${j.meta?.model} ≠ ${EMBED_MODEL}`);
    if (j.meta?.dim !== EMBED_DIM) problems.push(`차원 ${j.meta?.dim} ≠ ${EMBED_DIM}`);
    for (const c of j.chunks) { const e = checkVector(c.vector); if (e) problems.push(`${c.id}: ${e}`); }
    state.docs = j.chunks; state.meta = j.meta; state.bm25 = buildBm25Index(j.chunks);
    if (problems.length) {
      setDot("Data", "warn", `${j.chunks.length}개 청크 · 경고 ${problems.length}건`);
      showBanner(new ApiError("protocol", `벡터스토어 검사 경고: ${problems.slice(0, 3).join(" / ")}`), null);
    } else {
      setDot("Data", "ok", `${j.chunks.length}개 청크 · ${j.meta.dim}차원 · ${(loaded / 1024).toFixed(0)}KB (${j.meta.createdAt?.slice(0, 10)})`);
    }
  } catch (e) {
    setDot("Data", "bad", "불러오기 실패");
    showBanner(e instanceof ApiError ? e : new ApiError("network", "벡터스토어(data/docs.json)를 불러오지 못했습니다.", { detail: String(e) }), loadDocs);
  }
}

// ---------------- 연결 확인 ----------------
async function checkConnection() {
  const c = conn();
  if (!c.base) return;
  saveConnFields();
  hideBanner();
  setPill("busy", "확인 중…"); setDot("Gen", "busy", "확인 중…"); setDot("Emb", "busy", "확인 중…");
  try {
    const j = await listModels(c.base, c.key);
    const ids = j.data.map((m) => m.id);
    const chatIds = ids.filter((i) => !isEmbedId(i));
    $("modelList").innerHTML = chatIds.map((i) => `<option value="${esc(i)}">`).join("");
    const genOk = !!c.model && ids.includes(c.model);
    if (j.upstream_ok === false) setDot("Gen", "bad", "게이트웨이 뒤의 LLM 서버(vLLM)가 응답하지 않습니다");
    else setDot("Gen", genOk ? "ok" : "warn", genOk ? c.model : `모델명 불일치 — 서버 목록: ${chatIds.join(", ") || "없음"}`);
    state.embedModel = pickEmbedModel(ids);
    if (!state.embedModel) {
      setDot("Emb", "bad", `embeddinggemma-2가 서버에 없습니다. Ollama라면: ollama pull ${OLLAMA_EMBED_MODEL}`);
      throw new ApiError("notfound", "임베딩 모델(embeddinggemma-2)이 서버 목록에 없습니다.", { detail: `ollama pull ${OLLAMA_EMBED_MODEL}` });
    }
    try {
      const t = await embedTexts({ base: c.base, key: c.key, model: state.embedModel, inputs: [queryInput("연결 확인")], timeoutMs: 60000 });
      setDot("Emb", "ok", `${state.embedModel} · ${t.ms}ms${t.gateway ? ` · ${t.gateway.device}` : ""}`);
    } catch (e) {
      setDot("Emb", "bad", `실패: ${e.message}`);
      throw e;
    }
    setPill(genOk && j.upstream_ok !== false ? "ok" : "bad", genOk ? "연결됨" : "모델 확인 필요");
  } catch (e) {
    setPill("bad", "연결 실패");
    if ($("dotGen").classList.contains("busy")) setDot("Gen", "bad", e.message);
    if ($("dotEmb").classList.contains("busy")) setDot("Emb", "bad", "확인 못 함");
    showBanner(e, checkConnection);
  }
}

// ---------------- 렌더링 ----------------
function renderAnswerHTML(text, retrievedIds) {
  // 이스케이프 후 가벼운 마크다운만 적용(굵게, 인라인 코드, 목록 기호, 제목 기호 제거)
  const html = esc(text)
    .replace(/^#{1,4}\s*/gm, "")
    .replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>")
    .replace(/`([^`\n]+)`/g, "<code>$1</code>")
    .replace(/^(\s*)[*-]\s+/gm, "$1• ");
  return html.replace(/\[([^\]\n]{1,80})\]/g, (whole, inner) => {
    const ids = [...inner.matchAll(/\b([A-Z]{3}-\d{3})\b/g)].map((m) => m[1]);
    if (!ids.length) return whole;
    return ids.map((id) => `<span class="cite${retrievedIds.has(id) ? "" : " invalid"}" data-id="${id}" title="${retrievedIds.has(id) ? "근거 보기" : "검색 결과에 없는 ID (검증되지 않은 인용)"}">[${id}]</span>`).join("");
  });
}

const STEP_NAMES = [["embed", "임베딩"], ["search", "검색"], ["gen", "생성"], ["judge", "판정"]];
function renderSide(turn) {
  if (!turn) return;
  state.selected = turn.id;
  document.querySelectorAll(".msg-a").forEach((n) => n.classList.toggle("selected", n.dataset.turn === turn.id));
  $("sideFor").textContent = `“${turn.question.slice(0, 24)}${turn.question.length > 24 ? "…" : ""}”`;
  $("steps").innerHTML = STEP_NAMES.map(([k, label]) => {
    const st = turn.steps[k] || {};
    const t = st.ms != null ? ` ${st.ms < 1000 ? `${st.ms}ms` : `${(st.ms / 1000).toFixed(1)}s`}` : "";
    return `<span class="step ${st.state || ""}">${label}${t}</span>`;
  }).join("");
  const box = $("retrieval");
  if (!turn.retrieval) { box.innerHTML = `<p class="muted small">${turn.steps.embed?.state === "fail" ? "임베딩에 실패해 검색하지 못했습니다." : "검색 중…"}</p>`; return; }
  const r = turn.retrieval;
  const cited = new Set(turn.citations?.valid || []);
  const s = r.settings;
  box.innerHTML = `<div class="ret-meta">방식 <b>${esc(s.fusion)}</b> · 벡터 k=${esc(s.vectorK)} · BM25 +${esc(s.bm25K)} · 1위 코사인 <b>${fmt(r.top1Cosine)}</b>
    ${r.weak ? `<span class="badge b-fail">약한 근거 &lt; ${s.weakThreshold}</span>` : ""}<br>
    BM25 토큰: <span class="mono">${esc(r.queryTokens.join(" · ") || "(없음)")}</span><br>
    <span class="small">vector=코사인 유사도, bm25=추가 후보 중 최고점 대비 상대값, rrf=순위 융합 점수 — 서로 직접 비교하지 마세요.</span></div>`;
  for (const it of r.results) {
    const c = it.chunk;
    const pct = it.method === "vector" ? Math.max(0, it.score) : it.method === "bm25" ? it.score : Math.min(1, it.score * 30);
    const item = el("div", `ret-item${cited.has(c.id) ? " cited" : ""}`);
    item.innerHTML = `<div class="ret-top"><span class="rk">#${it.rank}</span><span class="id">${esc(c.id)}</span>
        <span class="m m-${it.method}">${it.method}</span>${cited.has(c.id) ? '<span class="small" style="color:var(--ok)">인용됨</span>' : ""}
        <span class="sc">${fmt(it.score)}</span></div>
      <div class="ret-sec">${esc(c.section)} · ${c.dcc === "maya" ? "Maya" : "공통"}${it.cosine != null && it.method !== "vector" ? ` · cos ${fmt(it.cosine)}` : ""}</div>
      <div class="ret-prev">${esc(c.text)}</div><div class="bar"><i style="width:${Math.round(pct * 100)}%"></i></div>`;
    item.addEventListener("click", () => openChunk(c, it));
    box.appendChild(item);
  }
}

function openModal(title, html) {
  $("modalTitle").textContent = title;
  $("modalBody").innerHTML = html;
  $("modal").showModal();
}

function openChunk(chunk, it) {
  openModal(`${chunk.id} · 근거 보기`, `
    <dl class="kv"><dt>section</dt><dd>${esc(chunk.section)}</dd>
      <dt>문서</dt><dd>${esc(pageTitle(chunk.page))} (UE 5.4, 한국어)</dd>
      <dt>DCC</dt><dd>${chunk.dcc === "maya" ? "Maya 탭" : "공통"}</dd>
      ${it ? `<dt>검색</dt><dd>${it.method} · ${fmt(it.score)} · 순위 #${it.rank}${it.cosine != null ? ` · cos ${fmt(it.cosine)}` : ""}</dd>` : "<dt>검색</dt><dd>이번 검색 결과에 없음</dd>"}
      <dt>원문 확인일</dt><dd>${esc(chunk.checkedAt)}</dd></dl>
    <div class="quote">${esc(chunk.text)}</div>
    <p><a href="${esc(chunk.url)}" target="_blank" rel="noopener">원문 보기 ↗</a></p>`);
}

// 거절 답변은 grounded=false가 자연스러우므로 제외
function judgeInconsistent(r) { return !r.refusal && r.score >= 80 && (!r.grounded || !r.noHalluc); }
function scoreClass(s) { return s >= 80 ? "" : s >= 50 ? " mid" : " low"; }

function renderBadges(turn) {
  const node = turn.dom.badges;
  node.innerHTML = "";
  const j = turn.judge;
  const cit = turn.citations;
  if (!j) {
    if (turn.steps.judge?.state === "active") node.appendChild(el("span", "badge b-pending", "판정 중…"));
  } else if (j.ok) {
    const r = j.result;
    const flags = `${r.grounded ? "✓" : "✗"}근거 ${r.noHalluc ? "✓" : "✗"}무환각 ${r.cited ? "✓" : "✗"}인용`;
    const b1 = el("span", `badge b-ground clickable${scoreClass(r.score)}`, `근거 ${r.score} · ${flags}`);
    b1.title = "출처에 근거한 답인가 (자동 판정). 눌러서 상세 보기";
    b1.addEventListener("click", () => openJudge(turn));
    node.appendChild(b1);
    const b2 = el("span", "badge b-fluency clickable", `문장 ${r.fluency}/5`);
    b2.title = "문장이 자연스러운가 (근거 여부와 무관)";
    b2.addEventListener("click", () => openJudge(turn));
    node.appendChild(b2);
    if (r.refusal) node.appendChild(el("span", "badge b-refusal", "거절(refusal)"));
    if (judgeInconsistent(r)) {
      const w = el("span", "badge b-mismatch", "판정 내부 불일치");
      w.title = "grounded 또는 noHalluc가 false인데 score가 80 이상입니다. 점수보다 플래그와 답변 원문을 먼저 보세요.";
      node.appendChild(w);
    }
    const note = el("span", "small muted", esc(r.comment));
    node.appendChild(note);
  } else {
    const b = el("span", "badge b-fail clickable", `판정 실패 · ${esc(j.error.kind)}`);
    b.title = j.error.message;
    b.addEventListener("click", () => openJudge(turn));
    node.appendChild(b);
    const rb = el("button", "ghost chip-btn", "재판정");
    rb.type = "button";
    rb.addEventListener("click", () => judgeTurn(turn));
    node.appendChild(rb);
  }
  if (cit && cit.ids.length) {
    node.appendChild(el("span", `badge ${cit.invalid.length ? "b-fail" : "b-ground"}`,
      `인용 유효성 ${cit.valid.length}/${cit.ids.length}`));
  }
  const mm = turn.judge?.ok ? disagreement(turn.judge.result, turn.feedback) : null;
  if (mm) node.appendChild(el("span", "badge b-mismatch", `사람↔자동 불일치: ${esc(mm)}`));
  if (turn.feedback?.vote) node.appendChild(el("span", "badge b-human", `사람 ${turn.feedback.vote === "up" ? "👍" : "👎"}${turn.feedback.note ? ` “${esc(turn.feedback.note.slice(0, 30))}”` : ""}`));

  // 피드백 버튼
  if (turn.finished) {
    const fb = el("span", "fb");
    const up = el("button", turn.feedback?.vote === "up" ? "on" : "", "👍");
    const down = el("button", turn.feedback?.vote === "down" ? "on" : "", "👎");
    up.type = down.type = "button"; up.title = "도움이 됨"; down.title = "아쉬움";
    up.addEventListener("click", () => vote(turn, "up"));
    down.addEventListener("click", () => vote(turn, "down"));
    fb.append(up, down);
    node.appendChild(fb);
  }
}

function vote(turn, v) {
  turn.feedback = { ...(turn.feedback || {}), vote: turn.feedback?.vote === v ? null : v, at: new Date().toISOString() };
  updateRecord(turn.id, { feedback: turn.feedback });
  renderBadges(turn);
  // 코멘트 입력
  let row = turn.dom.card.querySelector(".fb-note");
  if (turn.feedback.vote && !row) {
    row = el("form", "fb-note");
    row.innerHTML = `<input placeholder="한 줄 코멘트 (선택) — 무엇이 도움이 됐나요 / 아쉬웠나요?" maxlength="200"><button type="submit" class="chip-btn">저장</button>`;
    row.querySelector("input").value = turn.feedback.note || "";
    row.addEventListener("submit", (e) => {
      e.preventDefault();
      turn.feedback.note = row.querySelector("input").value.trim();
      updateRecord(turn.id, { feedback: turn.feedback });
      row.remove();
      renderBadges(turn);
    });
    turn.dom.card.appendChild(row);
    row.querySelector("input").focus();
  } else if (!turn.feedback.vote && row) row.remove();
  updateRecCount();
}

function copyBtn(label, text) {
  const id = `c${Math.random().toString(36).slice(2, 8)}`;
  setTimeout(() => {
    const b = document.getElementById(id);
    b?.addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(text); b.textContent = "복사됨 ✓"; } catch { b.textContent = "복사 실패"; }
    });
  });
  return `<button type="button" class="ghost chip-btn" id="${id}">${label}</button>`;
}

function openJudge(turn) {
  const j = turn.judge;
  const input = j?.input || null;
  const resultJSON = j?.ok ? JSON.stringify(j.result, null, 2) : JSON.stringify(j?.error || null, null, 2);
  const inputJSON = JSON.stringify(input, null, 2);
  const mm = j?.ok ? disagreement(j.result, turn.feedback) : null;
  openModal("판정 상세", `
    <table class="grid"><tr><th></th><th>자동 판정 (LLM-as-a-Judge)</th><th>사람 피드백</th></tr>
      <tr><td>근거성</td><td>${j?.ok ? `score ${j.result.score} · grounded=${j.result.grounded} · noHalluc=${j.result.noHalluc} · cited=${j.result.cited}` : "판정 실패"}</td>
        <td rowspan="3">${turn.feedback?.vote ? `${turn.feedback.vote === "up" ? "👍 도움이 됨" : "👎 아쉬움"}<br>${esc(turn.feedback.note || "")}` : "<span class='muted'>아직 없음</span>"}</td></tr>
      <tr><td>문장</td><td>${j?.ok ? `fluency ${j.result.fluency}/5` : "–"}</td></tr>
      <tr><td>거절</td><td>${j?.ok ? `refusal=${j.result.refusal}` : "–"}</td></tr>
      <tr><td>인용 유효성(코드)</td><td colspan="2">${turn.citations ? `${turn.citations.valid.join(", ") || "인용 없음"}${turn.citations.invalid.length ? ` · 검증 안 됨: ${turn.citations.invalid.join(", ")}` : ""}` : "–"}</td></tr>
    </table>
    ${mm ? `<p class="alert weak">사람 피드백과 자동 판정이 엇갈립니다: ${esc(mm)}</p>` : ""}
    ${j?.ok ? `<p>평어: ${esc(j.result.comment)}</p>` : `<p class="alert invalid">${esc(j?.error?.message || "")} ${esc(j?.error?.detail || "")}</p>`}
    <h3>판정 결과 JSON ${copyBtn("복사", resultJSON)}</h3><pre>${esc(resultJSON)}</pre>
    <h3>판정 입력 JSON (질문·검색 순서 청크·답변) ${copyBtn("복사", inputJSON)}</h3><pre>${esc(inputJSON)}</pre>
    <h3>시도 기록</h3><pre>${esc(JSON.stringify(j?.attempts || [], null, 2))}</pre>
    <div class="row">${j && !j.ok ? "" : ""}</div>`);
}

function renderChips(turn) {
  const node = turn.dom.chips;
  node.innerHTML = "";
  if (!turn.citations || !turn.retrieval) return;
  const byId = new Map(turn.retrieval.results.map((r) => [r.chunk.id, r]));
  const docById = new Map(state.docs.map((d) => [d.id, d]));
  for (const id of turn.citations.ids) {
    const it = byId.get(id);
    const chunk = it?.chunk || docById.get(id);
    const chip = el("button", `chip${it ? "" : " invalid"}`,
      `<b>${esc(id)}</b> ${chunk ? esc(chunk.section) : "알 수 없는 ID"}${it ? ` · ${it.method} ${fmt(it.score, 2)}` : " · 검증되지 않은 인용"}`);
    chip.type = "button";
    chip.addEventListener("click", () => chunk ? openChunk(chunk, it) : null);
    node.appendChild(chip);
  }
}

// ---------------- 질문 처리 ----------------
function newTurnDOM(turn) {
  const chat = $("chat");
  chat.appendChild(el("div", "msg-q", esc(turn.question)));
  const card = el("article", "msg-a");
  card.dataset.turn = turn.id;
  const alerts = el("div");
  const thinking = el("div", "thinking");
  const answer = el("div", "answer caret");
  const status = el("div", "status-line");
  const chips = el("div", "chips");
  const badges = el("div", "badges");
  card.append(alerts, thinking, answer, status, chips, badges);
  card.addEventListener("click", (e) => {
    const cite = e.target.closest(".cite");
    if (cite) {
      const id = cite.dataset.id;
      const it = turn.retrieval?.results.find((r) => r.chunk.id === id);
      const chunk = it?.chunk || state.docs.find((d) => d.id === id);
      if (chunk) openChunk(chunk, it);
      return;
    }
    renderSide(turn);
  });
  chat.appendChild(card);
  card.scrollIntoView({ behavior: "smooth", block: "end" });
  turn.dom = { card, alerts, thinking, answer, status, chips, badges };
}

function step(turn, k, st, ms) {
  turn.steps[k] = { state: st, ms: ms ?? turn.steps[k]?.ms };
  if (state.selected === turn.id) renderSide(turn);
}

async function ask(question) {
  if (state.busy) return;
  if (!state.docs) { showBanner(new ApiError("protocol", "벡터스토어를 아직 불러오지 못했습니다."), loadDocs); return; }
  const c = conn();
  if (!c.base || !c.model) { showBanner(new ApiError("protocol", "게이트웨이 주소와 모델명을 먼저 입력하세요."), null); $("baseUrl").focus(); return; }
  hideBanner();
  const turn = {
    id: uid(), question, askedAt: new Date().toISOString(), askedAtKST: nowKST(),
    steps: {}, retrieval: null, answer: "", finished: false,
    settings: { profile, search: searchSettings(), prompt: promptSettings(), engine: (({ name, base, model }) => ({ name, base, model }))(genEngine()), judgeModel: c.model, embedModel: state.embedModel || EMBED_MODEL },
  };
  state.turns.set(turn.id, turn);
  newTurnDOM(turn);
  renderSide(turn);
  setBusy(true);
  const controller = new AbortController();
  state.controller = controller;

  try {
    // 1) 임베딩
    step(turn, "embed", "active");
    const t0 = performance.now();
    let qv;
    try {
      qv = await embedQuery({ base: c.base, key: c.key, model: state.embedModel || EMBED_MODEL, question, signal: controller.signal });
    } catch (e) {
      step(turn, "embed", "fail");
      throw e;
    }
    step(turn, "embed", "done", Math.round(performance.now() - t0));
    window.questionVector = qv.vector;
    console.log("questionVector", qv.vector);
    console.log("questionVector JSON", JSON.stringify(qv.vector));

    // 2) 검색
    step(turn, "search", "active");
    const t1 = performance.now();
    turn.retrieval = hybridSearch({ queryVector: qv.vector, query: question, docs: state.docs, bm25Index: state.bm25, settings: turn.settings.search });
    step(turn, "search", "done", Math.round(performance.now() - t1));
    if (turn.retrieval.weak) {
      turn.dom.alerts.appendChild(el("div", "alert weak",
        `⚠ 근거가 약합니다: 벡터 1위 코사인 ${fmt(turn.retrieval.top1Cosine)} &lt; 임계값 ${turn.settings.search.weakThreshold}. 검색 결과는 유지하고, 자료에 직접 근거가 있을 때만 짧게 답하도록 지시했습니다.`));
    }
    renderSide(turn);

    // 3) 생성
    step(turn, "gen", "active");
    const t2 = performance.now();
    const eng = genEngine();
    const messages = buildMessages({ question, results: turn.retrieval.results, weak: turn.retrieval.weak, variant: turn.settings.prompt.variant });
    turn.messages = messages;
    const retrievedIds = new Set(turn.retrieval.results.map((r) => r.chunk.id));
    let raf = 0; let thinkChars = 0;
    const paint = () => { raf = 0; turn.dom.answer.innerHTML = renderAnswerHTML(turn.answer, retrievedIds); };
    let out;
    try {
      out = await streamChat({
        base: eng.base, key: eng.key, model: eng.model, messages, signal: controller.signal,
        extra: { temperature: 0.3, max_tokens: ANSWER_MAX_TOKENS, ...thinkExtra(turn.settings.prompt.thinkingOff) },
        onDelta: (_d, full) => { turn.answer = full; turn.dom.thinking.textContent = ""; if (!raf) raf = requestAnimationFrame(paint); },
        onReasoning: (r) => { thinkChars += r.length; if (!turn.answer) turn.dom.thinking.textContent = `모델이 생각 중… (${thinkChars}자)`; },
      });
    } catch (e) {
      step(turn, "gen", "fail");
      throw e;
    }
    if (raf) cancelAnimationFrame(raf);
    paint();
    turn.dom.answer.classList.remove("caret");
    turn.dom.thinking.textContent = "";
    turn.genStatus = out.status;
    step(turn, "gen", out.status === "done" ? "done" : "fail", Math.round(performance.now() - t2));
    if (out.status === "aborted") setStatus(turn, "warn", "중지했습니다. 지금까지 받은 답변과 출처는 유지됩니다.");
    else if (out.status === "cut") setStatus(turn, "warn", "응답이 중단됨: 서버가 [DONE] 없이 스트림을 끝냈습니다.");
    else if (out.finishReason === "length") setStatus(turn, "warn", `답변이 최대 길이(${ANSWER_MAX_TOKENS}토큰)에서 잘렸습니다. 같은 문장을 반복했을 수 있습니다.`);
    else if (out.status === "error") { setStatus(turn, "bad", `${out.error.message} ${out.error.detail || ""}`); showBanner(out.error, () => ask(question)); }
    if (!turn.answer.trim()) {
      if (out.status === "done") setStatus(turn, "warn", "모델이 빈 답변을 보냈습니다. 생각 모드 끄기 설정을 확인하세요.");
      turn.finished = true; renderBadges(turn); persist(turn); return;
    }

    turn.citations = extractCitations(turn.answer, turn.retrieval.results);
    if (turn.citations.invalid.length) {
      turn.dom.alerts.appendChild(el("div", "alert invalid", `검증되지 않은 인용: ${turn.citations.invalid.map(esc).join(", ")} — 이번 검색 결과에 없는 ID입니다.`));
    }
    renderChips(turn);
    renderSide(turn);
    turn.finished = true;
    persist(turn);

    // 4) 판정 (실패해도 답변·UI 유지)
    setBusy(false);
    await judgeTurn(turn);
  } catch (e) {
    turn.dom.answer.classList.remove("caret");
    turn.finished = true;
    if (e.kind === "aborted") setStatus(turn, "warn", "중지했습니다.");
    else {
      setStatus(turn, "bad", `${e.message}${e.detail ? ` — ${e.detail}` : ""}`);
      showBanner(e, () => ask(question));
    }
    renderBadges(turn);
    persist(turn);
  } finally {
    setBusy(false);
  }
}

async function judgeTurn(turn) {
  const c = conn();
  step(turn, "judge", "active");
  turn.judge = null;
  renderBadges(turn);
  const t0 = performance.now();
  turn.judge = await runJudge({
    base: c.base, key: c.key, model: c.model, question: turn.question,
    results: turn.retrieval.results, answer: turn.answer, thinkingOff: turn.settings.prompt.thinkingOff,
  });
  step(turn, "judge", turn.judge.ok ? "done" : "fail", Math.round(performance.now() - t0));
  renderBadges(turn);
  persist(turn);
}

function setStatus(turn, kind, text) { turn.dom.status.className = `status-line ${kind}`; turn.dom.status.textContent = text; }

function persist(turn) {
  saveRecord({
    id: turn.id, askedAt: turn.askedAt, askedAtKST: turn.askedAtKST, question: turn.question, answer: turn.answer,
    genStatus: turn.genStatus || null, steps: turn.steps, settings: turn.settings,
    retrieval: turn.retrieval ? {
      top1Cosine: turn.retrieval.top1Cosine, weak: turn.retrieval.weak,
      results: turn.retrieval.results.map((r) => ({ id: r.chunk.id, rank: r.rank, method: r.method, score: r.score, cosine: r.cosine })),
    } : null,
    citations: turn.citations || null,
    judge: turn.judge ? { ok: turn.judge.ok, result: turn.judge.result || null, error: turn.judge.error || null } : null,
    feedback: turn.feedback || null,
  });
  updateRecCount();
}

function setBusy(b) {
  state.busy = b;
  $("btnAsk").disabled = b;
  $("btnStop").hidden = !b;
  if (!b) state.controller = null;
}

function updateRecCount() { $("recCount").textContent = `저장된 기록 ${allRecords().length}건`; }

// ---------------- 설정 저장 ----------------
const SETTING_IDS = ["sVectorK", "sBm25K", "sFusion", "sWeak", ...PAGE_KEYS.map((k) => `f${k}`), "fCommon", "fMaya", "sVariant", "sThinkOff", "sEngine", "cBase", "cModel"];
function saveSettings() {
  const o = {};
  for (const id of SETTING_IDS) { const n = $(id); o[id] = n.type === "checkbox" ? n.checked : n.value; }
  lsSet(LS.settings, o);
  $("customEngine").hidden = $("sEngine").value !== "custom";
}
function loadSettings() {
  const o = lsGet(LS.settings, {});
  for (const id of SETTING_IDS) { if (!(id in o)) continue; const n = $(id); if (n.type === "checkbox") n.checked = o[id]; else n.value = o[id]; }
  $("customEngine").hidden = $("sEngine").value !== "custom";
}

// ---------------- 초기화 ----------------
function renderPageLists() {
  $("srcList").innerHTML = PAGE_KEYS.map((k) =>
    `<li><a href="${PAGES[k].url}" target="_blank" rel="noopener">${esc(PAGES[k].title)} (5.4)</a> <span class="tag">${k}</span></li>`).join("");
  $("pageFilters").innerHTML = PAGE_KEYS.map((k) =>
    `<label class="inline" title="${esc(PAGES[k].title)}"><input type="checkbox" id="f${k}" checked> ${k}</label>`).join("");
}

function init() {
  renderPageLists();
  // 프로필: ?profile=local|colab > 저장값 > Colab. ?base / ?model 은 그 프로필의 값을 덮어쓴다.
  const params = new URLSearchParams(location.search);
  applyProfile(params.get("profile") || loadConnStore().profile || "colab");
  if (params.get("base")) $("baseUrl").value = params.get("base");
  if (params.get("model")) $("model").value = params.get("model");
  for (const r of document.querySelectorAll('input[name="profile"]')) {
    r.addEventListener("change", () => {
      if (!r.checked) return;
      saveConnFields();          // 떠나는 프로필의 주소·모델 저장
      hideBanner();
      applyProfile(r.value);
      saveConnFields();          // 선택한 프로필 기억
      if (state.docs && $("baseUrl").value) checkConnection();
    });
  }
  loadSettings();

  const ex = $("examples");
  for (const q of EXAMPLES) {
    const b = el("button", "", esc(q)); b.type = "button";
    b.addEventListener("click", () => { $("question").value = q; $("question").focus(); });
    ex.appendChild(b);
  }

  $("connForm").addEventListener("submit", (e) => { e.preventDefault(); checkConnection(); });
  $("askForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const q = $("question").value.trim();
    if (!q) return;
    $("question").value = "";
    $("examples").hidden = true;
    $("intro").open = false;
    ask(q);
  });
  $("question").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); $("askForm").requestSubmit(); }
  });
  $("btnStop").addEventListener("click", () => state.controller?.abort());
  $("bannerRetry").addEventListener("click", () => { const f = bannerRetry; hideBanner(); f?.(); });
  $("bannerClose").addEventListener("click", hideBanner);
  $("modalClose").addEventListener("click", () => $("modal").close());
  $("modal").addEventListener("click", (e) => { if (e.target === $("modal")) $("modal").close(); });
  const toggleSettings = (open) => { $("settings").hidden = !open; $("btnSettings").setAttribute("aria-expanded", String(open)); };
  $("btnSettings").addEventListener("click", () => toggleSettings($("settings").hidden));
  $("btnCloseSettings").addEventListener("click", () => toggleSettings(false));
  for (const id of SETTING_IDS) $(id).addEventListener("change", saveSettings);
  $("btnExport").addEventListener("click", exportJSON);
  $("btnClear").addEventListener("click", () => { if (confirm("이 브라우저에 저장된 기록을 모두 지울까요?")) { clearRecords(); updateRecCount(); } });
  updateRecCount();

  loadDocs().then(() => { if ($("baseUrl").value) checkConnection(); });
}

init();
