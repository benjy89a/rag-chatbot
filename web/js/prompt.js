// 답변 프롬프트 조립. 청크는 [ID | section] 본문 형식, URL은 넣지 않는다(출처 칩에서만 연다).

export const REFUSAL_TEXT =
  "제공된 UE 5.4 FBX 스켈레탈 메시·애니메이션 관련 공식 문서에는 해당 내용이 없습니다.";

// 답변 길이 상한. 4B 모델이 같은 문장을 반복하는 루프에 빠지면 vLLM max-model-len(100k)까지 생성을 멈추지 않는다(colab-v2 Q7, F16).
// 가장 긴 정상 답변(Q15, 약 1,500자)도 1,000토큰 안쪽이라 여유를 둔 값.
export const ANSWER_MAX_TOKENS = 1536;

export const PROMPT_VARIANTS = {
  base: "기본",
  short: "길이 제한 강화",
  strictCite: "인용 규칙 강화",
};

export function nowKST(date = new Date()) {
  const s = date.toLocaleString("ko-KR", {
    timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit",
    weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false,
  });
  return `${s} (KST)`;
}

// 자료 형식. 0.8b가 "[ID | 섹션]" 머리말째 청크를 베껴 쓰는 문제(small-base Q5·Q12·Q15)를 보려고 나눴다.
//   header: [ID | 섹션] 본문 (기본)
//   idonly: [ID] 본문 (섹션 이름 없음)
//   tag:    <doc id="ID">본문</doc> (답변에 쓰는 [ID] 형식과 겉모양을 다르게)
export const CHUNK_FORMATS = { header: "[ID | 섹션]", idonly: "[ID]", tag: "<doc id>" };

export function formatChunks(results, format = "header") {
  return results.map(({ chunk: c }) => {
    if (format === "idonly") return `[${c.id}] ${c.text}`;
    if (format === "tag") return `<doc id="${c.id}">\n${c.text}\n</doc>`;
    return `[${c.id} | ${c.section}] ${c.text}`;
  }).join("\n\n");
}

const FORMAT_DESC = {
  header: "각 조각은 [ID | 섹션] 머리말로 시작합니다.",
  idonly: "각 조각은 [ID] 머리말로 시작합니다.",
  tag: '각 조각은 <doc id="ID"> … </doc> 로 감싸여 있습니다. 답변에는 이 태그를 쓰지 않습니다.',
};

export const REFUSAL_TOPICS = "다룰 수 있는 주제: FBX 익스포트·임포트 절차, FBX 임포트 옵션, 바인딩, 피벗 포인트, 트라이앵글화, LOD 생성·감소, 모프 타깃, 애니메이션 익스포트·임포트";

/** 코드 거절: 약한 근거일 때 모델을 부르지 않고 규칙 7의 두 줄을 그대로 낸다.
 *  작은 모델(0.8b)은 약한 근거 경고를 받아도 가까운 청크를 나열했다(small-base Q12·Q18). */
export const CODE_REFUSAL_ANSWER = `${REFUSAL_TEXT}\n${REFUSAL_TOPICS}`;

export function buildMessages({ question, results, weak, variant = "base", chunkFormat = "header", now = new Date() }) {
  const rules = [
    "당신은 Maya·Blender에서 Unreal Engine 5.4로 FBX 스켈레탈 메시와 애니메이션을 넘기는 과정을 안내하는 도우미입니다.",
    `사용자 메시지의 [자료]는 Unreal Engine 5.4 공식 한국어 문서(FBX 스켈레탈 메시·애니메이션·모프 타깃 파이프라인, FBX 임포트 옵션 레퍼런스, 스켈레탈 메시 LOD, FBX 콘텐츠 파이프라인 개요)에서 뽑은 조각입니다. ${FORMAT_DESC[chunkFormat] || FORMAT_DESC.header}`,
    "규칙 1. 자료에 있는 내용만 한국어로 답합니다. 자료에 없는 사실·옵션 이름·수치는 지어내지 않습니다.",
    "규칙 2. 근거로 쓴 조각의 ID를 문장 끝에 대괄호로 표시합니다. 형식은 [SKM-010] 처럼 ID만 쓰고, 섹션 이름이나 '|'는 넣지 않습니다. 자료 목록에 없는 ID는 쓰지 않습니다.",
    "규칙 3. 조각을 그대로 복사하지 말고 질문에 필요한 내용만 골라 단계나 요점으로 정리합니다.",
    "규칙 4. 질문의 일부만 자료에 있으면, 있는 부분은 ID와 함께 답하고 없는 부분은 '이 부분은 자료에 없습니다'라고 따로 밝힙니다.",
    "규칙 5. 자료의 Maya 절차는 Maya에 대한 것입니다. Blender 전용 메뉴나 익스포터 설정은 자료에 없으므로 지어내지 말고 자료에 없다고 밝힙니다. 단, 언리얼 쪽 임포트 절차·임포트 옵션처럼 DCC와 무관한 내용이 자료에 있으면 규칙 4에 따라 그 부분은 ID와 함께 답합니다.",
    "규칙 6. 두 조각의 서술이 다르면 둘 다 인용하고 하나를 골라 단정하지 않습니다.",
    `규칙 7. 질문에 대한 답이 자료에 전혀 없으면(날씨, 다른 언리얼 기능 등) 다른 말 없이 아래 두 줄만 그대로 출력합니다.\n${REFUSAL_TEXT}\n${REFUSAL_TOPICS}`,
  ];
  if (variant === "short") rules.push("답변은 3문장 이내로 짧게 씁니다.");
  if (variant === "strictCite") rules.push("인용 없는 문장을 쓰지 않습니다. 모든 사실 문장 끝에 [ID]가 있어야 합니다.");
  if (weak) rules.push("주의: 검색된 조각의 유사도가 낮습니다. 자료에 직접 근거가 있을 때만 짧게 답하고, 없으면 규칙 7을 따릅니다.");
  rules.push(`현재 시각: ${nowKST(now)}. 오늘·내일·다음 주 같은 상대 시간 표현은 이 시각 기준으로 해석합니다.`);

  const system = rules.join("\n");
  const user = `[자료]\n${formatChunks(results, chunkFormat)}\n\n[질문]\n${question}`;
  return [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
}

/** 답변에서 [ID] 인용을 뽑아 검색 결과에 있는지 확인. "[SKM-001, ANM-002]" 형식도 처리. */
export function extractCitations(answer, results) {
  const found = [];
  const groups = answer.match(/\[[^\]\n]{1,80}\]/g) || [];
  for (const g of groups) {
    for (const m of g.matchAll(/\b([A-Z]{3}-\d{3})\b/g)) found.push(m[1]);
  }
  const unique = [...new Set(found)];
  const retrieved = new Set(results.map((r) => r.chunk.id));
  return {
    ids: unique,
    valid: unique.filter((id) => retrieved.has(id)),
    invalid: unique.filter((id) => !retrieved.has(id)),
  };
}
