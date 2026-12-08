"""상호와 주소를 대조한 장소의 사진을 연결한다."""

from __future__ import annotations

import hmac
import logging
import os
import re
import threading
import time
import unicodedata
from dataclasses import dataclass
from datetime import datetime
from typing import Any

import httpx

from .. import auth
from ..http_retry import get_with_retry, post_with_retry
from . import places_budget
from .geo import distance_meters

SEARCH_URL = "https://places.googleapis.com/v1/places:searchText"
PLACE_ID_PATTERN = r"[A-Za-z0-9_-]{1,300}"
_PHOTO_TOKEN_MAX_LENGTH = 300
PHOTO_LINK_TTL_SECONDS = 600
# 사진이 없다고 확인된 장소는 한 달에 한 번만 다시 본다. 구글에 나중에 사진이 올라오는
# 가게도 있어 영구히 포기하지는 않되, 앱을 열 때마다 같은 곳을 다시 부르지는 않는다.
NO_PHOTO_RETRY_SECONDS = 30 * 24 * 60 * 60
# 장소 저장·목록 응답을 늦추지 않도록 짧게 끊는다(넘으면 사진 없이 넘어간다).
SEARCH_TIMEOUT_SECONDS = 3.0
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
    """서버가 Places API (New)를 부를 때 쓰는 키. 없으면 빈 값 — 호출부는 조용히 건너뛴다.

    `GOOGLE_PLACES_API_KEY`를 먼저 보고, 예전 이름 `GOOGLE_PLACES_SERVER_KEY`도 받는다(운영
    환경변수를 새로 넣지 않아도 되게). 사진은 서버가 바이트로 프록시하므로 브라우저 키는
    예전 위젯 페이지(`/venue-photos/{token}`)에서만 쓴다.
    """
    if os.environ.get("GEOCODE_PROVIDER") == "offline":
        return ""
    for name in ("GOOGLE_PLACES_API_KEY", "GOOGLE_PLACES_SERVER_KEY"):
        key = os.environ.get(name, "").strip()
        if key:
            return key
    return ""


def browser_key() -> str:
    return os.environ.get("GOOGLE_PLACES_WIDGET_KEY", "").strip()


def fill_enabled() -> bool:
    """저장·목록 뒤 백그라운드로 사진을 채울지. `PINMAP_VENUE_PHOTO_FILL=0`이면 끈다.

    키를 지우지 않고 잠시 멈추고 싶을 때(비용 점검·장애) 쓰는 스위치다. 기본은 켜짐.
    """
    return os.environ.get("PINMAP_VENUE_PHOTO_FILL", "1").strip().lower() not in {"0", "false", "off", "no"}


_TRUTHY = {"1", "true", "yes", "on"}


def allowed_owners() -> set[str]:
    """자동 채우기를 허용한 테스트 계정(소유자 id) 목록. 쉼표로 구분한다."""
    raw = os.environ.get("PINMAP_VENUE_PHOTO_OWNERS", "")
    return {part.strip() for part in raw.split(",") if part.strip()}


def lookup_allowed(owner_id: str | None) -> bool:
    """이 계정이 구글에 사진을 **새로 확인**해도 되는지.

    사진 채우기는 아직 테스트 단계라 허용한 계정에서만 돈다(`PINMAP_VENUE_PHOTO_OWNERS`).
    목록이 비어 있으면 아무도 자동으로 부르지 않는다 — 이미 확인해 둔 지점 id가 있는
    장소의 사진은 그대로 보여 준다(제공처 호출 0회). 개발·테스트에서 전체를 열려면
    `PINMAP_VENUE_PHOTO_ALLOW_ALL=1`을 쓴다.
    """
    if os.environ.get("PINMAP_VENUE_PHOTO_ALLOW_ALL", "").strip().lower() in _TRUTHY:
        return True
    return bool(owner_id) and owner_id in allowed_owners()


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


def _note_http_status(bucket: str, status_code: int) -> None:
    """제공처 응답 코드 → 쿨다운. 429와 5xx만 일시 오류로 본다(4xx는 설정·키 문제)."""
    if status_code == 429 or status_code >= 500:
        places_budget.note_transient_error(bucket)
    elif 200 <= status_code < 300:
        places_budget.note_success(bucket)


