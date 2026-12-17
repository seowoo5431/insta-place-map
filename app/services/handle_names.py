"""인스타그램 핸들에서 상호명 **후보**만 뽑는다 (10차 A, 구름이).

왜 확정이 아니라 후보인가
- 2026-12-18 이미지 200장 실측에서 인스타 묶음 상호명이 46.3%였고, 이름이 빈 장의 대부분은
  이름이 **캡션 본문이 아니라 계정 핸들**에만 있었다(`@성수온실성수본점_34`).
- 그런데 세트의 핸들은 이미지 생성기가 이름으로 합성한 것이라, 핸들 규칙을 적용하면
  상호명이 46.3% → 80~92%까지 오르는 것처럼 보인다. **이 숫자는 합성 세트의 상한**이다.
- 같은 80곳의 **실제 계정 핸들 80개**로 같은 규칙을 돌리면 후보가 0건이다. 80개 모두
  `coco._records`, `jack__foodie` 같은 사람 계정 아이디였고, 한글 상호명이 든 핸들은 없었다.
  그래서 실사용 개선 폭은 0에 가깝고, 핸들을 이름으로 **확정하면 오탐만 늘어난다**.
- 결론(피클 판단): 핸들 후보는 ① 한글 핸들에서만, ② 본문에서 이름을 못 읽었을 때만,
  ③ `needs_review: name` 으로 내려 사용자가 한 번 보게 한다. 자동 확정·자동 저장은 하지 않는다.

규칙
1. 앞의 `@` 를 뗀다.
2. 끝의 `_숫자`·`.숫자`·`-숫자`(계정 일련번호)를 뗀다.
3. `._-` 로 나눈 토큰에서 지역 접미사(`seoul`, `korea`, `kr`, `서울`, `부산` …)와
   흔한 계정 단어(`food`, `eats`, `daily`, `records`, `official` …)를 끝·앞에서 뗀다.
4. 남은 토큰에 **한글이 있어야** 후보로 인정한다(라틴 핸들은 상호명 후보로 쓰지 않는다).
5. 2~30자.
"""

from __future__ import annotations

import re
from typing import Any

# 계정 주인을 가리키는 흔한 단어 — 가게 이름일 수 없다.
GENERIC_TOKENS: frozenset[str] = frozenset({
    "food", "foodie", "eat", "eats", "eating", "daily", "day", "life", "trip", "travel",
    "diary", "vlog", "record", "records", "log", "love", "style", "mood", "moment", "moments",
    "pic", "pics", "photo", "photos", "story", "stories", "blog", "tv", "official", "the",
    "my", "me", "real", "happy", "ok", "coffee", "cafe", "seoulfood", "yamang", "fork",
})
# 지역 접미사 — 이름 뒤에 붙는 동네·나라 이름.
REGION_SUFFIX: frozenset[str] = frozenset({
    "seoul", "busan", "daegu", "daejeon", "incheon", "gwangju", "ulsan", "jeju",
    "korea", "kr", "서울", "부산", "대구", "대전", "인천", "광주", "울산", "제주",
})
TRAILING_NUMBER = re.compile(r"[._-]\d{1,4}$")
SEPARATORS = re.compile(r"[._\-]+")
HANGUL = re.compile(r"[가-힣]")


def clean_handle(handle: str | None) -> str:
    """`@` 와 계정 일련번호를 뗀 기본 문자열."""
    text = str(handle or "").strip().lstrip("@").strip()
    text = TRAILING_NUMBER.sub("", text)
    return text.strip("._-")


def handle_name_candidate(handle: str | None) -> dict[str, Any] | None:
    """핸들 → 상호명 후보. 후보로 볼 수 없으면 `None`.

    돌려주는 값: `{"candidate": str, "confidence": float, "source": "handle"}`
    (confidence 는 고정 0.6 — 확정이 아니라 "확인 필요" 후보라는 표시다.)
    """
    text = clean_handle(handle)
    if not text:
        return None
    tokens = [token for token in SEPARATORS.split(text) if token]
    # 끝·앞의 지역·계정 단어를 뗀다(`cafe_ondo_seoul` → `ondo`).
    while tokens and tokens[-1].lower() in (GENERIC_TOKENS | REGION_SUFFIX):
        tokens.pop()
    while tokens and tokens[0].lower() in (GENERIC_TOKENS | REGION_SUFFIX):
        tokens.pop(0)
    if not tokens:
        return None
    joined = "".join(tokens)
    if not HANGUL.search(joined):
        # 라틴 핸들은 상호명 후보로 쓰지 않는다(실측 80/80이 사람 계정 아이디였다).
        return None
    # 한글 핸들은 띄어쓰기 없이 붙여 쓴 이름이다(`성수온실성수본점`).
    candidate = re.sub(r"\s+", "", joined)
    if not 2 <= len(candidate) <= 30:
        return None
    return {"candidate": candidate, "confidence": 0.6, "source": "handle"}


def apply_handle_candidate(
    draft: dict[str, Any],
    handle: str | None,
    *,
    handle_was_read: bool = True,
) -> dict[str, Any] | None:
    """초안에 이름이 비어 있을 때만 핸들 후보를 넣는다.

    - 본문에서 읽은 이름이 있으면 **손대지 않는다**(본문 우선).
    - 넣었으면 `name_source="handle"`, `name_candidate=True` 를 남겨 앱이 `확인 필요`로 보이게 한다.
    """
    if not handle_was_read or draft.get("name"):
        return None
    candidate = handle_name_candidate(handle)
    if not candidate:
        return None
    draft["name"] = candidate["candidate"]
    draft["name_source"] = "handle"
    draft["name_candidate"] = True
    return candidate
