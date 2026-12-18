"""도로명 주소와 상호가 일치하는 매장의 메뉴·가격을 조회한다."""

from __future__ import annotations

import csv
import gzip
import logging
import re
import unicodedata
from collections import defaultdict
from datetime import date
from functools import lru_cache
from pathlib import Path
from typing import Any

SNAPSHOT_DATE = date(2026, 9, 30)
SNAPSHOT_PATH = Path(__file__).resolve().parents[1] / "resources" / f"fair_price_menus_{SNAPSHOT_DATE:%Y%m%d}.csv.gz"
MAX_AGE_DAYS = 183
SOURCE_URL = "https://www.data.go.kr/data/15172358/fileData.do"
_PRICE = re.compile(r"(?:[0-9]{1,7}|[0-9]{1,3}(?:,[0-9]{3}){1,2})", flags=re.ASCII)
_ROAD_ADDRESS = re.compile(r"^(.+?\s[가-힣0-9·.-]+(?:로|길)\s*\d{1,5}(?:-\d{1,5})?)(?=$|[\s,(])")
_CITY_SUFFIX = re.compile(r"^([가-힣]+?)(?:특별자치도|특별자치시|특별시|광역시)(?=\s)")
_PROVINCE_SUFFIX = re.compile(r"^(경기|충청[남북]|전라[남북]|경상[남북]|강원|제주)도(?=\s)")
_SHORT_PROVINCES = {"전라북": "전북", "전라남": "전남", "경상북": "경북", "경상남": "경남", "충청북": "충북", "충청남": "충남"}
_INVALID_NAMES = {"-", "가격", "메뉴", "미확인", "없음", "정보없음", "해당없음", "대표메뉴"}
_LOG = logging.getLogger(__name__)

Menu = tuple[str, int]
Catalog = dict[tuple[str, str], list[tuple[str, tuple[Menu, ...]]]]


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
def menu_name_keys(path: Path = SNAPSHOT_PATH) -> frozenset[str]:
    """공공 메뉴판에 실린 **메뉴 이름**의 정규화 집합(13차 P0 메뉴명 오인 가드).

    가격이 함께 적힌 품목만 메뉴로 본다(`_priced_items`와 같은 기준). `마라탕(400g)`처럼
    용량 괄호가 붙은 표기는 괄호를 떼어 낸 기본 이름도 넣어, 상호로 확정된 이름이
    메뉴 사전 단어와 **정확히 같은지** 비교할 수 있게 한다.
    """
    keys: set[str] = set()
    try:
        with gzip.open(path, "rt", encoding="utf-8-sig", newline="") as source:
            for row in csv.DictReader(source):
                if row.get("구분") != "외식업":
                    continue
                items = [
                    (row.get(f"착한가격메뉴 품목{number}"), _key(row.get(f"착한가격메뉴 가격{number}") or ""))
                    for number in range(1, 5)
                ]
                for label, _price in _priced_items(items):
                    keys.add(_key(label))
                    base = _key(re.sub(r"[\(\[][^)\]]*[\)\]]", " ", label))
                    if len(base) >= 2:
                        keys.add(base)
    except (OSError, EOFError, UnicodeError, csv.Error):
        _LOG.exception("공공 메뉴·가격 파일을 읽지 못했습니다(메뉴명 사전).")
        return frozenset()
    return frozenset(key for key in keys if key and key not in _INVALID_NAMES)


@lru_cache(maxsize=1)
def _load_catalog(path: Path) -> Catalog:
    catalog = defaultdict(list)
    try:
        with gzip.open(path, "rt", encoding="utf-8-sig", newline="") as source:
            for row in csv.DictReader(source):
                if row.get("구분") != "외식업":
                    continue
                name = _key(row.get("업소명") or "")
                road, unit = _address(row.get("주소") or "")
                if name and road:
                    catalog[(name, road)].append((unit, _row_menus(row)))
    except (OSError, EOFError, UnicodeError, csv.Error):
        _LOG.exception("공공 메뉴·가격 파일을 읽지 못했습니다.")
        return {}
    return dict(catalog)


def _snapshot_age() -> int:
    return (date.today() - SNAPSHOT_DATE).days


def catalog_status() -> dict[str, Any]:
    entries = len(_load_catalog(SNAPSHOT_PATH))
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
    name = _key(place.get("name") or "")
    road, unit = _address(place.get("address") or "")
    if not name or not road:
        return None

    candidates = _load_catalog(SNAPSHOT_PATH).get((name, road), [])
    matches = [menus for current_unit, menus in candidates if not unit or not current_unit or unit == current_unit]
    if len(matches) != 1 or not matches[0]:
        return None

    return [{"name": name, "price": price} for name, price in matches[0]], {
        "label": "행정안전부 착한가격업소",
        "url": SOURCE_URL,
        "as_of": SNAPSHOT_DATE.isoformat(),
    }
