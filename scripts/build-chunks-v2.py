"""추가 문서 4개(IMP·MOR·LOD·OVR)의 청크를 원문 블록 번호로 조립해 web/data/chunks.json에 덧붙인다.

원문 블록: Epic 문서 HTML을 문서 순서대로 h/p/li/tr 단위로 뽑은 것(scratchpad/extract.py).
청크 text = 지정한 블록의 원문을 그대로 이어 붙인 것. 표 행은 "옵션: 설명"으로, 하위 표 행은 "- 옵션: 설명"으로 붙인다.
사용: python scripts/build-chunks-v2.py <블록 JSON 폴더>
"""
import json, pathlib, re, sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = pathlib.Path(sys.argv[1])
CHECKED = "2026-12-03"
BASE = "https://dev.epicgames.com/documentation/ko-kr/unreal-engine/{slug}?application_version=5.4"

PAGES = {
    "IMP": "fbx-import-options-reference-in-unreal-engine",
    "MOR": "fbx-morph-target-pipeline-in-unreal-engine",
    "LOD": "skeletal-mesh-lods-in-unreal-engine",
    "OVR": "fbx-content-pipeline",
}

# (id, section, dcc, anchor, [블록 번호], {번호: "sub"(하위 표 행)})
SPEC = {
 "OVR": [
  ("OVR-001", "FBX 콘텐츠 파이프라인 개요", "common", None, [0, 1]),
  ("OVR-002", "FBX 임포트 파이프라인의 이점", "common", None, [2, 3, 4, 5, 6]),
 ],
 "IMP": [
  ("IMP-001", "FBX 임포트 옵션 개요", "common", None, [0, 1]),
  ("IMP-002", "스켈레탈 메시 옵션 — 메시·스켈레톤", "common", "스켈레탈메시옵션", [25, 28, 29, 30, 31]),
  ("IMP-003", "스켈레탈 메시 옵션 — 버텍스 컬러·레퍼런스 포즈", "common", "스켈레탈메시옵션", [32, 33, 34, 35]),
  ("IMP-004", "스켈레탈 메시 옵션 — 스무딩·모프 타깃·LOD", "common", "스켈레탈메시옵션", [36, 37, 38, 39]),
  ("IMP-005", "스켈레탈 메시 옵션 — 노멀 임포트 메서드", "common", "스켈레탈메시옵션", [40, (41, "sub"), (42, "sub"), (43, "sub"), 44]),
  ("IMP-006", "스켈레탈 메시 옵션 — 피직스 에셋", "common", "스켈레탈메시옵션", [45, 46]),
  ("IMP-007", "애니메이션 옵션 — 스켈레톤·애니메이션 임포트", "common", "애니메이션옵션", [48, 51, 53]),
  ("IMP-008", "애니메이션 옵션 — 애니메이션 길이·프레임 범위", "common", "애니메이션옵션", [54, (55, "sub"), (56, "sub"), (57, "sub"), 59, (60, "sub"), (61, "sub")]),
  ("IMP-009", "애니메이션 옵션 — 샘플 레이트", "common", "애니메이션옵션", [62, 63]),
  ("IMP-010", "애니메이션 옵션 — 커스텀 어트리뷰트·커브", "common", "애니메이션옵션", [64, 65, 66, 67, 68, 69]),
  ("IMP-011", "애니메이션 옵션 — 모프 타깃 커브·로컬 트랜스폼·이름", "common", "애니메이션옵션", [70, 71, 72, 73]),
  ("IMP-012", "트랜스폼 옵션", "common", "트랜스폼", [75, 77, 78, 79]),
  ("IMP-013", "기타 옵션 — 좌표계·단위 변환", "common", "기타", [81, 83, 84, 85, 86]),
  ("IMP-014", "머티리얼 옵션 — 위치 검색", "common", "머티리얼옵션", [88, 91, (92, "sub"), (93, "sub"), (94, "sub"), (95, "sub")]),
  ("IMP-015", "머티리얼 옵션 — 머티리얼 임포트 메서드", "common", "머티리얼옵션", [96, (97, "sub"), (98, "sub"), (99, "sub")]),
  ("IMP-016", "머티리얼 옵션 — 텍스처", "common", "머티리얼옵션", [100, 101, 102]),
  ("IMP-017", "명명 규칙 — 스켈레탈 메시", "common", "명명규칙", [104, 106, 107, 110]),
  ("IMP-018", "명명 규칙 — 애니메이션 시퀀스·모프 타깃", "common", "명명규칙", [104, 106, 107, 111, 112]),
 ],
 "MOR": [
  ("MOR-001", "모프 타깃이란", "common", None, [0]),
  ("MOR-002", "FBX 모프 타깃 애니메이션", "common", None, [1]),
  ("MOR-003", "FBX 모프 타깃 파이프라인 개요", "common", None, [2, 4]),
  ("MOR-004", "모프 타깃 명명하기", "maya", "명명하기", [7, 8]),
  ("MOR-005", "모프 타깃 구성하기 (Maya 블렌드셰이프)", "maya", "모프타깃구성하기", [11, 12, 13, 14, 15, 16, 17]),
  ("MOR-006", "모프 타깃 익스포트하기 (Maya)", "maya", "모프타깃익스포트하기", [27, 28, 29, 30]),
  ("MOR-007", "모프 타깃 임포트하기", "common", "모프타깃임포트하기", [37, 39, 40, 41]),
 ],
 "LOD": [
  ("LOD-001", "스켈레탈 메시 LOD 개요", "common", None, [0]),
  ("LOD-002", "LOD 생성 전제 조건", "common", "전제조건", [2, 3, 4]),
  ("LOD-003", "LOD 생성하기 — DCC에서 만든 LOD와의 관계", "common", "lod생성하기", [6, 7]),
  ("LOD-004", "LOD 생성 — LOD 수와 변경사항 적용", "common", "lod생성", [9, 10, 11, 12, 13, 14]),
  ("LOD-005", "LOD 생성 — 재생성과 [생성됨] 표시", "common", "lod생성", [16, 17, 18]),
  ("LOD-006", "우선순위를 가질 본(Bones to Prioritize)", "common", "우선순위를가질본(bonestoprioritize)", [20, 22, 23, 24, 25, 26]),
  ("LOD-007", "메시 에지 잠금", "common", "메시에지잠금", [29, 30]),
  ("LOD-008", "종료 기준", "common", "종료기준", [32, 33]),
  ("LOD-009", "볼류메트릭 보정", "common", "볼류메트릭보정", [39, 40]),
  ("LOD-010", "본 감소", "common", "본감소", [44, 45, 46, 47, 48]),
  ("LOD-011", "LOD 정보 — LOD 이력 현상·우선순위 가중치", "common", "lod정보", [60, 63]),
  ("LOD-012", "스켈레탈 메시 감소 툴 — 종료 기준 옵션", "common", "스켈레탈메시감소툴-2", [73]),
  ("LOD-013", "스켈레탈 메시 LOD 콘솔 명령", "common", "콘솔명령", [89, 91, 92]),
 ],
}

