"""장소 검색 결과의 업종 문자열을 땅콩 6종 카테고리로 접는다.

카카오(`category_name`: "음식점 > 카페 > 커피전문점")와 네이버(`category`: "카페,디저트>카페")가
주는 업종은 표기가 제각각이라, 화면·필터가 쓰는 `맛집/카페/술집/쇼핑/숙소/기타` 하나로 모은다.

판정 순서는 **구체적인 업종이 먼저**다. `음식점 > 카페`는 '음식점'보다 '카페'가 사용자에게
더 맞는 분류라서 카페로 접는다. 한 글자 키워드(`바`)는 조각과 정확히 같을 때만 인정해
"바베큐"를 술집으로 잘못 접지 않는다.
"""

from __future__ import annotations

import re

# 땅콩 6종 카테고리(= `app.models.Category`). 순서가 곧 판정 우선순위다.
CATEGORY_GROUPS: tuple[str, ...] = ("카페", "술집", "맛집", "쇼핑", "숙소", "기타")

CATEGORY_KEYWORDS: tuple[tuple[str, tuple[str, ...]], ...] = (
    # 빵집·제과 어휘는 extractor·ai_extractor와 같게 맞춘다(5차 점검 F6).
    ("카페", ("카페", "커피", "디저트", "베이커리", "빵집", "빵", "제과", "제과점", "브런치", "와플", "도넛")),
    ("술집", ("술집", "주점", "호프", "이자카야", "포차", "와인", "칵테일", "바", "맥주", "위스키", "사케")),
    (
        "맛집",
        (
            "음식점",
            "식당",
            "한식",
            "양식",
            "일식",
            "중식",
            "분식",
            "고기",
            "치킨",
            "국밥",
            "레스토랑",
            "뷔페",
            "패스트푸드",
            "피자",
            "햄버거",
            "베트남",
            "태국",
            "인도",
        ),
    ),
    (
        "쇼핑",
        ("쇼핑", "시장", "백화점", "아울렛", "마켓", "편의점", "대형마트", "면세점", "소품", "편집숍"),
    ),
    ("숙소", ("숙박", "호텔", "모텔", "펜션", "게스트하우스", "리조트", "민박")),
)

# 카카오 `category_group_name`(업종 대분류)만 있을 때의 대응.
GROUP_NAME_MAP: dict[str, str] = {
    "카페": "카페",
    "음식점": "맛집",
    "술집": "술집",
    "주점": "술집",
    "쇼핑": "쇼핑",
    "숙박": "숙소",
}

_SPLIT = re.compile(r"[>,/|]")


def _segments(raw: str | None) -> list[str]:
    """업종 문자열을 조각으로 나눈다("음식점 > 카페,디저트" → ["음식점", "카페", "디저트"])."""
    if not raw:
        return []
    return [part.strip().lower() for part in _SPLIT.split(str(raw)) if part.strip()]


def group_from_category(raw: str | None) -> str:
    """업종 문자열 → 땅콩 6종 카테고리. 모르면 `기타`.

    긴 키워드는 조각에 포함되면 인정하고, 한 글자 키워드(예: `바`)는 조각과 같을 때만 인정한다.
    """
    segments = _segments(raw)
    if not segments:
        return "기타"
    for category, words in CATEGORY_KEYWORDS:
        for word in words:
            for segment in segments:
                if segment == word or (len(word) >= 2 and word in segment):
                    return category
    joined = " ".join(segments)
    for name, category in GROUP_NAME_MAP.items():
        if name.lower() in joined:
            return category
    return "기타"


def group_from_kakao(raw: str | None, group_name: str | None = None) -> str:
    """카카오 응답(`category_name`, `category_group_name`) → 6종 카테고리."""
    category = group_from_category(raw)
    if category != "기타":
        return category
    return GROUP_NAME_MAP.get((group_name or "").strip(), "기타")
