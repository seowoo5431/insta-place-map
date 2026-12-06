"""지도 심벌에서 누른 지점을 소상공인·건강보험심사평가원의 공개 자료로 확인한다."""

from __future__ import annotations

import os
import re
import sqlite3
import unicodedata
from contextlib import closing
from pathlib import Path
from typing import Any

from .geo import distance_meters

CATALOG_PATH = Path(__file__).resolve().parents[1] / "resources" / "public_venues.sqlite"
SOURCES = {
    "shops": "https://www.data.go.kr/data/15083033/fileData.do",
    "care": "https://www.data.go.kr/data/15051059/fileData.do",
}
RADIUS_M = 100


def name_key(value: str) -> str:
    key = "".join(char for char in unicodedata.normalize("NFKC", value).casefold() if char.isalnum())
    return key.removesuffix("점") if len(key) > 2 else key


def verified_phone(phone: str | None) -> str | None:
    clean = re.sub(r"[\s()-]", "", phone or "")
    return phone if re.fullmatch(r"(?:0\d{8,10}|1\d{7}|\+82\d{8,10})", clean) else None


def find(caption: str, lat: float, lng: float) -> dict[str, Any] | None:
    key = name_key(caption)
    path = Path(os.environ.get("PUBLIC_VENUES_PATH") or CATALOG_PATH).resolve()
    if not key or not path.is_file():
        return None
    try:
        with closing(sqlite3.connect(path.as_uri() + "?mode=ro&immutable=1", uri=True)) as conn:
            conn.row_factory = sqlite3.Row
            rows = conn.execute(
                "SELECT DISTINCT name, address, category, phone, lat, lng, source FROM venues "
                "WHERE name_key=? AND lat BETWEEN ? AND ? AND lng BETWEEN ? AND ?",
                (key, lat - 0.001, lat + 0.001, lng - 0.002, lng + 0.002),
            ).fetchall()
    except sqlite3.Error:
        return None
    matches = [row for row in rows if distance_meters(lat, lng, row["lat"], row["lng"]) <= RADIUS_M]
    if not matches:
        return None
    # 같은 건물에 기록이 중복된 경우에는 주소와 이름이 동일할 때만 합친다.
    if len({(name_key(row["name"]), row["address"]) for row in matches}) != 1:
        return None
    item = dict(min(matches, key=lambda row: (row["source"] != "care", distance_meters(lat, lng, row["lat"], row["lng"]))))
    phones = {row["phone"] for row in matches if row["source"] == item["source"] and row["phone"]}
    item["phone"] = next(iter(phones)) if len(phones) == 1 else None
    return item


def lookup(name: str, region_hint: str | None = None) -> dict[str, Any] | None:
    """이름(과 지역 힌트)으로 카탈로그의 한 지점을 찾는다(핫플 시드용).

    정확히 같은 이름을 먼저 보고, 없으면 이름으로 시작하는 지점을 본다. 지역 힌트가
    주소에 들어간 지점만 후보로 남기므로 다른 동네의 같은 이름 가게를 고르지 않는다.
    좌표가 없는 기록은 지도에 핀을 꽂을 수 없어 제외한다.
    """
    key = name_key(name)
    path = Path(os.environ.get("PUBLIC_VENUES_PATH") or CATALOG_PATH).resolve()
    if not key or not path.is_file():
        return None
    try:
        with closing(sqlite3.connect(path.as_uri() + "?mode=ro&immutable=1", uri=True)) as conn:
            conn.row_factory = sqlite3.Row
            rows = conn.execute(
                "SELECT DISTINCT name, address, category, phone, lat, lng, source, name_key "
                "FROM venues WHERE name_key = ? OR name_key LIKE ? LIMIT 200",
                (key, key + "%"),
            ).fetchall()
    except sqlite3.Error:
        return None
    candidates = [
        dict(row)
        for row in rows
        if row["lat"] is not None and row["lng"] is not None and (row["address"] or "").strip()
    ]
    if region_hint:
        narrowed = [row for row in candidates if region_hint in (row["address"] or "")]
        if not narrowed:
            return None
        candidates = narrowed
    if not candidates:
        return None
    # 이름이 정확히 같은 곳 → 이름이 짧은(군더더기 없는) 곳 → 공공데이터(상점) 순.
    candidates.sort(key=lambda row: (row["name_key"] != key, len(row["name"]), row["source"] != "shops"))
    item = candidates[0]
    item.pop("name_key", None)
    phones = {row["phone"] for row in candidates if row["name"] == item["name"] and row["phone"]}
    item["phone"] = next(iter(phones)) if len(phones) == 1 else None
    return item
