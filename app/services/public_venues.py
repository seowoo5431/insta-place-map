"""지도 심벌에서 누른 지점을 소상공인·건강보험심사평가원의 공개 자료로 확인한다.

지도 라벨에 적힌 이름은 공개 자료의 상호와 자주 다르다(2026-12-13 대전 25곳 실측: 지금까지는
7곳만 찾았다). 공개 자료는 `오문창순대국밥식당`·`제일카센타`·`레시피`처럼 영업신고에 적힌
이름이고, 지도는 `오문창순대국밥`·`카포스 제일카센타`·`레시피제과`처럼 짧거나 브랜드가 붙은
이름을 보여 준다. 그래서 이름이 **정확히 같을 때만** 찾던 것을, 이름이 앞뒤로 조금 다른
기록까지 후보로 놓고 **좌표로 확정**하는 쪽으로 바꿨다.

골라도 되는 조건(하나라도 어긋나면 찾지 않는다):
- 이름이 같은 정도(정확히 같음 > 한쪽이 다른 쪽의 앞부분 > 가운데 포함)마다 허용 거리가 다르다.
- 같은 정도로 맞는 **다른 주소의 기록**이 비슷한 거리에 또 있으면 고르지 않는다(옆 가게·다른 지점).
"""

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
# 이름이 정확히 같은 기록을 받아 주는 거리(예전과 같다).
_EXACT_RADIUS_M = 400  # `성심당 대전역점`처럼 공개 자료 좌표가 역사 안쪽이라 285m 떨어진 곳도 있다
# 이름이 한쪽의 앞부분일 때(공개 자료가 `오문창순대국밥식당`인 경우).
_PREFIX_RADIUS_M = 250
# 이름이 가운데 포함될 때(`카포스 제일카센타` ↔ `제일카센타`). 이웃 가게와 헷갈리기 쉬워 짧게 본다.
_CONTAINS_RADIUS_M = 120
# 같은 정도로 맞는 후보가 이만큼 안에 또 있으면 고르지 않는다.
_RIVAL_MARGIN_M = 40
_BOX_LAT = 0.005  # ±555m
_BOX_LNG = 0.007  # ±620m
_MAX_KEY = "\uffff"
# 상호 끝의 지점 표기(`운탄 중리점` → `운탄`).
_BRANCH_TAIL = re.compile(r"(?:본점|지점|분점|직영점|직영|전문점|별관|본관|신관|제?\d+호점|[가-힣0-9]{1,10}점)$")
# 상호 끝의 업종 표기(`레시피제과` → `레시피`). 지도 라벨은 브랜드만 적는 때가 많다.
_TYPE_TAIL = re.compile(
    r"(?:제과점|제과|베이커리|식당|분식|김밥|국밥|칼국수|마트|약국|카페|커피|호프|주점|치킨|피자|"
    r"편의점|문구|세탁|미용실|헤어|노래방|당구장|부동산|학원|의원|병원)$"
)
# 이름이 앞뒤로 다를 때 "같은 가게로 봐도 되는" 꼬리말.
_GENERIC_REST = re.compile(
    r"(?:점|호점|본점|지점|분점|직영점?|전문점|별관|본관|신관|식당|분식|제과점?|베이커리|마트|약국|"
    r"카페|커피|호프|주점|치킨|피자|편의점|국밥|칼국수|김밥|대전|서울|부산|대구|광주|인천|울산|세종)+"
)
# 같은 이름을 다르게 적은 브랜드(지도 라벨 ↔ 영업신고 상호).
_BRAND_ALIASES = (
    ("지에스이십오", "gs25"), ("지에스25", "gs25"), ("지에스", "gs"), ("씨유", "cu"),
    ("세븐일레븐", "7eleven"), ("이마트24", "emart24"), ("스타벅스", "starbucks"),
)
# 상호에서 의미 없는 말(낱말 단위 비교용).
_GENERIC_REST_WORDS = frozenset({
    "점", "호점", "본점", "지점", "분점", "직영점", "직영", "전문점", "별관", "본관", "신관",
    "식당", "분식", "제과", "제과점", "베이커리", "마트", "약국", "카페", "커피", "호프", "주점",
    "치킨", "피자", "편의점", "국밥", "칼국수", "김밥", "맛집", "숍",
})
_REGIONS = (
    "대전광역시", "서울특별시", "부산광역시", "대구광역시", "광주광역시", "인천광역시", "울산광역시",
    "세종특별자치시", "대전", "서울", "부산", "대구", "광주", "인천", "울산", "세종",
)


