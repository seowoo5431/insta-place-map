"""AI 핵심 요약 — 링크 본문·캡션·메타에서 "왜 저장할 만한 곳인지" 한 줄 + 불릿.

Central Save에서 가져온 기능: 장소명·주소·카테고리만 저장하면 나중에 "왜 담았는지"가 사라진다.
그래서 추출 단계에서 **추천 메뉴 · 분위기 · 방문 팁(웨이팅·주차·예약·영업시간)** 을 골라 정리한다.

- 외부 LLM API 키가 없는 오프라인/무키 환경에서도 같은 모양의 결과가 나오도록 **규칙·패턴 기반**으로
  먼저 만든다. 결과는 `{headline, bullets[], signals{}}` 하나뿐이라, 나중에 LLM을 붙여도 앱은 그대로 쓴다.
  (LLM 어댑터는 `AI_SUMMARY_PROVIDER`를 보고 `app/services/ai_summary_llm.py`가 끼어든다 — 지금은 규칙만.)
- 불릿은 최대 4개, 각 80자. 문장은 본문에서 그대로 가져오되 해시태그·이모지·링크는 걷어낸다.
- 같은 입력이면 항상 같은 결과(난수·시각 없음)라 테스트로 고정할 수 있다.
"""

from __future__ import annotations

import re
from typing import Any

BULLET_LABELS: dict[str, str] = {
    "menu": "추천 메뉴",
    "mood": "분위기",
    "tip": "방문 팁",
    "etc": "한 줄",
}
BULLET_MAX = 4
BULLET_TEXT_MAX = 80
HEADLINE_MAX = 80

URL_PATTERN = re.compile(r"https?://\S+")
HASHTAG_PATTERN = re.compile(r"#[0-9A-Za-z가-힣_]+")
MENTION_PATTERN = re.compile(r"@[A-Za-z0-9._]+")
MARKER_PATTERN = re.compile(r"^[\s📍📌🏠🏡🗺⭐🌟✨🔹🔸▫▪•◦※▶▸►→➡✔✅☑\-–—>]*")
SENTENCE_SPLIT = re.compile(r"[.。!?\n·|]+")
# 캡션에 섞인 인용 부호(2026-12-24 T2: `이게 국밥이라고?“ 롯데백화점…`).
QUOTE_PATTERN = re.compile(r"[\"'“”‘’`]")
QUOTE_PAIRS = {"“": "”", "‘": "’", '"': '"', "'": "'", "`": "`", "”": "”", "’": "’"}

# 방문 팁: 카드를 봤을 때 바로 행동이 바뀌는 말만 모은다.
TIP_PATTERNS: list[tuple[str, tuple[str, ...]]] = [
    ("웨이팅", ("웨이팅", "대기", "줄 서", "줄서", "오픈런", "오픈 런", "예약 필수", "웨이팅주의")),
    ("주차", ("주차", "발렛", "주차장")),
    ("예약", ("예약", "예약제", "캐치테이블", "테이블링")),
    ("영업시간", ("브레이크타임", "영업시간", "라스트오더", "라스트 오더", "정기휴무", "휴무일")),
    ("포장", ("포장", "테이크아웃", "픽업")),
    ("반려동물", ("반려동물", "애견", "노키즈", "노키즈존")),
]
# 분위기: 공간의 성격을 말하는 말.
MOOD_PATTERNS = (
    "분위기", "감성", "조용", "한적", "아늑", "인테리어", "뷰", "야경", "힙", "데이트",
    "음악", "테라스", "루프탑", "노포", "골목", "오래된", "공장", "정원", "햇살",
)
# 추천 메뉴: 메뉴 목록이 없을 때 본문에서 대표 메뉴를 찾는 말.
MENU_HINT_PATTERNS = ("대표 메뉴", "시그니처", "인기 메뉴", "추천 메뉴", "존맛", "대표메뉴", "베스트")
PRICE_PATTERN = re.compile(r"\d[\d,]*\s*원")


def _clean(text: str | None) -> str:
    """해시태그·멘션·링크·마커·이모지를 걷어낸 한 줄."""
    value = URL_PATTERN.sub(" ", text or "")
    value = HASHTAG_PATTERN.sub(" ", value)
    value = MENTION_PATTERN.sub(" ", value)
    value = MARKER_PATTERN.sub("", value)
    value = value.replace("•", " ")
    value = QUOTE_PATTERN.sub("", value)
    return " ".join(value.split())


def _is_cut_quote_fragment(raw: str | None) -> bool:
    """문장을 나눈 자리가 따옴표로 시작하고 짝이 없는 조각인지(앞 문장이 잘린 인용)."""
    value = raw or ""
    match = re.match(r"^\s*([\"'“”‘’`])", value)
    if not match:
        return False
    closer = QUOTE_PAIRS.get(match.group(1), match.group(1))
    return closer not in value[match.end():]


def _sentences(text: str | None) -> list[str]:
    """본문을 짧은 문장 후보로 나눈다(너무 짧거나 긴 것은 버린다)."""
    out: list[str] = []
    for raw in SENTENCE_SPLIT.split(text or ""):
        if _is_cut_quote_fragment(raw):
            continue
        sentence = _clean(raw)
        if 8 <= len(sentence) <= 90 and sentence not in out:
            out.append(sentence)
    return out