def _match_candidates(
    name: str, address: str, key: str, *, coordinates: tuple[float, float] | None = None,
    fields: str = _FIELDS, timeout: float = 2.0,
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
    # 하루 상한·일시 오류 쿨다운은 검색·상세·다운로드를 따로 센다(places_budget).
    blocked = places_budget.consume(places_budget.BUCKET_SEARCH)
    if blocked:
        return blocked, None, None
    try:
        response = post_with_retry(
            SEARCH_URL,
            headers={"X-Goog-Api-Key": key, "X-Goog-FieldMask": fields},
            json=query,
            timeout=timeout,
        )
        if response.status_code != 200:
            _note_http_status(places_budget.BUCKET_SEARCH, response.status_code)
            return "provider_http_error", None, response.status_code
        places_budget.note_success(places_budget.BUCKET_SEARCH)
        payload = response.json()
    except httpx.TimeoutException:
        places_budget.note_transient_error(places_budget.BUCKET_SEARCH)
        return "provider_timeout", None, None
    except httpx.TransportError:
        places_budget.note_transient_error(places_budget.BUCKET_SEARCH)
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


def lookup_photo(
    name: str, address: str, key: str, *, coordinates: tuple[float, float] | None = None,
    timeout: float = 2.0,
) -> PhotoLookup:
    """주소와 상호가 모두 일치하고 모호하지 않은 지점만 선택한다."""
    reason, candidate, status_code = _match_candidates(
        name, address, key, coordinates=coordinates, timeout=timeout,
    )
    if candidate is None:
        return PhotoLookup(reason, status_code=status_code)
    photos = candidate.get("photos")
    if isinstance(photos, list) and photos:
        # 검색 응답에 이미 사진 이름·출처가 들어 있으면 상세를 한 번 더 부르지 않게 남겨 둔다.
        # 출처가 비어 있는 응답은 남기지 않는다(상세에서 작성자·사진 링크를 받아 와야 한다).
        first = photos[0] if isinstance(photos[0], dict) else None
        name = first.get("name") if isinstance(first, dict) else None
        attribution = _attribution_from_photo(first) if isinstance(first, dict) else None
        if attribution and isinstance(name, str) and _PHOTO_NAME.fullmatch(name):
            _remember_photo(candidate["id"], name, attribution)
        return PhotoLookup("matched", candidate["id"])
    return PhotoLookup("no_photos")


def photo_place_id(
    name: str, address: str, key: str, *, coordinates: tuple[float, float] | None = None,
    timeout: float = 2.0,
) -> str | None:
    result = lookup_photo(name, address, key, coordinates=coordinates, timeout=timeout)
    if not result.place_id:
        # 운영 로그에 결과만 기록한다. 가게 이름, 주소, 인증 키는 남기지 않는다.
        _LOG.info("venue_photo_lookup reason=%s http=%s", result.reason, result.status_code or "-")
    return result.place_id


# --------------------------------------------------------------------------- #
# 언제 구글을 부를지 (비용을 아끼는 조건)
# --------------------------------------------------------------------------- #
# 이미 대표 사진이 있는 장소는 부르지 않는다(인스타 썸네일·직접 올린 사진).
# 사진이 없다고 확인한 장소도 한 달은 다시 부르지 않는다. 이 판단은 장소 저장·목록·상세가
# 모두 같은 함수를 쓴다.
_MISS_REASONS = frozenset({"no_match", "no_photos", "ambiguous_match", "invalid_place"})


def has_own_photo(place: dict[str, Any], photo_count: int = 0) -> bool:
    """인스타·유튜브 썸네일이나 직접 올린 사진이 이미 있는지."""
    return bool((place.get("source_photo_url") or "").strip()) or photo_count > 0


def needs_lookup(place: dict[str, Any], photo_count: int = 0) -> bool:
    """구글에 사진을 물어볼 만한 장소인지. 샘플·주소 없음·이미 사진 있음이면 False."""
    if place.get("is_sample") or place.get("venue_photo_place_id"):
        return False
    if not (place.get("address") or "").strip():
        return False
    return not has_own_photo(place, photo_count)


def retry_due(checked_at: str | None, *, now: float | None = None) -> bool:
    """마지막으로 '사진 없음'을 확인한 지 한 달이 지났는지. 확인한 적이 없으면 True."""
    if not checked_at:
        return True
    try:
        checked = datetime.fromisoformat(str(checked_at)).timestamp()
    except (TypeError, ValueError):
        return True
    return (time.time() if now is None else now) - checked >= NO_PHOTO_RETRY_SECONDS


def cache_miss(result: PhotoLookup) -> bool:
    """사진이 없다는 답을 저장해 둘지. 일시 오류(타임아웃·한도 초과)는 바로 다시 시도한다."""
    return result.reason in _MISS_REASONS


# --------------------------------------------------------------------------- #
# 사진 이미지 직접 받기 (웹뷰 대신 네이티브 이미지)
# --------------------------------------------------------------------------- #
# 예전에는 `/venue-photos/{token}` HTML 을 WebView 로 띄워 구글 위젯이 사진을 그렸다.
# 카드마다 WebView 가 붙고, 위젯이 뜰 때까지 12초 동안 빈 자리였다. 이제 서버가 사진
# 주소를 받아 바이트로 프록시하고, 앱은 일반 이미지로 그린다(캐시·전환은 OS 가 한다).
DETAILS_URL = "https://places.googleapis.com/v1/places/{place_id}"
MEDIA_URL = "https://places.googleapis.com/v1/{name}/media"
IMAGE_MAX_WIDTH = 1200
# 사진 바이트는 메모리에만 담는다(DB·디스크 저장 없음). 장소마다·폭마다 한 번씩만 받도록
# 7일 동안 들고 있는다 — 구글 약관이 사진 임시 보관을 30일로 제한하므로 그 안에서 고른 값이고,
# Place Photos 호출(Enterprise SKU, 1,000건당 $7)을 7분의 1로 줄인다.
IMAGE_CACHE_TTL_SECONDS = 7 * 24 * 60 * 60
IMAGE_CACHE_MAX_ITEMS = 48
IMAGE_CACHE_MAX_BYTES = 12 * 1024 * 1024

_image_cache: dict[tuple[str, int], tuple[float, bytes, str]] = {}
_image_cache_bytes = 0
_image_lock = threading.Lock()


# 사진 이름·출처를 못 받은 장소도 10분 기억해, 목록을 스크롤할 때마다 상세를 다시 부르지 않는다.
_IMAGE_MISS_TTL_SECONDS = 10 * 60
_image_misses: dict[tuple[str, int], float] = {}


def _image_cache_get(key: tuple[str, int]) -> tuple[bytes, str] | None:
    global _image_cache_bytes
    with _image_lock:
        entry = _image_cache.get(key)
        if entry is None:
            return None
        stored_at, data, mime = entry
        if time.time() - stored_at > IMAGE_CACHE_TTL_SECONDS:
            _image_cache_bytes -= len(data)
            _image_cache.pop(key, None)
            return None
        return data, mime


def _image_cache_put(key: tuple[str, int], data: bytes, mime: str) -> None:
    global _image_cache_bytes
    with _image_lock:
        previous = _image_cache.get(key)
        if previous is not None:
            _image_cache_bytes -= len(previous[1])
        _image_cache[key] = (time.time(), data, mime)
        _image_cache_bytes += len(data)
        while _image_cache and (
            len(_image_cache) > IMAGE_CACHE_MAX_ITEMS or _image_cache_bytes > IMAGE_CACHE_MAX_BYTES
        ):
            oldest = next(iter(_image_cache))
            _image_cache_bytes -= len(_image_cache.pop(oldest)[1])


def clear_image_cache() -> None:
    global _image_cache_bytes
    with _image_lock:
        _image_cache.clear()
        _image_misses.clear()
        _image_cache_bytes = 0
    # 사진 이름·출처 캐시도 함께 비운다(테스트·키 교체 뒤 예전 답이 남지 않게).
    with _attribution_lock:
        _attribution_cache.clear()


# 사진 출처 표시(구글 약관): 사진마다 작성자 이름과 **사진 페이지**를 함께 보여 줘야 한다.
# 사진 이름·출처는 6시간, 실패는 10분 동안 들고 있는다(상세를 다시 열 때마다 제공처를
# 부르지 않게). 작성자 프로필 주소와 사진 페이지 주소는 뜻이 다르므로 절대 바꿔 쓰지 않는다.
_ATTRIBUTION_TTL_SECONDS = 6 * 60 * 60
_ATTRIBUTION_MISS_TTL_SECONDS = 10 * 60
_PHOTO_NAME = re.compile(r"places/[^/]+/photos/[^/]+")
_attribution_cache: dict[str, tuple[float, dict[str, Any] | None, float]] = {}
_attribution_lock = threading.Lock()


def _https_link(value: Any) -> str | None:
    """구글이 주는 주소를 앱이 열 수 있는 https 로 맞춘다. https 가 아니면 버린다."""
    if not isinstance(value, str):
        return None
    text = value.strip()
    if text.startswith("//"):
        text = f"https:{text}"
    return text[:500] if text.startswith("https://") else None


def _attribution_from_photo(photo: dict[str, Any]) -> dict[str, str] | None:
    """사진 객체에서 출처를 꺼낸다 — 작성자 이름·작성자 프로필·**실제 사진 링크**.

    구글 Places API (New)의 `Photo` 는 `authorAttributions: [{displayName, uri, photoUri}]` 와
    `googleMapsUri` 를 준다. 세 주소는 뜻이 다르다.

    - `authorAttributions[].uri`: 작성자의 구글 지도 **프로필** 주소.
    - `authorAttributions[].photoUri`: 작성자의 **프로필 사진 이미지** 주소(사진 페이지가 아니다).
    - `Photo.googleMapsUri`: 이 사진을 구글 지도에서 보는 주소 — 이 기능의 **실제 사진 링크**.

    그래서 사진 링크는 `googleMapsUri` 하나만 쓴다. 없으면 링크 없이 이름만 돌려주고,
    작성자 프로필 주소를 사진 링크 자리에 대신 넣지 않는다.
    """
    attributions = photo.get("authorAttributions")
    first = attributions[0] if isinstance(attributions, list) and attributions else None
    first = first if isinstance(first, dict) else {}
    display_name = first.get("displayName")
    attribution: dict[str, str] = {}
    if isinstance(display_name, str) and display_name.strip():
        attribution["display_name"] = display_name.strip()[:120]
    author_uri = _https_link(first.get("uri"))
    if author_uri:
        attribution["author_uri"] = author_uri
    photo_uri = _https_link(photo.get("googleMapsUri"))
    if photo_uri:
        attribution["photo_uri"] = photo_uri
    return attribution or None


def _remember_photo(provider_id: str, name: str | None, attribution: dict[str, str] | None) -> None:
    """사진 이름·출처를 6시간 기억한다(검색 응답에서 이미 받았거나 상세를 받았을 때)."""
    with _attribution_lock:
        _attribution_cache[provider_id] = (
            time.time(), {"name": name, "attribution": attribution}, _ATTRIBUTION_TTL_SECONDS,
        )
        while len(_attribution_cache) > 256:
            _attribution_cache.pop(next(iter(_attribution_cache)))


def _remember_photo_miss(provider_id: str) -> None:
    """사진 정보를 못 받았다는 사실을 10분 기억한다(장애 중 매 요청마다 다시 부르지 않게)."""
    with _attribution_lock:
        _attribution_cache[provider_id] = (time.time(), None, _ATTRIBUTION_MISS_TTL_SECONDS)


def _cached_photo(provider_id: str) -> tuple[bool, dict[str, Any] | None]:
    """(캐시에 있었는지, 값). 만료된 값은 지운다."""
    with _attribution_lock:
        entry = _attribution_cache.get(provider_id)
        if entry is None:
            return False, None
        stored_at, value, ttl = entry
        if time.time() - stored_at > ttl:
            _attribution_cache.pop(provider_id, None)
            return False, None
        return True, value


def _first_photo(provider_id: str, key: str) -> dict[str, Any] | None:
    """구글 장소의 첫 사진 객체(이름·출처). 없거나 실패하면 `None`. 6시간 캐시.

    실패는 10분만 기억하고, 상세(DETAILS) 하루 예산과 쿨다운을 따로 지킨다.
    """
    hit, cached = _cached_photo(provider_id)
    if hit:
        return cached
    blocked = places_budget.consume(places_budget.BUCKET_DETAILS)
    if blocked:
        _LOG.info("venue_photo_image reason=%s", blocked)
        return None
    try:
        response = get_with_retry(
            DETAILS_URL.format(place_id=provider_id),
            headers={
                "X-Goog-Api-Key": key,
                # 사진 이름·출처(작성자·사진 페이지)만 받는다.
                "X-Goog-FieldMask": "photos.name,photos.googleMapsUri,photos.authorAttributions",
            },
            timeout=3.0,
        )
        if response.status_code != 200:
            _note_http_status(places_budget.BUCKET_DETAILS, response.status_code)
            _LOG.info("venue_photo_image reason=details_http http=%s", response.status_code)
            _remember_photo_miss(provider_id)
            return None
        places_budget.note_success(places_budget.BUCKET_DETAILS)
        payload = response.json()
    except (httpx.HTTPError, ValueError):
        places_budget.note_transient_error(places_budget.BUCKET_DETAILS)
        _LOG.info("venue_photo_image reason=details_error")
        _remember_photo_miss(provider_id)
        return None
    photos = payload.get("photos") if isinstance(payload, dict) else None
    if not isinstance(photos, list) or not photos:
        _remember_photo_miss(provider_id)
        return None
    photo = photos[0] if isinstance(photos[0], dict) else None
    name = photo.get("name") if isinstance(photo, dict) else None
    if not isinstance(name, str) or not _PHOTO_NAME.fullmatch(name):
        _remember_photo_miss(provider_id)
        return None
    found = {"name": name, "attribution": _attribution_from_photo(photo)}
    _remember_photo(provider_id, name, found["attribution"])
    return found


def first_photo_name(provider_id: str, key: str) -> str | None:
    """구글 장소의 첫 사진 이름(`places/…/photos/…`). 없거나 실패하면 `None`."""
    photo = _first_photo(provider_id, key)
    name = photo.get("name") if photo else None
    return name if isinstance(name, str) and name else None


def photo_attribution(provider_id: str, key: str) -> dict[str, str] | None:
    """첫 사진의 출처(작성자 이름·작성자 프로필·실제 사진 링크). 없으면 `None`."""
    photo = _first_photo(provider_id, key)
    return photo.get("attribution") if photo else None


def _image_miss_recent(key: tuple[str, int]) -> bool:
    with _image_lock:
        stored_at = _image_misses.get(key)
        if stored_at is None:
            return False
        if time.time() - stored_at > _IMAGE_MISS_TTL_SECONDS:
            _image_misses.pop(key, None)
            return False
        return True


def _remember_image_miss(key: tuple[str, int]) -> None:
    with _image_lock:
        _image_misses[key] = time.time()
        while len(_image_misses) > IMAGE_CACHE_MAX_ITEMS * 2:
            _image_misses.pop(next(iter(_image_misses)))


def photo_image(provider_id: str, key: str, max_width: int = 800) -> tuple[bytes, str] | None:
    """장소 사진 바이트와 MIME. 7일 메모리 캐시.

    가게 이름·주소·키는 로그에 남기지 않는다(이미 있는 사진 조회와 같은 규칙).
    사진 다운로드(MEDIA) 예산·쿨다운을 따로 지키고, 실패는 10분 기억해 다시 부르지 않는다.
    """
    width = max(80, min(int(max_width), IMAGE_MAX_WIDTH))
    # 사진 이름을 찾는 호출까지 아끼려고 장소 id 기준으로 먼저 캐시를 본다.
    cache_key = (provider_id, width)
    cached = _image_cache_get(cache_key)
    if cached is not None:
        return cached
    if _image_miss_recent(cache_key):
        return None
    name = first_photo_name(provider_id, key)
    if not name:
        return None
    blocked = places_budget.consume(places_budget.BUCKET_MEDIA)
    if blocked:
        _LOG.info("venue_photo_image reason=%s", blocked)
        return None
    try:
        response = get_with_retry(
            MEDIA_URL.format(name=name),
            params={"maxWidthPx": width, "key": key},
            timeout=6.0,
            # 구글 사진 미디어는 302 로 실제 이미지 주소(googleusercontent)로 넘긴다.
            # 리디렉션을 따라가지 않으면 사진이 늘 404 로 보인다(실서버에서 확인).
            follow_redirects=True,
        )
    except httpx.HTTPError:
        places_budget.note_transient_error(places_budget.BUCKET_MEDIA)
        _LOG.info("venue_photo_image reason=media_error")
        _remember_image_miss(cache_key)
        return None
    if response.status_code != 200:
        _note_http_status(places_budget.BUCKET_MEDIA, response.status_code)
        _LOG.info("venue_photo_image reason=media_http http=%s", response.status_code)
        _remember_image_miss(cache_key)
        return None
    places_budget.note_success(places_budget.BUCKET_MEDIA)
    data = response.content
    mime = (response.headers.get("content-type") or "").split(";")[0].strip().lower()
    if not data or not mime.startswith("image/"):
        _remember_image_miss(cache_key)
        return None
    _image_cache_put(cache_key, data, mime)
    return data, mime
