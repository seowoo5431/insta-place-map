"""상호와 주소를 대조한 장소의 사진을 연결한다."""

from __future__ import annotations

import hmac
import logging
import os
import re
import time
import unicodedata
from dataclasses import dataclass
from typing import Any

import httpx

from .. import auth
from ..http_retry import post_with_retry
from .geo import distance_meters

SEARCH_URL = "https://places.googleapis.com/v1/places:searchText"
PLACE_ID_PATTERN = r"[A-Za-z0-9_-]{1,300}"
_PHOTO_TOKEN_MAX_LENGTH = 300
PHOTO_LINK_TTL_SECONDS = 600
_FIELDS = "places.id,places.displayName,places.formattedAddress,places.photos,places.businessStatus"
_ROAD_ADDRESS = re.compile(r"^(.+?\s[가-힣0-9·.-]+(?:로|길)\s*\d{1,5}(?:-\d{1,5})?)(?=$|[\s,(])[\s,]*(.*)$")
_BUILDING_NOTE = re.compile(r"(?:(?:(?!지하|\d\s*(?:층|호|동))[가-힣A-Za-z0-9·.\-\s])+(?:빌딩|타워|센터|프라자|플라자|상가|건물|몰)(?:\s+1층)?|1층)")
_SAME_BUILDING_RADIUS_M = 35
_LOG = logging.getLogger("uvicorn.error.venue_photos")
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
    return f"/venue-photos/{token}" if len(token) <= _PHOTO_TOKEN_MAX_LENGTH else None


def verified_photo_place_id(token: str) -> str | None:
    if not re.fullmatch(PLACE_ID_PATTERN, token):
        return None
    parts = token.rsplit("_", 2)
    if len(parts) != 3:
        return None
    place_id, expires, signature = parts
    if not place_id or place_id.startswith("kto-") or not expires.isdigit() or int(expires) < int(time.time()):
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


def venue_address_key(text: str) -> str:
    text = _lookup_address(text)
    province, space, rest = text.partition(" ")
    return _compact(_PROVINCES.get(province, province) + space + rest)


def _road_building(address: str) -> tuple[str, str] | None:
    match = _ROAD_ADDRESS.fullmatch(_lookup_address(address))
    return (venue_address_key(match[1]), match[2].strip(" ()")) if match else None


def _near_verified_coordinates(coordinates: tuple[float, float], location: object) -> bool:
    if not isinstance(location, dict):
        return False
    lat, lng = location.get("latitude"), location.get("longitude")
    return (
        type(lat) in {int, float} and type(lng) in {int, float}
        and -90 <= lat <= 90 and -180 <= lng <= 180
        and distance_meters(*coordinates, lat, lng) <= _SAME_BUILDING_RADIUS_M
    )


@dataclass(frozen=True)
class PhotoLookup:
    reason: str
    place_id: str | None = None
    status_code: int | None = None


def _match_candidates(
    name: str, address: str, key: str, *, coordinates: tuple[float, float] | None = None,
    fields: str = _FIELDS,
) -> tuple[str, dict[str, Any] | None, int | None]:
    """주소·상호가 일치하는 장소 하나를 고른다. 사진·영업시간 조회가 같은 판단을 쓴다.

    돌려주는 값: (이유, 고른 후보, 제공처 HTTP 상태). 이유가 `matched`일 때만 후보가 있다.
    """
    normalized_address = venue_address_key(address)
    if not _branch_name(name) or not normalized_address:
        return "invalid_place", None, None

    query: dict[str, Any] = {"textQuery": f"{name} {_lookup_address(address)}", "languageCode": "ko", "regionCode": "KR", "pageSize": 10}
    if coordinates is not None:
        fields += ",places.location"
        lat, lng = coordinates
        query["locationBias"] = {"circle": {"center": {"latitude": lat, "longitude": lng}, "radius": 250.0}}
    try:
        response = post_with_retry(
            SEARCH_URL,
            headers={"X-Goog-Api-Key": key, "X-Goog-FieldMask": fields},
            json=query,
            timeout=2.0,
        )
        if response.status_code != 200:
            return "provider_http_error", None, response.status_code
        payload = response.json()
    except httpx.TimeoutException:
        return "provider_timeout", None, None
    except httpx.TransportError:
        return "provider_connection_error", None, None
    except ValueError:
        return "invalid_response", None, None

    places = payload.get("places", []) if isinstance(payload, dict) else None
    if not isinstance(places, list):
        return "invalid_response", None, None
    matches: dict[str, Any] = {}
    building_matches: dict[str, Any] = {}
    nearby_building_ids = set()
    saved_building = _road_building(address) if coordinates is not None else None
    for candidate in places:
        if not isinstance(candidate, dict) or candidate.get("businessStatus") == "CLOSED_PERMANENTLY":
            continue
        place_id = candidate.get("id")
        display = candidate.get("displayName")
        display_name = display.get("text") if isinstance(display, dict) else None
        candidate_address = candidate.get("formattedAddress")
        if not (isinstance(place_id, str) and re.fullmatch(PLACE_ID_PATTERN, place_id)
                and isinstance(display_name, str) and isinstance(candidate_address, str)):
            continue
        if venue_address_key(candidate_address) == normalized_address and same_venue_name(name, display_name):
            matches[place_id] = candidate
        elif coordinates is not None and saved_building and _branch_name(name) == _branch_name(display_name):
            building = _road_building(candidate_address)
            if not building or saved_building[0] != building[0] or not _near_verified_coordinates(coordinates, candidate.get("location")):
                continue
            nearby_building_ids.add(place_id)
            # 한 쪽에만 붙은 건물명이나 1층 표기를 허용한다. 다른 호·층의 동명 매장이 있으면 보완하지 않는다.
            saved_note, candidate_note = saved_building[1], building[1]
            if not (saved_note and candidate_note) and _BUILDING_NOTE.fullmatch(saved_note or candidate_note):
                building_matches[place_id] = candidate

    if not matches:
        if len(nearby_building_ids) > 1:
            return "ambiguous_match", None, None
        matches = building_matches
    if not matches:
        return "no_match", None, None
    if len(matches) > 1:
        return "ambiguous_match", None, None
    return "matched", next(iter(matches.values())), None


def lookup_photo(name: str, address: str, key: str, *, coordinates: tuple[float, float] | None = None) -> PhotoLookup:
    """주소와 상호가 모두 일치하고 모호하지 않은 지점만 선택한다."""
    reason, candidate, status_code = _match_candidates(name, address, key, coordinates=coordinates)
    if candidate is None:
        return PhotoLookup(reason, status_code=status_code)
    photos = candidate.get("photos")
    if isinstance(photos, list) and photos:
        return PhotoLookup("matched", candidate["id"])
    return PhotoLookup("no_photos")


def photo_place_id(name: str, address: str, key: str, *, coordinates: tuple[float, float] | None = None) -> str | None:
    result = lookup_photo(name, address, key, coordinates=coordinates)
    if not result.place_id:
        # 운영 로그에 결과만 기록한다. 가게 이름, 주소, 인증 키는 남기지 않는다.
        _LOG.info("venue_photo_lookup reason=%s http=%s", result.reason, result.status_code or "-")
    return result.place_id
