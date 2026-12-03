// 자료 페이지 목록 (UE 5.4 공식 한국어판, 2026-12-03 확인). 청크 ID 접두어 = 키.
const BASE = "https://dev.epicgames.com/documentation/ko-kr/unreal-engine/";
const V = "?application_version=5.4";

export const PAGES = {
  OVR: { title: "FBX 콘텐츠 파이프라인 (개요)", url: `${BASE}fbx-content-pipeline${V}` },
  SKM: { title: "FBX 스켈레탈 메시 파이프라인", url: `${BASE}fbx-skeletal-mesh-pipeline-in-unreal-engine${V}` },
  ANM: { title: "FBX 애니메이션 파이프라인", url: `${BASE}fbx-animation-pipeline-in-unreal-engine${V}` },
  MOR: { title: "FBX 모프 타깃 파이프라인", url: `${BASE}fbx-morph-target-pipeline-in-unreal-engine${V}` },
  IMP: { title: "FBX 임포트 옵션 레퍼런스", url: `${BASE}fbx-import-options-reference-in-unreal-engine${V}` },
  LOD: { title: "스켈레탈 메시 LOD", url: `${BASE}skeletal-mesh-lods-in-unreal-engine${V}` },
};
export const PAGE_KEYS = Object.keys(PAGES);
export const pageTitle = (k) => PAGES[k]?.title || k;