def _pick(sentences: list[str], words: tuple[str, ...], *, allow_price: bool = True) -> str | None:
    """`words`가 들어간 문장 중 가장 짧고 알찬 것(불릿은 한 줄이라 짧을수록 좋다)."""
    best: tuple[int, str] | None = None
    for sentence in sentences:
        hits = sum(1 for word in words if word in sentence)
        if hits == 0:
            continue
        if not allow_price and PRICE_PATTERN.search(sentence) and len(sentence) > 40:
            continue
        score = hits * 100 - len(sentence)
        if best is None or score > best[0]:
            best = (score, sentence)
    return best[1] if best else None


def _short(text: str, limit: int) -> str:
    value = " ".join(text.split())
    if len(value) <= limit:
        return value
    cut = value[: limit - 1]
    # 단어 중간에서 자르지 않는다.
    if " " in cut:
        cut = cut.rsplit(" ", 1)[0]
    return f"{cut}…" if cut else value[: limit - 1] + "…"


def _menu_text(menus: list[dict[str, Any]] | None) -> str | None:
    """대표 메뉴 1~2개를 `이름 가격 · 이름` 으로."""
    names: list[str] = []
    for item in menus or []:
        name = str(item.get("name") or "").strip()
        if not name:
            continue
        price = item.get("price")
        label = f"{name} {int(price):,}원" if isinstance(price, int) else name
        names.append(label)
        if len(names) == 2:
            break
    return " · ".join(names) if names else None


def build_ai_summary(
    text: str | None = None,
    *,
    name: str | None = None,
    region: str | None = None,
    category: str | None = None,
    menus: list[dict[str, Any]] | None = None,
    summary: str | None = None,
) -> dict[str, Any]:
    """본문·메뉴에서 핵심 요약을 만든다. 항상 `headline`이 있고 불릿은 0~4개."""
    sentences = _sentences(text)
    bullets: list[dict[str, str]] = []

    menu_text = _menu_text(menus) or _pick(sentences, MENU_HINT_PATTERNS)
    if menu_text:
        bullets.append({"key": "menu", "label": BULLET_LABELS["menu"], "text": _short(menu_text, BULLET_TEXT_MAX)})

    mood_text = _pick(sentences, MOOD_PATTERNS)
    if mood_text:
        bullets.append({"key": "mood", "label": BULLET_LABELS["mood"], "text": _short(mood_text, BULLET_TEXT_MAX)})

    tips: list[dict[str, str]] = []
    for label, words in TIP_PATTERNS:
        found = _pick(sentences, words, allow_price=False)
        if not found or any(found == tip["text"] for tip in tips):
            continue
        tips.append({"key": "tip", "label": label, "text": _short(found, BULLET_TEXT_MAX)})
        if len(tips) == 2:  # 웨이팅과 주차처럼 행동이 다른 팁은 두 개까지
            break
    bullets.extend(tips)
    tip_text = tips[0]["text"] if tips else None
    tip_key = tips[0]["label"] if tips else None

    # 한 줄 제목: 어디의 무엇인지 + 가장 눈에 띄는 신호 하나.
    headline_parts: list[str] = []
    where = " ".join(part for part in (region, category) if part)
    if where:
        headline_parts.append(where)
    first_menu = (menu_text or "").split(" · ")[0]
    if first_menu:
        # 가격은 제목에서 뺀다(불릿에 이미 있다).
        headline_parts.append(PRICE_PATTERN.sub("", first_menu).strip(" ·,"))
    tip_hint = tip_text or ""
    if "웨이팅" in tip_hint or "대기" in tip_hint or "오픈런" in tip_hint:
        headline_parts.append("웨이팅 주의")
    elif mood_text:
        headline_parts.append(_short(mood_text, 24))
    headline = " · ".join(part for part in headline_parts if part)
    if not headline:
        headline = _short(summary, HEADLINE_MAX) if summary else ""
    if not headline:
        headline = f"{name or '저장한 곳'} 핵심 요약"

    bullets = bullets[:BULLET_MAX]
    return {
        "headline": _short(headline, HEADLINE_MAX),
        "bullets": bullets,
        "signals": {
            "menu": bool(menu_text),
            "mood": bool(mood_text),
            "tip": bool(tips),
            "tip_kind": tip_key,
            "tip_count": len(tips),
            "bullet_count": len(bullets),
        },
    }


def summary_to_note(value: dict[str, Any] | None, *, limit: int = 200) -> str:
    """AI 요약을 한줄 메모로 옮길 때 쓰는 문장(앱의 "메모로 저장"과 같은 규칙)."""
    if not value:
        return ""
    parts = [str(value.get("headline") or "").strip()]
    for bullet in value.get("bullets") or []:
        text = str((bullet or {}).get("text") or "").strip()
        if text:
            parts.append(text)
    text = " · ".join(part for part in parts if part)
    return _short(text, limit) if text else ""
