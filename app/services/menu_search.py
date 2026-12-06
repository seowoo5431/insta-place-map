"""메뉴·가격 검색(#55) — 저장된 메뉴 이름과 가격으로 장소를 거른다.

`GET /api/places?q=팡도르`는 이미 `menus` JSON까지 훑는다(db._places_where). 여기서는
그 결과에서 **어떤 메뉴가 걸렸는지**(`menu_matches`)와 **가격 조건**(`max_price`)을 다룬다.

- 가격은 `menus[].price`(원)를 쓴다. 메뉴 이름에 적힌 숫자(`아메리카노 4,500`)도 읽는다.
- 화면에는 `8,000원`처럼 쉼표를 넣어 보여 준다.
- 좌표·개인정보와 무관한 순수 계산이라 외부 호출이 없다.
"""

from __future__ import annotations

import re
from collections.abc import Iterable
from typing import Any

# "8,000원", "8000", "₩9,000", "1.2만원", "15,000~18,000" 같은 표기를 읽는다.
_PRICE_RE = re.compile(r"(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(만|천)?\s*원?")
_MAX_REASONABLE_PRICE = 1_000_000


def format_price(price: int | None) -> str:
    if price is None:
        return ""
    return f"{int(price):,}원"


def parse_price(text: Any) -> int | None:
    """메뉴 이름·가격 표기에서 첫 금액을 원 단위로 읽는다. 없으면 `None`."""
    if isinstance(text, bool) or text is None:
        return None
    if isinstance(text, (int, float)):
        value = int(text)
        return value if 0 <= value <= _MAX_REASONABLE_PRICE else None
    raw = str(text).strip()
    if not raw:
        return None
    match = _PRICE_RE.search(raw)
    if not match:
        return None
    try:
        number = float(match.group(1).replace(",", ""))
    except ValueError:
        return None
    unit = match.group(2)
    if unit == "만":
        number *= 10_000
    elif unit == "천":
        number *= 1_000
    # "8" 처럼 단위 없는 한 자리는 가격으로 보지 않는다(메뉴 이름의 숫자 오해 방지).
    elif number < 100:
        return None
    value = int(round(number))
    return value if 0 <= value <= _MAX_REASONABLE_PRICE else None


def menu_items(place: dict[str, Any]) -> list[dict[str, Any]]:
    """장소의 메뉴 목록(이름·가격). 저장 형태가 이름 문자열이어도 받아 준다."""
    items: list[dict[str, Any]] = []
    for menu in place.get("menus") or []:
        if isinstance(menu, str):
            items.append({"name": menu.strip(), "price": parse_price(menu)})
        elif isinstance(menu, dict):
            name = str(menu.get("name") or "").strip()
            price = menu.get("price")
            if not isinstance(price, int) or isinstance(price, bool):
                price = parse_price(price) if price is not None else None
            if price is None:
                price = parse_price(name)
            items.append({"name": name, "price": price})
    return [item for item in items if item["name"]]


def min_price(place: dict[str, Any]) -> int | None:
    prices = [item["price"] for item in menu_items(place) if item["price"] is not None]
    return min(prices) if prices else None


def matches_price(place: dict[str, Any], max_price: int | None = None, min_price_value: int | None = None) -> bool:
    """가격 조건에 맞는 메뉴가 하나라도 있는가. 조건이 없으면 통과."""
    if max_price is None and min_price_value is None:
        return True
    for item in menu_items(place):
        price = item["price"]
        if price is None:
            continue
        if max_price is not None and price > max_price:
            continue
        if min_price_value is not None and price < min_price_value:
            continue
        return True
    return False


def matching_menus(place: dict[str, Any], query: str | None, limit: int = 3) -> list[dict[str, Any]]:
    """검색어가 메뉴 이름에 걸린 항목만(가격 포함). 화면에서 노란 강조에 쓴다."""
    words = [word for word in (query or "").lower().split() if word]
    if not words:
        return []
    hits: list[dict[str, Any]] = []
    for item in menu_items(place):
        name = item["name"].lower()
        if any(word in name for word in words):
            hits.append({**item, "price_label": format_price(item["price"])})
        if len(hits) >= limit:
            break
    return hits


def filter_places(
    places: Iterable[dict[str, Any]],
    *,
    max_price: int | None = None,
    min_price_value: int | None = None,
) -> list[dict[str, Any]]:
    if max_price is None and min_price_value is None:
        return list(places)
    return [place for place in places if matches_price(place, max_price, min_price_value)]


# 화면 필터 칩: 서버와 앱이 같은 값을 쓴다.
PRICE_FILTERS: tuple[dict[str, Any], ...] = (
    {"key": "under_5000", "label": "5천원 이하", "max_price": 5000},
    {"key": "under_10000", "label": "1만원 이하", "max_price": 10000},
    {"key": "under_20000", "label": "2만원 이하", "max_price": 20000},
    {"key": "under_30000", "label": "3만원 이하", "max_price": 30000},
)
PRICE_FILTER_BY_KEY = {item["key"]: item for item in PRICE_FILTERS}


def resolve_price_filter(key: str | None) -> tuple[int | None, int | None, str | None]:
    """필터 키 → (max_price, min_price, 라벨). 모르는 키는 조건 없음."""
    if not key:
        return None, None, None
    item = PRICE_FILTER_BY_KEY.get(str(key).strip())
    if not item:
        return None, None, None
    return item["max_price"], None, item["label"]
