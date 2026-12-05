"""한 게시물에서 여러 장소를 각각 초안으로 뽑는다.

인스타 캡션·블로그 글은 한 게시물에 맛집 여러 곳을 번호나 불릿으로 적는 경우가 많다.
기존 `extractor.extract_place`는 게시물 하나에서 대표 장소 하나만 만든다. 여기서는
글을 장소 단위(번호·불릿 줄 + 바로 뒤 주소 줄)로 나눈 뒤, 덩어리마다 같은 추출기를
돌려 사용자가 체크해 한 번에 담을 수 있는 후보 목록을 만든다.

- 네트워크·AI 보완은 쓰지 않는다(`allow_ai=False`). 사용자가 기다리는 화면이라 빠르게 끝낸다.
- 상권명(성수동·연남동…)이 없고 번호·불릿도 없는 글은 여러 장소로 보지 않는다(오탐 방지).
"""

from __future__ import annotations

import re
from typing import Any

from . import extractor, geocode

# 한 게시물에서 뽑는 최대 장소 수(앱의 체크 목록도 이 안에서 보여 준다).
MAX_PLACES = 8
# 한 덩어리로 묶는 최대 줄 수(이름 + 주소 + 메모 한 줄).
MAX_BLOCK_LINES = 3
# 상호명으로 보기 어려운 줄(문장·해시태그만·너무 김)은 버린다.
MAX_NAME_LINE = 42

BULLET = re.compile(r"^\s*(?:[-•*·‣▪◦]|\d{1,2}\s*[.)]|[①②③④⑤⑥⑦⑧⑨⑩])\s*")
URL = re.compile(r"https?://|www\.", re.I)
HASHTAG_ONLY = re.compile(r"^(?:#[^\s#]+[\s,]*)+$")
SENTENCE_END = re.compile(r"(?:다|요|죠|네요|합니다|해요|였어요|같아요)\s*[.!~]*$")
# 목록에 섞인 안내문(웨이팅·주차·영업시간 등)은 장소 이름이 아니다.
NOISE = re.compile(r"웨이팅|주차|영업|휴무|예약|가격|할인|이벤트|오픈|배달|포장|전화|주소")


def _clean(line: str) -> str:
    line = BULLET.sub("", line or "").strip()
    return re.sub(r"\s+", " ", line)


def _usable(line: str) -> bool:
    """장소 이름이 될 수 있는 줄인지(주소·해시태그·문장·링크 제외)."""
    if not line or len(line) > MAX_NAME_LINE or len(line) < 2:
        return False
    if URL.search(line) or HASHTAG_ONLY.match(line):
        return False
    if not re.search(r"[가-힣A-Za-z]", line):
        return False
    return not SENTENCE_END.search(line)


def _district(line: str) -> bool:
    return bool(geocode.find_districts(line))


def _district_only(line: str) -> bool:
    """`성수동`처럼 상권명 하나만 있는 줄(가게 이름이 아니다)."""
    key = line.replace(" ", "")
    if not key:
        return False
    if any(key == name.replace(" ", "") for name in geocode.DISTRICTS):
        return True
    return any(key == alias.replace(" ", "") for alias in geocode.ALIASES)


def _split_head(line: str) -> tuple[str, str]:
    """`가게이름 - 주소` / `가게이름 | 한 줄 소개`를 이름과 나머지로 나눈다."""
    for separator in (" – ", " — ", " - ", " | ", " · ", " : ", ": "):
        if separator not in line:
            continue
        left, right = (part.strip() for part in line.split(separator, 1))
        if len(left) >= 2 and _usable(left) and not _district_only(left):
            return left, right
    return line, ""


def _is_address(line: str) -> bool:
    """이름 줄 뒤에 붙는 주소·동네 줄."""
    if not line or len(line) > 60:
        return False
    return bool(
        re.search(r"(?:로|길|동|구|시|군)\s*\d*", line)
        or re.match(r"^[가-힣]{2,6}\s+[가-힣]{2,8}(?:동|읍|면)", line)
    )


def split_blocks(text: str, limit: int = MAX_PLACES) -> list[str]:
    """글을 장소 덩어리로 나눈다. 번호·불릿이 없으면 상권명이 있는 짧은 줄만 쓴다."""
    entries = [(BULLET.match(raw), _clean(raw)) for raw in (text or "").splitlines() if raw.strip()]
    entries = [(mark, line) for mark, line in entries if line]
    bullet_mode = any(mark for mark, _line in entries)

    blocks: list[list[str]] = []
    current: list[str] = []
    for mark, line in entries:
        strong = bool(mark) if bullet_mode else False
        start = strong or (not bullet_mode and _usable(line) and _district(line))
        if start:
            if current:
                blocks.append(current)
            current = [line]
        elif current and len(current) < MAX_BLOCK_LINES and (_is_address(line) or _district(line)):
            current.append(line)
        else:
            if current:
                blocks.append(current)
            current = []
    if current:
        blocks.append(current)

    result: list[str] = []
    for block in blocks:
        head, tail = _split_head(block[0])
        if not _usable(head):
            continue
        # 주소만 있는 줄(상호명 없음)은 건너뛴다.
        if len(block) == 1 and not tail and _is_address(head) and not _district(head):
            continue
        lines = [head, *([tail] if tail else []), *block[1:]]
        result.append("\n".join(lines))
        if len(result) >= limit:
            break
    return result


def extract_many(url: str | None, text: str | None, limit: int = MAX_PLACES) -> dict[str, Any]:
    """여러 장소 후보를 만든다. 후보가 2곳 미만이면 빈 목록과 이유를 돌려준다."""
    source_url = (url or "").strip() or None
    platform = extractor.detect_source_platform(source_url) if source_url else "none"
    blocks = split_blocks(text or "", limit)
    items: list[dict[str, Any]] = []
    seen: set[str] = set()
    for block in blocks:
        try:
            result = extractor.extract_place(text=block, allow_ai=False, allow_network=False)
        except Exception:  # 한 덩어리의 실패가 나머지를 막지 않는다.
            continue
        draft = result.get("draft") or {}
        name = (draft.get("name") or "").strip()
        if not name or name == "이름 미확인" or NOISE.search(name):
            continue
        key = f"{name.casefold()}|{(draft.get('region') or '').strip()}"
        if key in seen:
            continue
        seen.add(key)
        draft["source_url"] = source_url
        draft["source_platform"] = platform if platform != "none" else draft.get("source_platform")
        draft["source_text"] = block
        items.append({
            "draft": draft,
            "confidence": result.get("confidence") or 0,
            "warnings": result.get("warnings") or [],
            "needs_review": result.get("needs_review") or [],
        })
    reason = None
    if len(items) < 2:
        reason = "single"
    return {
        "items": items,
        "count": len(items),
        "reason": reason,
        "source_platform": platform,
        "source_url": source_url,
    }
