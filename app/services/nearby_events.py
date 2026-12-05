"""한국관광공사 행사 중 날짜와 위치를 확인할 수 있는 일정만 보여 준다."""

from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from urllib.parse import urlsplit

import httpx

from .geo import distance_meters
from .tour_api import fetch_items

RADIUS_M = 5000
FESTIVAL_LIST = "https://korean.visitkorea.or.kr/kfes/list/wntyFstvlList.do"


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
        details = fetch_items("detailIntro2", key, contentId=item["contentid"], contentTypeId=15)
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
        rows = fetch_items("locationBasedList2", key, mapX=lng, mapY=lat, radius=RADIUS_M, contentTypeId=15, numOfRows=30, arrange="E")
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
