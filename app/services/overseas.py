"""해외 장소 오배치 안전장치 (3차 A, 2026-12-18 → 5차 A).

배경: 도쿄·오사카 캡션 4건을 넣었더니 지도 검색이 **같은 이름의 국내 가게**를 찾아
서울 성수·잠실·부산 좌표를 붙였고, 그중 1건은 `exact`(정확)로 표시됐다(D-4 실측).
해외 지오코딩·해외 소스 API는 아직 넣지 않기로 했으므로(별도 결정), 그때까지는
**해외 신호가 있는 글에 국내 좌표를 확정하지 않는다**.

5차 A(구름이 승인): 그 안전장치가 **국내 가게를 해외로 오인**하던 두 건(`뉴욕베이글마켓`,
`성수온실`)을 고친다. 도시 이름(뉴욕·도쿄·파리…)은 국내 상호에도 흔히 쓰이므로 그것만으로는
좌표를 비우지 않고 **감점만** 한다. 국내 주소로 확인되면 좌표를 그대로 쓰고 신뢰도만 낮추며,
확인되지 않아도 핀은 살리고 `exact`를 `approx`(대략)로 낮춘다.

원칙
- 좌표를 지우는 것만 한다. 이름·메뉴·요약처럼 캡션에서 읽은 값은 건드리지 않는다.
- 해외 신호가 있어도 좌표가 실제로 해외(대한민국 범위 밖)면 그대로 둔다(검증된 값).
- 신호를 세 단계로 나눈다.
  - `STRONG`: 시부야·도톤보리처럼 국내 상호에 거의 안 쓰이는 동네·번화가 이름, 일본어
    가나, 일본 주소 표기(丁目·駅 등). 글 어디에 있어도 **좌표를 비운다**.
  - `CITY`: 도쿄·오사카·뉴욕·파리처럼 국내 브랜드 이름에도 쓰이는 도시 이름.
    좌표를 비우지 않는다 — 국내 주소로 확인되면 신뢰도만 감점하고, 확인되지 않으면
    핀은 살리되 `exact`를 `approx`로 낮춘다.
  - 애매한 낱말(`세부`=details, `발리`=발리볼)은 위치를 가리키는 말이 붙을 때만 도시로 본다.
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

#: 강한 신호 — 국내 상호에 거의 안 쓰이는 해외 동네·번화가·관광지 이름(글 어디에 있어도 해외).
STRONG_TERMS = (
    # 도쿄
    "시부야", "신주쿠", "하라주쿠", "롯폰기", "긴자", "아사쿠사", "우에노", "아키하바라",
    "이케부쿠로", "오모테산도", "다이칸야마", "나카메구로", "시마노사와", "요요기",
    "스미다", "메구로", "에비스", "신오쿠보", "기치조지", "지유가오카",
    # 오사카·교토
    "도톤보리", "난바", "우메다", "신사이바시", "덴노지", "쓰텐카쿠", "아메무라",
    "기온", "아라시야마", "무로마치", "가와라마치", "닌넨자카", "산넨자카",
    # 규슈·홋카이도·기타(도시 이름보다 좁은 동네·온천 이름)
    "유후인", "벳푸", "하코네", "가마쿠라", "니세코", "오타루",
)

#: 도시 이름 — 국내 브랜드에도 쓰여(뉴욕베이글마켓·파리바게뜨·홍콩반점) 그것만으로는 비우지 않는다.
CITY_TERMS = (
    # 일본
    "도쿄", "동경", "오사카", "교토", "후쿠오카", "나고야", "고베", "요코하마", "오키나와",
    "센다이", "히로시마", "가나자와", "구마모토", "가고시마", "마쓰야마", "다카마쓰",
    "삿포로", "나하", "하카타", "우지",
    # 유럽
    "파리", "런던", "로마", "밀라노", "베네치아", "피렌체", "마드리드", "리스본", "암스테르담",
    "베를린", "뮌헨", "프라하", "비엔나", "취리히", "아테네", "이스탄불", "바르셀로나",
    "산토리니", "인터라켄",
    # 미주·오세아니아·중동
    "뉴욕", "하와이", "호놀룰루", "라스베이거스", "로스앤젤레스", "샌프란시스코", "시애틀",
    "시카고", "밴쿠버", "토론토", "오클랜드", "시드니", "멜버른", "두바이",
    # 아시아
    "방콕", "치앙마이", "푸껫", "파타야", "다낭", "하노이", "호치민", "타이베이", "가오슝",
    "마카오", "싱가포르", "쿠알라룸푸르", "발리", "세부", "보라카이", "마닐라",
    "상하이", "베이징", "광저우", "청두", "시안", "칭다오", "리장", "구이린", "장자제", "홍콩",
)

#: 한국어에서 다른 뜻으로도 흔히 쓰여(`세부 정보`·`발리볼`), 위치를 가리키는 말이 붙을 때만 도시로 본다.
AMBIGUOUS_CITY_TERMS = frozenset({
    "세부", "발리", "시안", "청두", "리장", "우지", "오클랜드", "로마",
})

#: 도시 이름 뒤에 붙으면 '위치'로 읽는 말. `도쿄 여행`처럼 여행 이야기만 하는 글은 뺀다.
_LOCATIVE_SUFFIX = re.compile(
    r"^(?:\s*(?:점|지점|호점|역|공항|타워|거리|시|현|구|도)\b|에서|에는|에|의|로|에서의)"
)

#: 일본어 가나(히라가나·가타카나). 한국어 글에는 거의 나오지 않는다.
_KANA = re.compile(r"[\u3040-\u309f\u30a0-\u30ff]")
#: 일본 주소 표기(丁目·番地·駅 등). 한국어 한자 표기와 겹치지 않는 글자만 고른다.
_JAPANESE_ADDRESS = re.compile(r"(?:丁目|番地|番館|号室|ビル|マンション|交差点|駅前|通り)")

#: 영문 해외 동네·번화가 이름(단어 경계).
_STRONG_EN = re.compile(
    r"\b(?:shibuya|shinjuku|harajuku|roppongi|ginza|asakusa|ueno|akihabara|ikebukuro|ebisu|"
    r"daikanyama|omotesando|dotonbori|namba|umeda|shinsaibashi|tennoji|gion|arashiyama|"
    r"muromachi|yufuin|beppu|hakone|kamakura|niseko|otaru)\b",
    re.IGNORECASE,
)

#: 영문 도시 이름(대소문자 무시, 단어 경계). 국내 브랜드 영문명과 겹칠 수 있어 도시 등급으로 본다.
_CITY_EN = re.compile(
    r"\b(?:tokyo|osaka|kyoto|fukuoka|sapporo|nagoya|kobe|yokohama|okinawa|sendai|hiroshima|"
    r"paris|london|rome|milan|venice|florence|madrid|lisbon|amsterdam|berlin|munich|prague|"
    r"vienna|zurich|athens|istanbul|barcelona|santorini|interlaken|"
    r"new york|hawaii|honolulu|las vegas|los angeles|san francisco|seattle|chicago|vancouver|"
    r"toronto|auckland|sydney|melbourne|dubai|"
    r"bangkok|chiang mai|phuket|pattaya|da nang|danang|hanoi|ho chi minh|taipei|kaohsiung|"
    r"macau|singapore|kuala lumpur|bali|cebu|boracay|manila|"
    r"shanghai|beijing|guangzhou|chengdu|xian|qingdao|lijiang|guilin|zhangjiajie|hong kong)\b",
    re.IGNORECASE,
)

#: 국내 주소(시·도 + 도로명·동 + 번지). 본문이 국내 주소를 적었는지 볼 때 쓴다.
_KOREAN_ADDRESS = re.compile(
    r"(?:서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충[북남]|전[북남]|경[북남]|제주)"
    r"[^\n]{0,30}?(?:로|길|동|읍|면|가)\s*\d"
)

#: 도시 이름이 국내 주소로 확인됐을 때 빼는 신뢰도(감점). 비우지 않고 표시만 낮춘다.
CITY_PENALTY = 0.06


def in_korea(lat: float | None, lng: float | None) -> bool:
    """대한민국 대략 범위 안의 좌표인가(바다 포함)."""
    if lat is None or lng is None:
        return False
    return KOREA_LAT_MIN <= float(lat) <= KOREA_LAT_MAX and KOREA_LNG_MIN <= float(lng) <= KOREA_LNG_MAX


def is_korean_address(address: str | None) -> bool:
    """주소·본문 한 줄이 국내 주소(시·도 + 도로명/동 + 번지)를 담고 있는가."""
    return bool(address and _KOREAN_ADDRESS.search(str(address)))


def _locative_form(text: str, term: str) -> bool:
    start = text.find(term)
    while start >= 0:
        rest = text[start + len(term):]
        if not rest or _LOCATIVE_SUFFIX.match(rest):
            return True
        start = text.find(term, start + 1)
    return False


def _city_hit(text: str) -> str | None:
    for term in CITY_TERMS:
        if term not in text:
            continue
        if term in AMBIGUOUS_CITY_TERMS and not _locative_form(text, term):
            continue
        return term
    match = _CITY_EN.search(text)
    return match.group(0) if match else None


def classify(*texts: str | None) -> tuple[str, str] | None:
    """글에서 해외 신호를 찾는다. `(신호, 등급)` — 등급은 `"strong"` 또는 `"city"`.

    `strong`은 좌표를 비우는 신호, `city`는 국내 주소로 확인되면 감점만 하는 신호다.
    """
    joined = " ".join(text for text in texts if text and str(text).strip())
    if not joined:
        return None
    if _KANA.search(joined):
        return ("일본어", "strong")
    if _JAPANESE_ADDRESS.search(joined):
        return ("일본 주소", "strong")
    for term in STRONG_TERMS:
        if term in joined:
            return (term, "strong")
    match = _STRONG_EN.search(joined)
    if match:
        return (match.group(0), "strong")
    city = _city_hit(joined)
    if city:
        return (city, "city")
    return None


def detect(*texts: str | None) -> str | None:
    """글에서 해외 장소 신호를 찾는다. 있으면 그 신호(문자열), 없으면 `None`."""
    found = classify(*texts)
    return found[0] if found else None


def _overseas_address(address: str) -> bool:
    """주소 자체가 해외를 가리키는가(해외 신호가 있는 주소는 지우지 않는다)."""
    return detect(address) is not None


def domestic_confirmed(draft: dict[str, Any], *texts: str | None) -> bool:
    """도시 이름 신호가 **국내 주소로 확인**되는가(5차 A).

    국내 지도 검색이 같은 이름으로 찾아온 초안에 국내 주소(시·도 + 도로명·동 + 번지)가
    붙어 있으면 그 주소가 확인 근거다(`뉴욕베이글마켓`→서울 마포구 월드컵로13길 69).
    주소가 없거나 국내 주소가 아니면 확인으로 보지 않는다 — 그때는 예전처럼 좌표를 비운다.
    본문(`texts`)은 근거를 하나 더 보태는 용도로만 본다(초안 주소가 국내면 이미 충분).
    """
    if not in_korea(draft.get("lat"), draft.get("lng")):
        return False
    return is_korean_address(str(draft.get("address") or ""))


def city_state(draft: dict[str, Any], *texts: str | None) -> tuple[str, str] | None:
    """도시 이름 신호 처리 상태: `(신호, "keep" | "downgrade")`, 없으면 `None`.

    `keep` — 국내 주소로 확인돼 좌표를 그대로 쓴다(신뢰도만 감점).
    `downgrade` — 확인은 안 됐지만 도시 이름만으로 좌표를 비우지는 않는다. 핀은 살리고
    `exact`를 `approx`(대략)로 낮춰 확정으로 보여 주지 않는다(5차 A '감점만').
    """
    found = classify(*(texts or ()), draft.get("name"), draft.get("region"), draft.get("address"))
    if not found or found[1] != "city":
        return None
    if not in_korea(draft.get("lat"), draft.get("lng")):
        return None
    return found[0], "keep" if domestic_confirmed(draft, *texts) else "downgrade"


def city_penalty(draft: dict[str, Any], *texts: str | None) -> str | None:
    """좌표를 유지하되 감점할 도시 이름 신호(5차 A). 없으면 `None`.

    강한 신호는 대상이 아니다(그건 좌표를 비운다). 도시 이름이면 확인 여부와 상관없이
    감점한다(확인된 경우 신뢰도만, 확인 안 된 경우 `exact`→`approx`까지).
    """
    if draft.get("lat") is None or draft.get("lng") is None:
        return None
    state = city_state(draft, *texts)
    return state[0] if state else None


def guard_draft(draft: dict[str, Any], *texts: str | None) -> str | None:
    """초안의 좌표가 '해외 신호 + 국내 좌표'면 좌표를 비운다.

    - 좌표가 없거나, 해외 좌표면 아무것도 하지 않는다.
    - 도시 이름만 걸린 경우 국내 주소로 확인되면 비우지 않는다(감점은 `city_penalty`가 알린다).
    - 좌표를 비울 때는 그 좌표와 함께 온 국내 주소·지역·장소 id도 함께 비운다
      (지도 검색이 찾은 '다른 가게'의 값이라 화면에 남기면 오해를 만든다).
    - 캡션에서 읽은 이름·메뉴·요약은 그대로 둔다.

    돌려주는 값: 실제로 비웠으면 해외 신호, 아니면 `None`.
    """
    lat, lng = draft.get("lat"), draft.get("lng")
    if not in_korea(lat, lng):
        return None
    found = classify(
        *(texts or ()),
        draft.get("name"),
        draft.get("region"),
        draft.get("address"),
    )
    if not found:
        return None
    signal, kind = found
    if kind == "city":
        # 도시 이름만으로는 좌표를 비우지 않는다(5차 A). 확인이 안 됐으면 '대략'으로 낮춘다.
        if not domestic_confirmed(draft, *texts) and draft.get("coord_accuracy") == "exact":
            draft["coord_accuracy"] = "approx"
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
    좌표를 유지한 도시 이름 신호는 신뢰도만 감점하고 `overseas_city_hint`로 남긴다.
    """
    draft = result.get("draft")
    if not isinstance(draft, dict):
        return None
    signal = guard_draft(draft, *texts)
    signals = dict(result.get("signals") or {})
    if not signal:
        hint = city_penalty(draft, *texts)
        if hint:
            state = city_state(draft, *texts)
            signals["overseas_city_hint"] = hint
            if state and state[1] == "downgrade":
                if draft.get("coord_accuracy") == "exact":
                    draft["coord_accuracy"] = "approx"
                review = list(result.get("needs_review") or [])
                if "coords" not in review:
                    review.append("coords")
                result["needs_review"] = review
                signals["overseas_city_unconfirmed"] = True
            # 감점은 한 번만 한다(추출기 안전장치와 이 함수가 같은 결과를 두 번 보정하지 않게).
            if not signals.get("overseas_city_penalty"):
                signals["overseas_city_penalty"] = True
                confidence = result.get("confidence")
                if isinstance(confidence, (int, float)):
                    result["confidence"] = round(max(0.0, float(confidence) - CITY_PENALTY), 2)
            result["signals"] = signals
        return None

    review = list(result.get("needs_review") or [])
    if "coords" not in review:
        review.append("coords")
    result["needs_review"] = review

    warnings = list(result.get("warnings") or [])
    if OVERSEAS_COORD_WARNING not in warnings:
        warnings.append(OVERSEAS_COORD_WARNING)
    result["warnings"] = warnings

    signals["auto_save_match"] = False
    signals["location_review_reason"] = "overseas_signal"
    signals["overseas_signal"] = signal
    result["signals"] = signals
    return signal
