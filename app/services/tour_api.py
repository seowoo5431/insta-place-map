"""한국관광공사 국문 관광정보의 공통 조회 규격."""

import os
from urllib.parse import unquote

from ..http_retry import get_with_retry

BASE_URL = "https://apis.data.go.kr/B551011/KorService2"


def service_key() -> str:
    return "" if os.environ.get("GEOCODE_PROVIDER") == "offline" else os.environ.get("TOUR_API_SERVICE_KEY", "").strip()


def fetch_items(endpoint: str, key: str, **query) -> list[dict]:
    response = get_with_retry(
        f"{BASE_URL}/{endpoint}", timeout=2.5, attempts=2,
        params={"serviceKey": unquote(key), "MobileOS": "ETC", "MobileApp": "Ttangkong", "_type": "json", **query},
    )
    response.raise_for_status()
    content = response.json()["response"]
    if content.get("header", {}).get("resultCode") not in ("0000", "0", "00", 0):
        raise ValueError("관광정보 제공처 응답 오류")
    items = content.get("body", {}).get("items")
    items = items.get("item") if isinstance(items, dict) else None
    if isinstance(items, dict):
        return [items]
    return [item for item in items if isinstance(item, dict)] if isinstance(items, list) else []