def name_key(value: str) -> str:
    text = unicodedata.normalize("NFKC", value or "").casefold()
    for alias, brand in _BRAND_ALIASES:
        text = text.replace(alias, brand)
    key = "".join(char for char in text if char.isalnum())
    return key.removesuffix("점") if len(key) > 2 else key


def address_key(address: str) -> str:
    """같은 기록인지 볼 때 쓰는 주소 키. 괄호·띄어쓰기·문장부호만 지운다(층·호는 남긴다)."""
    text = re.sub(r"\([^)]*\)", "", unicodedata.normalize("NFKC", address or ""))
    return "".join(char for char in text if char.isalnum())


def _candidate_keys(caption: str) -> list[str]:
    """지도 라벨 → 공개 자료의 `name_key` 검색어.

    앞의 세 개는 다듬은 상호 그대로(강한 검색어), 뒤는 낱말 하나하나(약한 검색어)다.
    `오문창순대국밥`(라벨) ↔ `오문창순대국밥식당`(자료), `레시피제과` ↔ `레시피`,
    `카포스 제일카센타` ↔ `제일카센타`, `대전 중리동 맛집 맛대맛` ↔ `맛대맛식당…`처럼
    라벨과 상호가 어긋나는 모든 모양을 덮는다.
    """
    text = " ".join(unicodedata.normalize("NFKC", caption or "").split())
    keys: list[str] = []

    def add(value: str) -> None:
        key = name_key(value)
        if len(key) >= 2 and key not in keys:
            keys.append(key)

    add(text)
    without_branch = _BRANCH_TAIL.sub("", text).strip()
    add(without_branch)
    add(_TYPE_TAIL.sub("", without_branch).strip())
    words = [word for word in without_branch.split(" ") if word]
    # 낱말 하나만으로도 찾아본다(`카포스 제일카센타` → `제일카센타`, `맛대맛`). 점수는 아래
    # `_name_score`가 낱말 단위로 다시 보고 정하므로, 여기서는 후보를 넓게 모으기만 한다.
    if len(words) > 1:
        add(words[-1])
        add(name_key(" ".join(words[:-1])))
    return keys[:5]


def _words(name: str) -> list[str]:
    """상호의 낱말(흔한 꼬리말·지역 이름은 지운 것)."""
    words: list[str] = []
    for word in re.split(r"[\s&·,/\\+|_'\"()\[\]]+", unicodedata.normalize("NFKC", name or "")):
        word = word.removesuffix("점") if len(word) > 2 else word
        for region in _REGIONS:
            if word.startswith(region) and len(word) > len(region):
                word = word[len(region):]
                break
        if not word or word in _GENERIC_REST_WORDS:
            continue
        if word.endswith(("동", "읍", "면", "리")) and len(word) <= 4:
            continue
        if word not in _REGIONS:
            words.append(word)
    return words


def _name_score(caption: str, candidate: str) -> int:
    """이름이 같은 정도: 3 같음·꼬리말만 다름, 2 낱말까지 같음, 1 가운데 포함, 0 다름.

    2는 낱말 단위로 본다. 라벨에 브랜드가 더 붙거나(`카포스 제일카센타`) 매장주가 소개말을
    넣어도(`대전 중리동 맛집 맛대맛`) 잡히지만, 한쪽에만 있는 말이 **다른 가게를 가리키는
    말**이면(`성심당 시루케익 전문점` ↔ `성심당 본점`) 잡지 않는다.
    """
    key = name_key(candidate)
    if not key:
        return 0
    best = 0
    for caption_key in _candidate_keys(caption)[:3]:
        if key == caption_key:
            return 3
        short, long = (caption_key, key) if len(caption_key) <= len(key) else (key, caption_key)
        if len(short) >= 2 and long.startswith(short):
            # 남는 말이 업종·지점 표기뿐이면 같은 가게다. 다만 두 글자만 겹치면 업종 이름이
            # 붙었을 때 다른 가게가 잡히므로(`혜화병원` ↔ `혜화칼국수`), 세 글자 이상일 때만
            # 정확히 같은 것으로 본다.
            same = len(short) >= 3 and _GENERIC_REST.fullmatch(long[len(short):])
            best = max(best, 3 if same else 2)
        elif len(short) >= 3 and short in long:
            best = max(best, 1)
    if best:
        return best
    # 글자 짜임새가 완전히 같으면 낱말 순서만 바뀐 같은 이름이다.
    caption_key = name_key(caption)
    if len(caption_key) >= 5 and sorted(caption_key) == sorted(key):
        return 2
    # 낱말 단위: 서로 다른 낱말이 남지 않아야 같은 가게다. 남는 말이 짧은 브랜드(3글자 이하)인
    # 쪽은 라벨 쪽뿐이어도 받아 준다(지도는 브랜드를 붙여 적고, 공개 자료는 상호만 적는다).
    caption_words, candidate_words = _words(caption), _words(candidate)
    if not caption_words or not candidate_words:
        return 0
    shared = [
        word for word in candidate_words
        if any(name_key(word) in name_key(part) or name_key(part) in name_key(word) for part in caption_words)
    ]
    if len(shared) != len(candidate_words):
        return 0
    leftover = [
        word for word in caption_words
        if not any(name_key(word) in name_key(part) or name_key(part) in name_key(word) for part in candidate_words)
    ]
    if all(len(word) <= 3 for word in leftover):
        return 2
    return 0


