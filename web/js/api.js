// OpenAI 호환 API 공통: 헤더, 오류 분류, SSE 스트리밍. 브라우저·Node 공용.

export class ApiError extends Error {
  /** kind: network | auth | notfound | ratelimit | server | timeout | badrequest | http | aborted | protocol */
  constructor(kind, message, { status = 0, retryAfter = null, detail = "" } = {}) {
    super(message);
    this.kind = kind;
    this.status = status;
    this.retryAfter = retryAfter;
    this.detail = detail;
  }
}

export const ERROR_GUIDE = {
  network: "서버에 연결하지 못했습니다. 주소(/v1까지)를 확인하세요. Colab이면 셀과 ngrok 터널이 켜져 있는지·주소가 바뀌지 않았는지, 로컬이면 Ollama가 실행 중인지 확인하세요.",
  auth: "401 인증 오류입니다. 게이트웨이 키(Colab의 GATEWAY_KEY)를 확인하세요.",
  notfound: "404 오류입니다. 주소 끝의 /v1 경로와 모델명을 확인하세요(없는 모델은 보통 404).",
  ratelimit: "429 요청이 너무 많습니다. 잠시 후 다시 시도하세요.",
  server: "서버 오류(5xx)입니다. 잠시 후 다시 시도하세요. Colab 로그를 확인하세요.",
  timeout: "응답 없음: 모델이 생각 중일 수 있습니다. 잠시 기다리거나 다시 시도하세요.",
  badrequest: "400 잘못된 요청입니다. 모델이 일부 옵션을 지원하지 않을 수 있습니다.",
  http: "예상하지 못한 HTTP 오류입니다.",
  aborted: "중지했습니다.",
  protocol: "응답 형식이 올바르지 않습니다.",
};

export function normalizeBase(url) {
  return (url || "").trim().replace(/\/+$/, "");
}

/**
 * ngrok-skip-browser-warning은 ngrok 주소에만 붙인다.
 * 다른 서버(예: Ollama)는 이 헤더를 CORS 사전 요청에서 허용하지 않아 브라우저가 요청을 막는다.
 */
export function headers(key, url = "") {
  const h = { "Content-Type": "application/json" };
  if (/ngrok/i.test(url)) h["ngrok-skip-browser-warning"] = "1";
  if (key) h.Authorization = `Bearer ${key}`;
  return h;
}

function classifyStatus(status) {
  if (status === 401 || status === 403) return "auth";
  if (status === 404) return "notfound";
  if (status === 429) return "ratelimit";
  if (status === 400 || status === 422) return "badrequest";
  if (status >= 500) return "server";
  return "http";
}

async function errorFromResponse(res) {
  let detail = "";
  try {
    const t = await res.text();
    try {
      const j = JSON.parse(t);
      detail = j?.error?.message || j?.detail || j?.message || t;
    } catch {
      detail = t.slice(0, 300);
    }
  } catch { /* ignore */ }
  // ngrok 자체 오류 페이지(HTML): 터널이 꺼졌거나 주소가 바뀐 경우가 대부분. 게이트웨이까지 가지 못한 것.
  const ngrokCode = /ERR_NGROK_\d+/.exec(detail)?.[0] || res.headers.get("ngrok-error-code");
  if (ngrokCode || (/ngrok/i.test(res.url) && /^\s*<!DOCTYPE html/i.test(detail))) {
    return new ApiError("network", "ngrok 터널에 연결되지 않습니다. Colab이 꺼졌거나 ⑥을 다시 실행해 주소가 바뀌었을 수 있습니다. Colab ⑥의 최신 주소를 확인하세요.",
      { status: res.status, detail: `HTTP ${res.status}${ngrokCode ? ` · ${ngrokCode}` : ""} (ngrok 응답, 게이트웨이 아님)` });
  }
  const kind = classifyStatus(res.status);
  const ra = res.headers.get("retry-after");
  return new ApiError(kind, `HTTP ${res.status}`, { status: res.status, retryAfter: ra, detail: String(detail) });
}

