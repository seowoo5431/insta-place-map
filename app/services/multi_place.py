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
# `🐓 골목식당` 다음 줄 `📍 제주 제주시 중앙로 63-9` 꼴 목록(11차 B, 실측 #14).
ADDRESS_LINE_MARKER = re.compile(
    r"^\s*(?:[📍📌🏠🏡🗺📚🔖🚩⛳🏷▪▫•·▶►➤]|[-–—]\s*)\s*"
)
EMOJI_PREFIX = re.compile(
    "["
    "\U0001f300-\U0001faff\U00002600-\U000027bf\U0001f000-\U0001f2ff"
    "\U0001f1e6-\U0001f1ff\U00002b00-\U00002bff\U0000fe0f\U0000200d"
    "]+"
)


def _address_pair_blocks(text: str) -> list[str]:
    """`이모지+상호` 줄 바로 뒤에 `📍 주소` 줄이 오는 목록을 덩어리로 묶는다.

    실측 #14(제주 맛집 9곳)는 번호·불릿 없이 `🐓 골목식당 / 📍 주소`가 반복되던 글이다.
    예전에는 주소 줄만 덩어리로 잡혀 이름이 하나도 추출되지 않았다(0곳).
    """
    lines = [re.sub(r"^\d{1,2}:\d{2}(?::\d{2})?\s*", "", line).strip() for line in (text or "").splitlines()]
    lines = [line for line in lines if line]
    blocks: list[str] = []
    index = 0
    while index < len(lines) - 1:
        name_line, next_line = lines[index], lines[index + 1]
        if ADDRESS_LINE_MARKER.match(next_line) and extractor._address_from(ADDRESS_LINE_MARKER.sub("", next_line)):
            name = re.sub(r"\s+", " ", EMOJI_PREFIX.sub("", name_line)).strip(" -·/,;")
            if (
                2 <= len(name) <= 30
                and not URL.search(name)
                and not HASHTAG_ONLY.match(name)
                and not SENTENCE_END.search(name)
                and not extractor._address_from(name)
                and not extractor._is_event_place_name(name)
            ):
                blocks.append(f"{name}\n{next_line}")
                index += 2
                continue
        index += 1
    return blocks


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
    paired = _address_pair_blocks(text)
    if len(paired) >= 2:
        return paired[:limit]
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
        if not _usable(head) or extractor._is_event_place_name(head):
            continue
        # 주소만 있는 줄(상호명 없음)은 건너뛴다.
        if len(block) == 1 and not tail and _is_address(head) and not _district(head):
            continue
        lines = [head, *([tail] if tail else []), *block[1:]]
        result.append("\n".join(lines))
        if len(result) >= limit:
            break
    return result


def extract_many(
    url: str | None,
    text: str | None,
    limit: int = MAX_PLACES,
    *,
    fetcher: extractor.MetaFetcher | None = None,
    instagram_oembed_fetcher: extractor.OEmbedFetcher | None = None,
    allow_network: bool | None = None,
) -> dict[str, Any]:
    """여러 장소 후보를 만든다. 후보가 2곳 미만이면 빈 목록과 이유를 돌려준다.

    11차 B: 요청한 limit 안에서만 보여 주되, 글에 있는 전체 장소 수(`total`)와
    아직 보여 주지 못한 수(`remaining`)를 함께 내려 부분 저장 상태를 알 수 있게 한다.
    2026-12-24: URL만 받으면(캡션 없음) 인스타 공개 게시물 링크에서 단일 `extract`와
    같은 안전 경로로 캡션을 보충한다. 캡션이 함께 오면 예전처럼 네트워크를 타지 않는다.
    """
    source_url = (url or "").strip() or None
    platform = extractor.detect_source_platform(source_url) if source_url else "none"
    body = (text or "").strip()
    fetched_source: str | None = None
    fetch_warnings: list[str] = []
    if not body and source_url and platform == "instagram":
        fetched = extractor.fetch_instagram_caption(
            source_url,
            fetcher=fetcher,
            instagram_oembed_fetcher=instagram_oembed_fetcher,
            allow_network=allow_network,
        )
        body = str(fetched.get("text") or "")
        fetched_source = fetched.get("fetched_source")
        fetch_warnings = list(fetched.get("warnings") or [])
    all_blocks = split_blocks(body, limit=max(100, limit))
    total_blocks = len(all_blocks)
    blocks = all_blocks[:limit]
    items: list[dict[str, Any]] = []
    seen: set[str] = set()
    # 13차 P1: 목록에 못 올린 덩어리도 **볼 수 있게** 머리줄을 남긴다.
    # 12차 캡처 05는 `9곳 중 4곳`이라고만 적혀 나머지 5곳을 볼 방법이 없었다.
    unreadable: list[dict[str, str]] = []
    for block in blocks:
        try:
            result = extractor.extract_place(text=block, allow_ai=False, allow_network=False)
        except Exception:  # 한 덩어리의 실패가 나머지를 막지 않는다.
            head = _clean((block or "").splitlines()[0]) if block else ""
            if head:
                unreadable.append({"label": head[:40], "reason": "error"})
            continue
        draft = result.get("draft") or {}
        name = (draft.get("name") or "").strip()
        needs_review = list(result.get("needs_review") or [])
        if (not name or name == "이름 미확인") and block:
            # `숯골원냉면`처럼 `면`으로 끝나는 5글자 상호는 추출기가 동네 이름으로 오해해
            # 이름을 비웠다. 목록의 머리 줄을 작성자가 적은 상호로 보고 확인 필요 후보로 올린다.
            head = _clean(block.splitlines()[0])
            if _usable(head) and not _district_only(head):
                draft["name"] = head
                draft["name_source"] = "first_line"
                draft["source_text"] = block
                name = head
                if "name" not in needs_review:
                    needs_review.append("name")
        if not name or name == "이름 미확인" or NOISE.search(name) or extractor._is_event_place_name(name):
            head = _clean((block or "").splitlines()[0]) if block else ""
            if head and not NOISE.search(head) and not HASHTAG_ONLY.match(head) and not URL.search(head):
                unreadable.append({"label": head[:40], "reason": "no_place"})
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
            "needs_review": needs_review,
        })
    reason = None
    if len(items) < 2:
        reason = "single"
    total = max(total_blocks, len(items))
    remaining = max(0, total - len(items))
    return {
        "items": items,
        "count": len(items),
        "total": total,
        "remaining": remaining,
        "truncated": remaining > 0,
        # 이름·주소를 읽지 못해 목록에 없는 덩어리의 머리줄(최대 12개).
        "unreadable": unreadable[:12],
        "unreadable_count": len(unreadable),
        "reason": reason,
        "source_platform": platform,
        "source_url": source_url,
        "fetched_source": fetched_source,
        "warnings": fetch_warnings,
    }
