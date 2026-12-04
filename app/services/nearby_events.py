"""한국관광공사 행사 중 날짜와 위치를 확인할 수 있는 일정만 보여 준다."""

from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from urllib.parse import unquote, urlsplit

import httpx

from ..http_retry import get_with_retry
from .geo import distance_meters

TOUR_API = "https://apis.data.go.kr/B551011/KorService2"
RADIUS_M = 5000
FESTIVAL_LIST = "https://korean.visitkorea.or.kr/kfes/list/wntyFstvlList.do"


def _items(endpoint: str, key: str, **query) -> list[dict]:
    response = get_with_retry(
        f"{TOUR_API}/{endpoint}", timeout=2.5, attempts=2,
        params={"serviceKey": unquote(key), "MobileOS": "ETC", "MobileApp": "Ttangkong", "_type": "json", **query},
    )
    response.raise_for_status()
    content = response.json()["response"]
    if content.get("header", {}).get("resultCode") not in ("0000", "0", "00", 0):
        raise ValueError("행사 제공처 응답 오류")
    items = content.get("body", {}).get("items")
    items = items.get("item") if isinstance(items, dict) else None
    if isinstance(items, dict):
        return [items]
    return [item for item in items if isinstance(item, dict)] if isinstance(items, list) else []


def _event_date(value: object) -> date | None:
    digits = str(value or "")
    if len(digits) != 8 or not digits.isascii() or not digits.isdigit():
        return None
    try:
        return datetime.strptime(digits, "%Y%m%d").date()
    except ValueError:
        return None


def _event_details(key: str, item: dict) -> dict:
    if _event_date(item.get("eventstartdate")) and _event_date(item.get("eventenddate")):
        return item
    try:
        details = _items("detailIntro2", key, contentId=item["contentid"], contentTypeId=15)
        return {**item, **details[0]} if details else item
    except (httpx.HTTPError, KeyError, TypeError, ValueError):
        return item


def _event_image_url(item: dict) -> str | None:
    for field in ("firstimage2", "firstimage"):
        value = str(item.get(field) or "").strip()
        try:
            url = urlsplit(value)
        except ValueError:
            continue
        if url.scheme in {"http", "https"} and url.netloc.lower() in {"tong.visitkorea.or.kr", "www.visitkorea.or.kr"}:
            return url._replace(scheme="https").geturl()
    return None


def discover(lat: float, lng: float, key: str) -> dict:
    result = {"items": [], "source_url": FESTIVAL_LIST, "status": "available"}
    if not key:
        return {**result, "status": "unconfigured"}
    try:
        rows = _items("locationBasedList2", key, mapX=lng, mapY=lat, radius=RADIUS_M, contentTypeId=15, numOfRows=30, arrange="E")
    except (httpx.HTTPError, KeyError, TypeError, ValueError):
        return {**result, "status": "unavailable"}

    candidates = {}
    for row in rows:
        try:
            identifier = str(row["contentid"])
            latitude, longitude = float(row["mapy"]), float(row["mapx"])
            if not identifier.isdigit() or not (-90 <= latitude <= 90 and -180 <= longitude <= 180):
                continue
        except (KeyError, TypeError, ValueError):
            continue
        distance = distance_meters(lat, lng, latitude, longitude)
        if distance <= RADIUS_M and str(row.get("title") or "").strip():
            candidates.setdefault(identifier, {**row, "lat": latitude, "lng": longitude, "distance_m": round(distance)})

    today = datetime.now(timezone(timedelta(hours=9))).date()
    nearest = sorted(candidates.values(), key=lambda item: item["distance_m"])[:8]
    with ThreadPoolExecutor(max_workers=4) as workers:
        for item in workers.map(lambda row: _event_details(key, row), nearest):
            start, end = _event_date(item.get("eventstartdate")), _event_date(item.get("eventenddate"))
            status = str(item.get("progresstype") or "")
            if not start or not end or end < max(today, start) or start > today + timedelta(days=7) or "취소" in status or "연기" in status:
                continue
            result["items"].append({
                "id": str(item["contentid"]), "name": str(item["title"]), "address": item.get("addr1") or None,
                "start_date": start.isoformat(), "end_date": end.isoformat(),
                "lat": item["lat"], "lng": item["lng"], "distance_m": item["distance_m"],
                "image_url": _event_image_url(item),
            })
    return result