/** fetch + 오류 분류. timeoutMs는 응답 헤더가 올 때까지의 시간 제한. */
export async function request(url, { method = "GET", key, body, signal, timeoutMs = 60000 } = {}) {
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort("user");
  if (signal) {
    if (signal.aborted) throw new ApiError("aborted", ERROR_GUIDE.aborted);
    signal.addEventListener("abort", onAbort, { once: true });
  }
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; ctrl.abort("timeout"); }, timeoutMs);
  try {
    const res = await fetch(url, {
      method,
      headers: headers(key, url),
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: ctrl.signal,
    });
    if (!res.ok) throw await errorFromResponse(res);
    // 성공 시 abort 연결을 유지한다: 본문 스트림을 읽는 동안에도 중지 버튼이 fetch를 끊어야 하므로.
    return res;
  } catch (e) {
    signal?.removeEventListener?.("abort", onAbort);
    if (e instanceof ApiError) throw e;
    if (timedOut) throw new ApiError("timeout", ERROR_GUIDE.timeout);
    if (signal?.aborted) throw new ApiError("aborted", ERROR_GUIDE.aborted);
    throw new ApiError("network", ERROR_GUIDE.network, { detail: String(e?.message || e) });
  } finally {
    clearTimeout(timer); // 헤더 수신까지의 시간 제한만 해제(스트림 유휴 시간은 streamChat이 관리)
  }
}

export async function listModels(base, key, signal) {
  const res = await request(`${normalizeBase(base)}/models`, { key, signal, timeoutMs: 20000 });
  const j = await res.json().catch(() => null);
  if (!j || !Array.isArray(j.data)) {
    throw new ApiError("protocol", "모델 목록이 JSON이 아닙니다. ngrok 안내 페이지가 왔거나 주소가 잘못되었을 수 있습니다.");
  }
  return j;
}

/**
 * /chat/completions 스트리밍.
 * onDelta(text) — content 조각, onReasoning(text) — 생각 조각(표시만)
 * 반환: { text, status: "done" | "aborted" | "cut", finishReason }
 * 시작 전 HTTP/연결 오류는 ApiError throw. 스트림 도중 오류는 { status:"error", error } 로 반환(부분 답변 유지).
 */
export async function streamChat({ base, key, model, messages, extra = {}, signal, onDelta, onReasoning,
  firstByteTimeoutMs = 180000, idleTimeoutMs = 120000 }) {
  const body = { model, messages, stream: true, ...extra };
  const res = await request(`${normalizeBase(base)}/chat/completions`, {
    method: "POST", key, body, signal, timeoutMs: firstByteTimeoutMs,
  });
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  let text = "";
  let finishReason = null;
  let idleTimer;
  let idleFired = false;
  const resetIdle = () => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => { idleFired = true; reader.cancel("idle").catch(() => {}); }, idleTimeoutMs);
  };
  resetIdle();
  try {
    for (;;) {
      let chunk;
      try {
        chunk = await reader.read();
      } catch (e) {
        if (signal?.aborted) return { text, status: "aborted", finishReason };
        if (idleFired) return { text, status: "error", error: new ApiError("timeout", ERROR_GUIDE.timeout), finishReason };
        return { text, status: "error", error: new ApiError("network", "응답을 읽는 중 연결이 끊겼습니다.", { detail: String(e) }), finishReason };
      }
      if (chunk.done) break;
      resetIdle();
      buf += decoder.decode(chunk.value, { stream: true });
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).replace(/\r$/, "");
        buf = buf.slice(nl + 1);
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (!data) continue;
        if (data === "[DONE]") return { text, status: "done", finishReason };
        let j;
        try { j = JSON.parse(data); } catch { continue; }
        if (j.error) {
          return { text, status: "error", finishReason,
            error: new ApiError("server", "스트림에 오류 프레임이 왔습니다.", { detail: j.error.message || JSON.stringify(j.error) }) };
        }
        const ch = j.choices?.[0];
        const d = ch?.delta || {};
        const reasoning = d.reasoning_content ?? d.reasoning;
        if (typeof reasoning === "string" && reasoning) onReasoning?.(reasoning);
        if (typeof d.content === "string" && d.content) {
          text += d.content;
          onDelta?.(d.content, text);
        }
        if (ch?.finish_reason) finishReason = ch.finish_reason;
      }
    }
  } finally {
    clearTimeout(idleTimer);
  }
  if (signal?.aborted) return { text, status: "aborted", finishReason };
  if (idleFired) return { text, status: "error", error: new ApiError("timeout", ERROR_GUIDE.timeout), finishReason };
  return { text, status: "cut", finishReason }; // [DONE] 없이 종료
}

/** 비스트리밍 /chat/completions (판정용). */
export async function completeChat({ base, key, model, messages, extra = {}, signal, timeoutMs = 180000 }) {
  const res = await request(`${normalizeBase(base)}/chat/completions`, {
    method: "POST", key, body: { model, messages, stream: false, ...extra }, signal, timeoutMs,
  });
  const j = await res.json().catch(() => null);
  if (!j) throw new ApiError("protocol", "판정 응답이 JSON이 아닙니다.");
  return j;
}
