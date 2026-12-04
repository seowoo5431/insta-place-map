"""상호와 주소를 대조한 장소의 공개 대표 사진을 연결한다."""

from __future__ import annotations

import hmac
import os
import re
import time
import unicodedata
from base64 import urlsafe_b64decode, urlsafe_b64encode
from binascii import Error as DecodeError
from typing import Any
from urllib.parse import urlsplit

import httpx

from .. import auth
from ..http_retry import post_with_retry
from . import tour_api

SEARCH_URL = "https://places.googleapis.com/v1/places:searchText"
PLACE_ID_PATTERN = r"[A-Za-z0-9_-]{1,300}"
PHOTO_LINK_TTL_SECONDS = 600
_FIELDS = "places.id,places.displayName,places.formattedAddress,places.photos,places.businessStatus"
TOUR_PREFIX = "kto-"
_TOUR_ORIGIN = "https://tong.visitkorea.or.kr"
_TOUR_IMAGE = r"/cms/resource/\d+/[A-Za-z0-9_-]+\.(?:jpg|jpeg|png|webp)"
_PROVINCES = {
    **{f"{city}광역시": city for city in ("부산", "대구", "인천", "광주", "대전", "울산")},
    "서울특별시": "서울",
    "세종특별자치시": "세종",
    "강원특별자치도": "강원",
    "강원도": "강원",
    "전북특별자치도": "전북",
    "전라북도": "전북",
    "제주특별자치도": "제주",
    "제주도": "제주",
    "경기도": "경기",
    "충청북도": "충북",
    "충청남도": "충남",
    "전라남도": "전남",
    "경상북도": "경북",
    "경상남도": "경남",
}


def lookup_key() -> str:
    if os.environ.get("GEOCODE_PROVIDER") == "offline" or not browser_key():
        return ""
    return os.environ.get("GOOGLE_PLACES_SERVER_KEY", "").strip()


def browser_key() -> str:
    return os.environ.get("GOOGLE_PLACES_WIDGET_KEY", "").strip()


def _link_signature(place_id: str, expires: str) -> str:
    message = f"venue-photo:{expires}:{place_id}".encode("ascii")
    return hmac.digest(auth.secret(), message, "sha256").hex()[:32]


def photo_path(place_id: str) -> str | None:
    expires = str(int(time.time()) + PHOTO_LINK_TTL_SECONDS)
    token = f"{place_id}_{expires}_{_link_signature(place_id, expires)}"
    return f"/venue-photos/{token}" if len(token) <= 300 else None


def verified_photo_place_id(token: str) -> str | None:
    if not re.fullmatch(PLACE_ID_PATTERN, token):
        return None
    parts = token.rsplit("_", 2)
    if len(parts) != 3:
        return None
    place_id, expires, signature = parts
    if not place_id or not expires.isdigit() or int(expires) < int(time.time()):
        return None
    return place_id if hmac.compare_digest(signature, _link_signature(place_id, expires)) else None


def _compact(text: str) -> str:
    return re.sub(r"\s+", "", unicodedata.normalize("NFKC", text)).casefold()


def _branch_name(text: str) -> str:
    return _compact(text).removesuffix("점")


def same_venue_name(query: str, candidate: str) -> bool:
    if _branch_name(query) == _branch_name(candidate):
        return True
    # 주소까지 같은 후보에서만, 저장할 때 생략한 지점·업종 표기를 보완한다.
    name = _compact(query)
    candidate_with_space = unicodedata.normalize("NFKC", candidate).casefold().strip()
    base, separator, branch = candidate_with_space.rpartition(" ")
    if separator and _compact(base) == name and re.fullmatch(r"[가-힣0-9a-z]{2,12}점", branch):
        return True
    candidate_name = _compact(candidate)
    return len(name) >= 3 and candidate_name.startswith(name) and candidate_name[len(name):] in {"제과", "베이커리"}


def _lookup_address(text: str) -> str:
    text = unicodedata.normalize("NFKC", text).strip()
    text = re.sub(r"^대한민국[,\s]+", "", text)
    text = re.sub(r"(?<=[\d)])[,\s]+\d{5}$", "", text)
    # 공공데이터가 도로명과 건물번호 뒤에 덧붙인 법정동만 떼어 낸다. 층·호·건물동은 지점 구분에 쓴다.
    return re.sub(r"(?<=\d)[,\s]*\((?!제?\d+동\))[가-힣][가-힣\d·-]*(?:동|읍|면|리|\d가)\)$", "", text)