def _rows(path: Path, key: str, lat: float, lng: float) -> list[sqlite3.Row]:
    """`key`로 시작하는 상호 중 좌표 상자 안의 기록. `(name_key, lat)` 색인을 그대로 탄다."""
    with closing(sqlite3.connect(path.as_uri() + "?mode=ro&immutable=1", uri=True)) as conn:
        conn.row_factory = sqlite3.Row
        return conn.execute(
            "SELECT DISTINCT name, address, category, phone, lat, lng, source FROM venues "
            "WHERE name_key >= ? AND name_key < ? AND lat BETWEEN ? AND ? AND lng BETWEEN ? AND ?",
            (key, key + _MAX_KEY, lat - _BOX_LAT, lat + _BOX_LAT, lng - _BOX_LNG, lng + _BOX_LNG),
        ).fetchall()


def verified_phone(phone: str | None) -> str | None:
    clean = re.sub(r"[\s()-]", "", phone or "")
    return phone if re.fullmatch(r"(?:0\d{8,10}|1\d{7}|\+82\d{8,10})", clean) else None


def find(caption: str, lat: float, lng: float) -> dict[str, Any] | None:
    """지도 라벨(상호) + 좌표 → 공개 자료의 한 기록. 확실하지 않으면 `None`.

    이름이 정확히 같은 기록을 먼저 보고, 없으면 앞부분·가운데가 같은 기록까지 후보로 놓는다.
    후보가 여럿이면 **이름이 더 잘 맞는 쪽**, 같게 맞으면 **좌표가 가까운 쪽**을 고르되, 같은
    정도로 맞는 다른 주소의 기록이 40m 안에 또 있으면 고르지 않는다(옆 건물 다른 가게).
    """
    keys = _candidate_keys(caption)
    path = Path(os.environ.get("PUBLIC_VENUES_PATH") or CATALOG_PATH).resolve()
    if not keys or not path.is_file():
        return None
    gates = {3: _EXACT_RADIUS_M, 2: _PREFIX_RADIUS_M, 1: _CONTAINS_RADIUS_M}
    found: dict[tuple[str, str], tuple[sqlite3.Row, float, int]] = {}
    try:
        for key in keys:
            for row in _rows(path, key, lat, lng):
                score = _name_score(caption, row["name"])
                if not score:
                    continue
                distance = distance_meters(lat, lng, row["lat"], row["lng"])
                if distance > gates[score]:
                    continue
                # 같은 가게의 중복 기록(상점·병원 자료, 주소 표기만 다름)은 한 곳으로 묶는다.
                identity = (name_key(row["name"]), address_key(row["address"]))
                previous = found.get(identity)
                if previous is None or distance < previous[1]:
                    found[identity] = (row, distance, score)
    except sqlite3.Error:
        return None
    if not found:
        return None
    ranked = sorted(found.values(), key=lambda item: (-item[2], item[1], item[0]["source"] != "care"))
    row, distance, score = ranked[0]
    # 같은 정도로 맞는 다른 주소의 기록이 비슷한 거리에 있으면 어느 쪽인지 알 수 없다.
    if any(
        other_score == score and other_distance <= distance + _RIVAL_MARGIN_M
        for _row, other_distance, other_score in ranked[1:]
    ):
        return None
    item = dict(row)
    phones = {
        other["phone"] for other, _d, _s in found.values()
        if other["source"] == item["source"] and other["phone"]
    }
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
