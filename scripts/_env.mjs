// 스크립트 공통: 게이트웨이 주소·키는 환경 변수로만 받는다(파일에 저장하지 않음).
//   GATEWAY_BASE=https://xxxx.ngrok-free.app/v1   GATEWAY_KEY=...   (LLM_MODEL=...)
export function gatewayEnv({ needModel = false } = {}) {
  const base = process.env.GATEWAY_BASE;
  const key = process.env.GATEWAY_KEY || "";
  const model = process.env.LLM_MODEL || "";
  if (!base) {
    console.error("GATEWAY_BASE 환경 변수가 필요합니다. 예) GATEWAY_BASE=http://127.0.0.1:8010/v1 GATEWAY_KEY=... node ...");
    process.exit(2);
  }
  if (/xxxx|실제주소/.test(base)) {
    console.error(`GATEWAY_BASE가 예시 주소입니다(${base}). Colab ⑥에 출력된 실제 ngrok 주소로 바꾸세요.`);
    process.exit(2);
  }
  if (/[^\x20-\x7e]/.test(key)) {
    console.error("GATEWAY_KEY에 한글 등 영문·숫자·기호가 아닌 글자가 있습니다. 예시 문구 대신 Colab ③에서 정한 실제 키를 넣으세요.");
    process.exit(2);
  }
  if (needModel && !model) {
    console.error("LLM_MODEL 환경 변수가 필요합니다. 예) LLM_MODEL=cyankiwi/Qwen3.5-4B-AWQ-4bit");
    process.exit(2);
  }
  return { base, key, model };
}
