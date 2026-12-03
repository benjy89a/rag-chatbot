// build-context.mjs가 4B로 만든 문맥의 오류를 고친다(사람 검수 결과, 2026-12-03). eval/CONTEXTUAL.md "문맥 수정" 참고.
//   node scripts/fix-context.mjs   → web/data/chunks-ctx.json 덮어씀 (build-context 다시 돌린 뒤에도 같은 수정 적용)
import { readFile, writeFile } from "node:fs/promises";

const url = new URL("../web/data/chunks-ctx.json", import.meta.url);
const chunks = JSON.parse(await readFile(url, "utf8"));

// 1) 일괄 치환: 원문 IMP-001·IMP-013의 "언리얼 엔진 4"를 페이지 전체로 일반화한 것, "메시"→"메시지" 오타(F8과 같은 습관), 영문 섞임
const REPLACE = [
  [/언리얼 엔진 ?4\s*로/g, "언리얼 엔진으로"],
  [/언리얼 엔진 ?4\s*를/g, "언리얼 엔진을"],
  [/언리얼 엔진 ?4/g, "언리얼 엔진"],
  [/언리얼 엔진로/g, "언리얼 엔진으로"], // 앞 버전 치환이 남긴 조사 오류
  [/언리얼 엔진를/g, "언리얼 엔진을"],
  [/메시지/g, "메시"],
  [/스킨ning/g, "스키닝"],
];

// 2) DCC 구분이 틀린 청크는 직접 다시 쓴다. 원문에 있는 내용만 사용.
const MANUAL = {
  "SKM-010": "[문서: FBX 스켈레탈 메시 파이프라인]의 '3D 애플리케이션에서 메시 익스포트하기' 조각으로, Maya에서 메시와 조인트를 선택해 FBX 파일로 익스포트하는 절차를 다룹니다. Maya(DCC) 쪽 익스포트 절차에 해당합니다.",
  "IMP-001": "[문서: FBX 임포트 옵션 레퍼런스]의 개요 조각으로, 콘텐츠 브라우저에서 FBX를 임포트할 때 나타나는 'FBX 임포트 옵션' 대화창을 소개합니다. DCC와 무관한 언리얼 쪽 임포트 절차입니다.",
  "IMP-002": "[문서: FBX 임포트 옵션 레퍼런스]의 '스켈레탈 메시 옵션 — 메시·스켈레톤' 조각으로, 스켈레탈 메시 임포트 시 메시 임포트 여부, 콘텐츠 타입, 타기팅할 스켈레톤 같은 옵션을 다룹니다. DCC와 무관한 언리얼 쪽 임포트 옵션입니다.",
  "ANM-003": "[문서: FBX 애니메이션 파이프라인]의 '애니메이션 생성하기' 조각으로, 애니메이션을 여러 스켈레탈 메시에 재사용하는 조건과 익스포트 시 스켈레톤만 필요하다는 점을 다룹니다. 특정 DCC에 한정되지 않은 공통 규칙입니다.",
};

let changed = 0;
for (const c of chunks) {
  const before = c.context;
  if (MANUAL[c.id]) c.context = MANUAL[c.id];
  else for (const [re, to] of REPLACE) c.context = c.context.replace(re, to);
  if (c.context !== before) { changed++; console.log(`${c.id}${MANUAL[c.id] ? " (직접 수정)" : ""}: ${c.context}`); }
}
const left = chunks.filter((c) => /엔진 ?4|메시지|ning/.test(c.context)).map((c) => c.id);
if (left.length) { console.error(`남은 오류: ${left.join(",")}`); process.exit(1); }
await writeFile(url, JSON.stringify(chunks, null, 2));
console.log(`\n수정 ${changed}개 · 저장: web/data/chunks-ctx.json`);
