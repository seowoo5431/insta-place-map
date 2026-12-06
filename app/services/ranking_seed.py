"""핫플 시드 — 출시 초기에도 '핫플' 화면이 비어 보이지 않게 한다.

- 실제 사용자 저장이 `PINMAP_RANKING_MIN_USERS`(기본 3명)보다 적어 순위가 비면,
  서버가 **에디터 추천 후보**를 대신 내려준다. 화면은 "아직 순위가 쌓이는 중"이라고만 알린다.
- 시드의 이름·주소·좌표는 손으로 적지 않는다. 배포 이미지에 들어 있는 공공데이터
  (`public_venues.sqlite`)에서 **이름과 지역이 확인되는 지점만** 골라 쓴다. 확인되지 않으면
  그 시드는 조용히 빠진다(지어낸 좌표로 엉뚱한 핀을 찍지 않는다).
- 담기를 누르면 그때부터 내 장소가 된다(`db.save_seed_place`).
"""

from __future__ import annotations

import os
import threading
import time
from typing import Any

from . import public_venues

# 필터 조합마다 카탈로그를 다시 읽지 않게 짧게 담아 둔다(카탈로그는 읽기 전용).
_CACHE_TTL_SECONDS = 6 * 60 * 60
_cache: dict[tuple[str, str | None], tuple[float, dict[str, Any] | None]] = {}
_lock = threading.Lock()

# (이름, 지역 힌트, 카테고리, 한 줄 소개, 태그)
# 지역 힌트는 주소에 이 글자가 들어 있는 지점만 고르게 한다(같은 이름의 다른 지점 방지).
SEEDS: tuple[tuple[str, str, str, str, tuple[str, ...]], ...] = (
    ("성심당", "대전", "카페", "대전에 가면 들르는 빵집. 여행 코스에 넣기 좋아요.", ("디저트", "여행")),
    ("어니언", "성동구", "카페", "성수동 골목의 큰 창가 카페. 사진 찍기 좋아요.", ("성수", "데이트")),
    ("런던베이글뮤지엄", "강남구", "카페", "아침 일찍 줄 서는 베이글 집.", ("브런치", "줄서는곳")),
    ("노티드", "강남구", "카페", "도넛과 커피가 유명한 디저트 카페.", ("디저트", "선물")),
    ("광장시장", "종로구", "맛집", "빈대떡·육회를 한자리에서 먹는 시장.", ("전통시장", "야식")),
    ("을지로노가리골목", "중구", "술집", "노가리와 맥주로 유명한 골목.", ("을지로", "친구")),
    ("남산서울타워", "용산구", "기타", "서울이 한눈에 보이는 전망 명소.", ("전망", "데이트")),
    ("경복궁", "종로구", "기타", "한복 입고 걷기 좋은 고궁.", ("산책", "여행")),
    ("해운대해수욕장", "부산", "기타", "부산 여행의 기본 코스.", ("바다", "여행")),
    ("감천문화마을", "부산", "기타", "골목길 사진이 잘 나오는 마을.", ("사진", "여행")),
)


def enabled() -> bool:
    """`PINMAP_RANKING_SEED=0` 이면 시드를 끈다(운영에서 직접 순위만 보여 주고 싶을 때)."""
    return os.environ.get("PINMAP_RANKING_SEED", "1").strip().lower() not in {"0", "false", "off", "no"}


def seed_key(name: str) -> str:
    return f"seed:{public_venues.name_key(name)}"


def _resolve(name: str, region_hint: str) -> dict[str, Any] | None:
    cache_key = (name, region_hint)
    with _lock:
        cached = _cache.get(cache_key)
        if cached and time.monotonic() - cached[0] < _CACHE_TTL_SECONDS:
            return cached[1]
    venue = public_venues.lookup(name, region_hint)
    with _lock:
        if len(_cache) > 256:
            _cache.clear()
        _cache[cache_key] = (time.monotonic(), venue)
    return venue


def build(
    limit: int, region: str | None = None, category: str | None = None
) -> list[dict[str, Any]]:
    """순위가 빈 자리에 채울 후보. 카탈로그에서 확인된 것만, 요청한 필터에 맞게."""
    items: list[dict[str, Any]] = []
    for name, hint, seed_category, summary, tags in SEEDS:
        if category and seed_category != category:
            continue
        venue = _resolve(name, hint)
        if not venue:
            continue
        address = venue.get("address") or ""
        if region and region not in address:
            continue
        items.append(
            {
                "rank": len(items) + 1,
                "key": seed_key(name),
                "save_count": 0,
                "user_count": 0,
                "trend": None,
                "last_saved_at": None,
                "place_id": None,
                "name": venue["name"],
                "region": hint,
                "address": address,
                "category": seed_category,
                "menus": [],
                "summary": summary,
                "tags": list(tags),
                "lat": venue.get("lat"),
                "lng": venue.get("lng"),
                "coord_accuracy": "exact" if venue.get("lat") is not None else None,
                "station": None,
                "source_url": None,
                "source_platform": None,
                "seed": True,
            }
        )
        if len(items) >= limit:
            break
    return items


def by_key(key: str) -> dict[str, Any] | None:
    """`seed:…` 키로 시드 한 건을 찾는다(담기용). 없으면 `None`."""
    if not key.startswith("seed:"):
        return None
    for name, hint, _category, summary, tags in SEEDS:
        if seed_key(name) != key:
            continue
        venue = _resolve(name, hint)
        if not venue:
            return None
        return {
            "name": venue["name"],
            "region": hint,
            "address": venue.get("address"),
            "category": _category,
            "menus": [],
            "summary": summary,
            "tags": list(tags),
            "lat": venue.get("lat"),
            "lng": venue.get("lng"),
            "coord_accuracy": "exact" if venue.get("lat") is not None else None,
            "source_url": None,
            "source_platform": None,
            "station": None,
        }
    return None


def clear_cache() -> None:
    with _lock:
        _cache.clear()
