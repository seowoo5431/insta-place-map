"""장소 태그(자유 태그) 정규화.

Central Save에서 가져온 방식: 사전(`TAG_VOCAB`)에 있는 16개 말만 쓰던 것을 **자유 태그**로 넓힌다.
"데이트", "브런치", "웨이팅주의"처럼 사용자가 그때그때 만든 말도 그대로 저장한다.

규칙(서버·앱이 같은 값을 내도록 한 곳에 둔다)
- 앞뒤 공백과 `#`을 지운다. `#데이트`와 `데이트`는 같은 태그다.
- 한 태그는 1~12자. 너무 긴 문장은 태그가 아니라 메모다.
- 한 장소에 최대 8개. 순서는 처음 넣은 순서를 지킨다(중복은 합친다).
- 빈 값·제어문자가 섞인 값은 버린다.
"""

from __future__ import annotations

from collections.abc import Iterable

TAG_MAX = 8
TAG_LENGTH_MAX = 12
TAG_LENGTH_MIN = 1

# 태그 앞뒤에서 지우는 문자: 공백, 샵, 따옴표, 구분 기호.
_STRIP_CHARS = " \t\r\n#＃'\"“”‘’,、"


def normalize_tag(value: object) -> str | None:
    """값 하나를 태그로 쓸 수 있게 다듬는다. 쓸 수 없으면 `None`."""
    text = str(value or "")
    # 제어문자는 태그에 넣지 않는다(줄바꿈이 섞인 문장은 태그가 아니다).
    if any(ord(ch) < 32 and ch not in "\t" for ch in text):
        return None
    text = " ".join(text.split())  # 줄바꿈·연속 공백을 한 칸으로
    text = text.strip(_STRIP_CHARS)
    if not (TAG_LENGTH_MIN <= len(text) <= TAG_LENGTH_MAX):
        return None
    return text


def normalize_tags(values: Iterable[object] | None) -> list[str]:
    """여러 값을 중복 없이 `TAG_MAX`개까지 정리한다."""
    kept: list[str] = []
    for value in values or []:
        tag = normalize_tag(value)
        if tag and tag not in kept:
            kept.append(tag)
        if len(kept) >= TAG_MAX:
            break
    return kept


def suggestions(vocabulary: Iterable[str] | None, selected: Iterable[str] | None = None) -> list[str]:
    """원탭 추천 태그: 사전 태그 중 아직 고르지 않은 것만 순서대로(개수 제한 없음)."""
    chosen = set(normalize_tags(selected))
    kept: list[str] = []
    for value in vocabulary or []:
        tag = normalize_tag(value)
        if tag and tag not in chosen and tag not in kept:
            kept.append(tag)
    return kept