def _address(text: str) -> str:
    text = _lookup_address(text)
    province, space, rest = text.partition(" ")
    return _compact(_PROVINCES.get(province, province) + space + rest)


def photo_place_id(name: str, address: str, key: str) -> str | None:
    """주소와 상호가 모두 일치하고 모호하지 않은 지점만 선택한다."""
    normalized_address = _address(address)
    if not _branch_name(name) or not normalized_address:
        return None

    try:
        response = post_with_retry(
            SEARCH_URL,
            headers={"X-Goog-Api-Key": key, "X-Goog-FieldMask": _FIELDS},
            json={"textQuery": f"{name} {_lookup_address(address)}", "languageCode": "ko", "regionCode": "KR", "pageSize": 10},
            timeout=2.0,
        )
        if response.status_code != 200:
            return None
        payload = response.json()
    except (httpx.TransportError, ValueError):
        return None

    places = payload.get("places") if isinstance(payload, dict) else None
    if not isinstance(places, list):
        return None
    matches: dict[str, Any] = {}
    for candidate in places:
        if not isinstance(candidate, dict) or candidate.get("businessStatus") == "CLOSED_PERMANENTLY":
            continue
        place_id = candidate.get("id")
        display = candidate.get("displayName")
        display_name = display.get("text") if isinstance(display, dict) else None
        candidate_address = candidate.get("formattedAddress")
        if (
            isinstance(place_id, str) and re.fullmatch(PLACE_ID_PATTERN, place_id)
            and isinstance(display_name, str) and same_venue_name(name, display_name)
            and isinstance(candidate_address, str) and _address(candidate_address) == normalized_address
        ):
            matches[place_id] = candidate.get("photos")

    if len(matches) != 1:
        return None
    place_id, photos = next(iter(matches.items()))
    if isinstance(photos, list) and photos:
        return place_id
    return None


def _tour_image_path(value: object) -> str | None:
    if not isinstance(value, str):
        return None
    try:
        url = urlsplit(value)
    except ValueError:
        return None
    if (
        url.scheme in {"http", "https"} and url.netloc == "tong.visitkorea.or.kr"
        and not url.query and not url.fragment and re.fullmatch(_TOUR_IMAGE, url.path, flags=re.ASCII | re.IGNORECASE)
    ):
        return url.path
    return None


def tour_photo_id(name: str, address: str, key: str) -> str | None:
    try:
        places = tour_api.fetch_items("searchKeyword2", key, keyword=name, numOfRows=30)
    except (httpx.HTTPError, AttributeError, KeyError, TypeError, ValueError):
        return None
    matches = {}
    normalized_address = _address(address)
    for candidate in places:
        title = candidate.get("title")
        if not isinstance(title, str) or not same_venue_name(name, title):
            continue
        candidate_address = f"{candidate.get('addr1') or ''} {candidate.get('addr2') or ''}".strip()
        content_id = str(candidate.get("contentid") or "")
        if _address(candidate_address) == normalized_address and re.fullmatch(r"[0-9]+", content_id):
            matches[content_id] = candidate
    if len(matches) != 1:
        return None
    candidate = next(iter(matches.values()))
    license_type = candidate.get("cpyrhtDivCd")
    image = _tour_image_path(candidate.get("firstimage"))
    if license_type not in ("Type1", "Type3") or not image:
        return None
    encoded = urlsafe_b64encode(image.encode("ascii")).decode("ascii").rstrip("=")
    return f"{TOUR_PREFIX}{license_type[-1]}-{encoded}"


def tour_photo_details(photo_id: str) -> tuple[str, str] | None:
    match = re.fullmatch(r"kto-([13])-([A-Za-z0-9_-]+)", photo_id)
    if not match:
        return None
    license_number, encoded = match.groups()
    try:
        path = urlsafe_b64decode(encoded + "=" * (-len(encoded) % 4)).decode("ascii")
    except (DecodeError, UnicodeDecodeError):
        return None
    if not re.fullmatch(_TOUR_IMAGE, path, flags=re.ASCII | re.IGNORECASE):
        return None
    return _TOUR_ORIGIN + path, license_number
