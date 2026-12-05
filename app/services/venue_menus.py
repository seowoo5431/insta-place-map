"""도로명 주소와 상호가 일치하는 매장의 메뉴·가격을 조회한다."""

from __future__ import annotations

import csv
import gzip
import logging
import os
import re
import unicodedata
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from functools import lru_cache
from pathlib import Path
from typing import Any

import httpx

from ..http_retry import get_with_retry
from .geo import distance_meters
from .venue_photos import same_venue_name

SNAPSHOT_DATE = date(2026, 9, 30)
SNAPSHOT_PATH = Path(__file__).resolve().parents[1] / "resources" / f"fair_price_menus_{SNAPSHOT_DATE:%Y%m%d}.csv.gz"
MAX_AGE_DAYS = 183
SOURCE_URL = "https://www.data.go.kr/data/15172358/fileData.do"
HEYYUMI_URL = "https://api.heyyumi.ai/api/v1/places"
HEYYUMI_MAX_AGE_DAYS = 90
_FOOD_CATEGORIES = {"맛집", "카페", "술집"}
_PRICE = re.compile(r"(?:[0-9]{1,7}|[0-9]{1,3}(?:,[0-9]{3}){1,2})", flags=re.ASCII)
_ROAD_ADDRESS = re.compile(r"^(.+?\s[가-힣0-9·.-]+(?:로|길)\s*\d{1,5}(?:-\d{1,5})?)(?=$|[\s,(])")
_CITY_SUFFIX = re.compile(r"^([가-힣]+?)(?:특별자치도|특별자치시|특별시|광역시)(?=\s)")
_PROVINCE_SUFFIX = re.compile(r"^(경기|충청[남북]|전라[남북]|경상[남북]|강원|제주)도(?=\s)")
_SHORT_PROVINCES = {"전라북": "전북", "전라남": "전남", "경상북": "경북", "경상남": "경남", "충청북": "충북", "충청남": "충남"}
_INVALID_NAMES = {"-", "가격", "메뉴", "미확인", "없음", "정보없음", "해당없음", "대표메뉴"}
_LOG = logging.getLogger(__name__)

Menu = tuple[str, int]
Catalog = dict[str, dict[str, list[tuple[str, str, tuple[Menu, ...]]]]]


def _key(text: str) -> str:
    return "".join(unicodedata.normalize("NFKC", text).casefold().split())


def _address(value: str) -> tuple[str, str]:
    value = unicodedata.normalize("NFKC", value).strip().removeprefix("대한민국").lstrip(" ,")
    value = _CITY_SUFFIX.sub(r"\1", value)
    value = _PROVINCE_SUFFIX.sub(r"\1", value)
    region, space, rest = value.partition(" ")
    value = _SHORT_PROVINCES.get(region, region) + space + rest
    match = _ROAD_ADDRESS.match(value)
    if not match:
        return "", ""
    # 괄호의 법정동·건물명은 도로명 주소와 별개다. 양쪽의 층·호수가 다르면 일치시키지 않는다.
    unit = re.sub(r"\([^()]*\)", "", value[match.end():]).strip(" ,")
    return _key(match[1]), _key(unit)


def _row_menus(row: dict[str, str]) -> tuple[Menu, ...]:
    return _priced_items([
        (row.get(f"착한가격메뉴 품목{number}"), _key(row.get(f"착한가격메뉴 가격{number}") or ""))
        for number in range(1, 5)
    ])


def _priced_items(items: list[tuple[object, object]]) -> tuple[Menu, ...]:
    menus: dict[str, Menu] = {}
    conflicts = set()
    for label, price_value in items:
        if not isinstance(label, str) or (not isinstance(price_value, str) and type(price_value) is not int):
            continue
        name = " ".join(label.split())
        key = _key(name)
        raw_price = unicodedata.normalize("NFKC", str(price_value)).strip().removesuffix("원").rstrip()
        if not key or key in _INVALID_NAMES or len(name) > 40:
            continue
        if not _PRICE.fullmatch(raw_price):
            continue
        price = int(raw_price.replace(",", ""))
        if not 0 < price <= 1_000_000:
            continue
        if key in menus and menus[key][1] != price:
            conflicts.add(key)
        menus.setdefault(key, (name, price))
    return tuple(menu for key, menu in menus.items() if key not in conflicts)


@lru_cache(maxsize=1)
def _load_catalog(path: Path) -> Catalog:
    catalog = defaultdict(lambda: defaultdict(list))
    try:
        with gzip.open(path, "rt", encoding="utf-8-sig", newline="") as source:
            for row in csv.DictReader(source):
                if row.get("구분") != "외식업":
                    continue
                name = (row.get("업소명") or "").strip()
                road, unit = _address(row.get("주소") or "")
                if name and road:
                    catalog[road][_key(name)].append((name, unit, _row_menus(row)))
    except (OSError, EOFError, UnicodeError, csv.Error):
        _LOG.exception("공공 메뉴·가격 파일을 읽지 못했습니다.")
        return {}
    return dict(catalog)


def _snapshot_age() -> int:
    return (date.today() - SNAPSHOT_DATE).days


def catalog_status() -> dict[str, Any]:
    entries = sum(len(names) for names in _load_catalog(SNAPSHOT_PATH).values())
    age_days = _snapshot_age()
    return {
        "as_of": SNAPSHOT_DATE.isoformat(),
        "age_days": age_days,
        "entries": entries,
        "available": bool(entries) and 0 <= age_days <= MAX_AGE_DAYS,
    }