def row(text, sub=False):
    """표 행 'A | B | 옵션 | 설명' → 'A: B' (머리글 반복 꼬리 제거)."""
    cells = [x.strip() for x in re.split(r"\s*\|\s*", text)]
    while len(cells) >= 2 and cells[-2:] == ["옵션", "설명"]:
        cells = cells[:-2]
    cells = [c for c in cells if c]
    s = cells[0] + (": " + " ".join(cells[1:]) if len(cells) > 1 else "")
    return ("- " if sub else "") + s

def build():
    out = []
    for page, items in SPEC.items():
        blocks = json.load(open(SRC / f"{PAGES[page]}.json", encoding="utf-8"))
        for cid, section, dcc, anchor, idx in items:
            parts = []
            for it in idx:
                i, kind = (it if isinstance(it, tuple) else (it, None))
                b = blocks[i]
                if dcc == "common" and b.get("tab") not in (None, "maya"):
                    raise SystemExit(f"{cid}: 블록 {i}는 {b['tab']} 탭")
                t = b["text"]
                if b["tag"] == "tr":
                    t = row(t, kind == "sub")
                t = re.sub(r"^\*\s*", "", t)  # 탭 안의 '* ' 글머리 제거
                # PRD 7.2: Maya 탭 내용은 'Maya에서는'을 명시 — 탭 블록이 시작되는 첫 자리에만 붙인다
                if b.get("tab") == "maya" and not any(p.startswith("Maya") for p in parts if p.startswith("Maya")) \
                        and not any(blocks[j if isinstance(j, int) else j[0]].get("tab") == "maya" for j in idx[:idx.index(it)]) \
                        and not t.startswith("Maya"):
                    t = "Maya에서는 " + t
                parts.append(t)
            text = " ".join(parts)
            url = BASE.format(slug=PAGES[page]) + (f"#{anchor}" if anchor else "")
            out.append({"id": cid, "page": page, "section": section, "dcc": dcc, "text": text, "url": url, "checkedAt": CHECKED})
    return out

new = build()
path = ROOT / "web" / "data" / "chunks.json"
chunks = [c for c in json.load(open(path, encoding="utf-8")) if c["page"] not in PAGES]
chunks += new
json.dump(chunks, open(path, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
short = [(c["id"], len(c["text"])) for c in new if len(c["text"]) < 120]
print(f"추가 {len(new)}개, 전체 {len(chunks)}개, 120자 미만: {short or '없음'}")
for c in new:
    print(f"{c['id']} [{c['dcc']}] {len(c['text'])}자 · {c['section']}")
