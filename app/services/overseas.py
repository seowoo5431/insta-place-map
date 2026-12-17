"""해외 장소 오배치 안전장치 (3차 A, 2026-12-18).

배경: 도쿄·오사카 캡션 4건을 넣었더니 지도 검색이 **같은 이름의 국내 가게**를 찾아
서울 성수·잠실·부산 좌표를 붙였고, 그중 1건은 `exact`(정확)로 표시됐다(D-4 실측).
해외 지오코딩·해외 소스 API는 아직 넣지 않기로 했으므로(별도 결정), 그때까지는
**해외 신호가 있는 글에 국내 좌표를 확정하지 않는다**.

원칙
- 좌표를 지우는 것만 한다. 이름·메뉴·요약처럼 캡션에서 읽은 값은 건드리지 않는다.
- 해외 신호가 있어도 좌표가 실제로 해외(대한민국 범위 밖)면 그대로 둔다(검증된 값).
- 국내 캡션의 정상 케이스를 깨지 않도록 신호를 두 단계로 나눈다.
  - `STRONG`: 시부야·도톤보리처럼 국내 상호에 거의 안 쓰이는 동네·번화가 이름, 일본어
    가나, 일본 주소 표기(丁目·駅 등). 글 어디에 있어도 해외로 본다.
  - `WEAK`: 도쿄·오사카·파리·런던처럼 국내 브랜드 이름에도 쓰이는 도시 이름. 뒤에
    위치를 가리키는 말(점·역·공항·시·에서·에·의 …)이 붙을 때만 해외로 본다.
    그래서 `런던베이글뮤지엄`, `파리바게뜨`, `도쿄 여행 준비` 같은 국내 저장은 막지 않는다.
- 국가 이름(일본·중국·태국…)은 `중국집`·`일본식 라멘`처럼 국내 가게에도 붙어서 신호로
  쓰지 않는다. 대신 `일본 도쿄…`처럼 도시 이름이 함께 있으면 그 도시가 잡힌다.
"""

from __future__ import annotations

import re
from typing import Any

# 대한민국 대략 범위(제주 33.1, 독도 131.9, 최북단 38.6 포함).
KOREA_LAT_MIN = 33.0
KOREA_LAT_MAX = 38.7
KOREA_LNG_MIN = 124.5
KOREA_LNG_MAX = 132.1

#: 국내 상호에 거의 안 쓰이는 해외 동네·번화가·관광지 이름(글 어디에 있어도 해외).
STRONG_TERMS = (
    # 도쿄
    "시부야", "신주쿠", "하라주쿠", "롯폰기", "긴자", "아사쿠사", "우에노", "아키하바라",
    "이케부쿠로", "오모테산도", "다이칸야마", "나카메구로", "시마노사와", "요요기",
    "스미다", "메구로", "에비스", "신오쿠보", "기치조지", "지유가오카",
    # 오사카·교토
    "도톤보리", "도톤보리", "난바", "우메다", "신사이바시", "덴노지", "쓰텐카쿠", "아메무라",
    "기온", "아라시야마", "무로마치", "가와라마치", "우지", "닌넨자카", "산넨자카",
    # 규슈·홋카이도·기타
    "하카타", "나하", "유후인", "벳푸", "하코네", "가마쿠라", "니세코", "오타루", "삿포로",
    # 아시아
    "방콕", "치앙마이", "푸껫", "파타야", "다낭", "하노이", "호치민", "타이베이", "가오슝",
    "홍콩", "마카오", "싱가포르", "쿠알라룸푸르", "발리", "세부", "보라카이", "마닐라",
    "상하이", "베이징", "광저우", "청두", "시안", "칭다오", "리장", "구이린", "장자제",
    # 미주·오세아니아·유럽·중동
    "뉴욕", "하와이", "호놀룰루", "라스베이거스", "시드니", "멜버른", "산토리니",
    "인터라켄", "바르셀로나", "두바이",
)

#: 국내 브랜드 이름에도 쓰일 수 있어, 위치를 가리키는 말이 붙을 때만 해외로 보는 도시.
WEAK_TERMS = (
    "도쿄", "동경", "오사카", "교토", "후쿠오카", "나고야", "고베", "요코하마", "오키나와",
    "센다이", "히로시마", "가나자와", "구마모토", "가고시마", "마쓰야마", "다카마쓰", "나라",
    "파리", "런던", "로마", "밀라노", "베네치아", "피렌체", "마드리드", "리스본", "암스테르담",
    "베를린", "뮌헨", "프라하", "비엔나", "취리히", "아테네", "이스탄불", "로스앤젤레스",
    "샌프란시스코", "시애틀", "시카고", "밴쿠버", "토론토", "오클랜드",
)

#: 도시 이름 뒤에 붙으면 '위치'로 읽는 말. `도쿄 여행`처럼 여행 이야기만 하는 글은 뺀다.
_LOCATIVE_SUFFIX = re.compile(
    r"^(?:\s*(?:점|지점|호점|역|공항|타워|거리|시|현|구|도)\b|에서|에는|에|의|로|에서의)"
)

#: 일본어 가나(히라가나·가타카나). 한국어 글에는 거의 나오지 않는다.
_KANA = re.compile(r"[\u3040-\u309f\u30a0-\u30ff]")
#: 일본 주소 표기(丁目·番地·駅 등). 한국어 한자 표기와 겹치지 않는 글자만 고른다.
_JAPANESE_ADDRESS = re.compile(r"(?:丁目|番地|番館|号室|ビル|マンション|交差点|駅前|通り)")