def public_menu(place: dict[str, Any]) -> tuple[list[dict[str, Any]], dict[str, str]] | None:
    if place.get("is_sample") or not 0 <= _snapshot_age() <= MAX_AGE_DAYS:
        return None
    name = (place.get("name") or "").strip()
    road, unit = _address(place.get("address") or "")
    if not name or not road:
        return None

    candidates = _load_catalog(SNAPSHOT_PATH).get(road, {})
    exact = candidates.get(_key(name), [])
    if exact:
        matches = [menus for _, current_unit, menus in exact if not unit or not current_unit or unit == current_unit]
    else:
        # 같은 도로명 주소에서만 생략된 지점·업종 표기를 보완한다. 다른 층이나 복수 후보는 표시하지 않는다.
        matches = [
            menus for rows in candidates.values() for candidate, current_unit, menus in rows
            if (unit == current_unit or (not unit and current_unit == "1층")) and same_venue_name(name, candidate)
        ]
    if len(matches) != 1 or not matches[0]:
        return None

    return [{"name": name, "price": price} for name, price in matches[0]], {
        "label": "행정안전부 착한가격업소",
        "url": SOURCE_URL,
        "as_of": SNAPSHOT_DATE.isoformat(),
    }


def heyyumi_key() -> str:
    return "" if os.environ.get("GEOCODE_PROVIDER") == "offline" else os.environ.get("HEYYUMI_API_KEY", "").strip()


def _live_address(value: str) -> tuple[str, str]:
    # 층·호·동이 괄호 안에 있어도 지점 확인에 쓴다.
    value = re.sub(r"\(([^()]*(?:\d+(?:층|호|동)|지하)[^()]*)\)", r" \1 ", value)
    return _address(value)


def _coordinates_agree(place: dict[str, Any], candidate: dict[str, Any]) -> bool:
    lat, lng = place.get("lat"), place.get("lng")
    if place.get("coord_accuracy") not in {"exact", "manual"} or lat is None or lng is None:
        return True
    location = candidate.get("location")
    if not isinstance(location, dict):
        return False
    cand_lat, cand_lng = location.get("lat"), location.get("lng")
    return (
        type(cand_lat) in {int, float} and type(cand_lng) in {int, float}
        and -90 <= cand_lat <= 90 and -180 <= cand_lng <= 180
        and distance_meters(lat, lng, cand_lat, cand_lng) <= 150
    )


def _confirmed_candidate(place: dict[str, Any], candidates: list[Any]) -> dict[str, Any] | None:
    road, unit = _live_address(place["address"])
    matches = {}
    for candidate in candidates:
        if not isinstance(candidate, dict):
            continue
        name, address, place_id = candidate.get("name"), candidate.get("address"), candidate.get("id")
        if not isinstance(name, str) or not same_venue_name(place["name"], name) or not isinstance(address, dict):
            continue
        if not isinstance(place_id, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", place_id):
            continue
        candidate_road = address.get("road")
        if not isinstance(candidate_road, str):
            continue
        candidate_road, candidate_unit = _live_address(candidate_road)
        if road == candidate_road and (unit == candidate_unit or (not unit and candidate_unit == "1층")):
            matches[place_id] = candidate
    if len(matches) != 1:
        return None
    candidate = next(iter(matches.values()))
    return candidate if candidate.get("possiblyClosed") is False and _coordinates_agree(place, candidate) else None


def _recent_observation(value: object) -> str | None:
    if not isinstance(value, str):
        return None
    korea_time = timezone(timedelta(hours=9))
    try:
        seen_at = datetime.fromisoformat(value)
    except ValueError:
        return None
    if not seen_at.tzinfo:
        return None
    day = seen_at.astimezone(korea_time).date()
    return day.isoformat() if 0 <= (datetime.now(korea_time).date() - day).days <= HEYYUMI_MAX_AGE_DAYS else None


def can_lookup_live_menu(place: dict[str, Any]) -> bool:
    return (
        place.get("category") in _FOOD_CATEGORIES and not place.get("is_sample")
        and bool(place.get("name") and _live_address(place.get("address") or "")[0])
    )


def heyyumi_menu(place: dict[str, Any], key: str) -> tuple[list[dict[str, Any]], dict[str, str]] | None:
    if not key or not can_lookup_live_menu(place):
        return None
    try:
        response = get_with_retry(
            HEYYUMI_URL, headers={"Authorization": f"Bearer {key}"},
            params={"keyword": place["name"], "fields": "core,menu", "page_size": 20},
            timeout=2.5, attempts=2,
        )
        if response.status_code != 200:
            return None
        payload = response.json()
    except (httpx.TransportError, ValueError):
        return None
    rows = payload.get("data") if isinstance(payload, dict) and payload.get("success") is True else None
    candidate = _confirmed_candidate(place, rows) if isinstance(rows, list) else None
    if not candidate:
        return None
    date_seen = _recent_observation(candidate.get("lastSeenAt"))
    menus = candidate.get("menu")
    if not date_seen or not isinstance(menus, list):
        return None
    items = _priced_items([(item.get("name"), item.get("price")) for item in menus if isinstance(item, dict)])
    if not items:
        return None
    place_id = candidate["id"]
    source_url = candidate.get("placeUrl")
    if not isinstance(source_url, str) or not re.fullmatch(rf"https://heyyumi\.ai/(?:[a-z]{{2}}/)?places/{re.escape(place_id)}", source_url):
        source_url = f"https://heyyumi.ai/places/{place_id}"
    return [{"name": name, "price": price} for name, price in items], {
        "label": "헤이유미",
        "as_of": date_seen,
        "url": source_url,
    }