#: 영문 도시 이름(대소문자 무시, 단어 경계). 국내 브랜드 영문명과 겹치는 런던·파리는 약하게 본다.
_STRONG_EN = re.compile(
    r"\b(?:tokyo|osaka|kyoto|fukuoka|sapporo|nagoya|kobe|yokohama|okinawa|shibuya|shinjuku|"
    r"harajuku|roppongi|ginza|asakusa|ueno|akihabara|ikebukuro|ebisu|daikanyama|omotesando|"
    r"dotonbori|namba|umeda|shinsaibashi|tennoji|gion|arashiyama|muromachi|hakata|naha|"
    r"bangkok|chiang mai|phuket|pattaya|da nang|danang|hanoi|ho chi minh|taipei|kaohsiung|"
    r"hong kong|macau|singapore|kuala lumpur|bali|cebu|boracay|manila|new york|hawaii|"
    r"honolulu|las vegas|sydney|melbourne|santorini|interlaken|barcelona|dubai|shanghai|"
    r"beijing|guangzhou|chengdu|xian|qingdao|lijiang|guilin|zhangjiajie)\b",
    re.IGNORECASE,
)


def in_korea(lat: float | None, lng: float | None) -> bool:
    """대한민국 대략 범위 안의 좌표인가(바다 포함)."""
    if lat is None or lng is None:
        return False
    return KOREA_LAT_MIN <= float(lat) <= KOREA_LAT_MAX and KOREA_LNG_MIN <= float(lng) <= KOREA_LNG_MAX


def _weak_hit(text: str) -> str | None:
    """약한 도시 이름이 '위치'를 가리키는 형태로 나오는지."""
    for term in WEAK_TERMS:
        start = text.find(term)
        while start >= 0:
            rest = text[start + len(term):]
            if not rest or _LOCATIVE_SUFFIX.match(rest):
                return term
            start = text.find(term, start + 1)
    return None


def detect(*texts: str | None) -> str | None:
    """글에서 해외 장소 신호를 찾는다. 있으면 그 신호(문자열), 없으면 `None`."""
    joined = " ".join(text for text in texts if text and str(text).strip())
    if not joined:
        return None
    if _KANA.search(joined):
        return "일본어"
    if _JAPANESE_ADDRESS.search(joined):
        return "일본 주소"
    for term in STRONG_TERMS:
        if term in joined:
            return term
    match = _STRONG_EN.search(joined)
    if match:
        return match.group(0)
    return _weak_hit(joined)


def _overseas_address(address: str) -> bool:
    """주소 자체가 해외를 가리키는가(해외 신호가 있는 주소는 지우지 않는다)."""
    return detect(address) is not None


def guard_draft(draft: dict[str, Any], *texts: str | None) -> str | None:
    """초안의 좌표가 '해외 신호 + 국내 좌표'면 좌표를 비운다.

    - 좌표가 없거나, 해외 좌표면 아무것도 하지 않는다.
    - 좌표를 비울 때는 그 좌표와 함께 온 국내 주소·지역·장소 id도 함께 비운다
      (지도 검색이 찾은 '다른 가게'의 값이라 화면에 남기면 오해를 만든다).
    - 캡션에서 읽은 이름·메뉴·요약은 그대로 둔다.

    돌려주는 값: 실제로 비웠으면 해외 신호, 아니면 `None`.
    """
    lat, lng = draft.get("lat"), draft.get("lng")
    if not in_korea(lat, lng):
        return None
    signal = detect(
        *(texts or ()),
        draft.get("name"),
        draft.get("region"),
        draft.get("address"),
    )
    if not signal:
        return None

    draft["lat"] = None
    draft["lng"] = None
    draft["coord_accuracy"] = None
    draft["provider_place_id"] = None
    draft["canonical_place_key"] = None
    address = (draft.get("address") or "").strip()
    if address and not _overseas_address(address):
        draft["address"] = None
    region = (draft.get("region") or "").strip()
    if region and not _overseas_address(region):
        draft["region"] = None
    return signal


OVERSEAS_COORD_WARNING = (
    "해외 장소로 보여 좌표를 확정하지 않았어요. 지도에서 위치를 직접 골라 주세요."
)


def guard_result(result: dict[str, Any], *texts: str | None) -> str | None:
    """`extractor.extract_place` 결과(초안+검토 목록+신호)에 안전장치를 적용한다.

    좌표를 비우면 검토 목록에 `coords`를 넣고, 자동 저장 신호를 끈다(검증 안 된 좌표로
    저장되지 않게). 경고 문구도 한 번만 붙인다.
    """
    draft = result.get("draft")
    if not isinstance(draft, dict):
        return None
    signal = guard_draft(draft, *texts)
    if not signal:
        return None

    review = list(result.get("needs_review") or [])
    if "coords" not in review:
        review.append("coords")
    result["needs_review"] = review

    warnings = list(result.get("warnings") or [])
    if OVERSEAS_COORD_WARNING not in warnings:
        warnings.append(OVERSEAS_COORD_WARNING)
    result["warnings"] = warnings

    signals = dict(result.get("signals") or {})
    signals["auto_save_match"] = False
    signals["location_review_reason"] = "overseas_signal"
    signals["overseas_signal"] = signal
    result["signals"] = signals
    return signal
