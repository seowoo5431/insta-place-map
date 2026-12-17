"""사진이 없는 저장 장소를 한 번에 다시 찾아 채운다(2026-12-17).

실기기 제보로 두 가지를 고쳤다.

1. 네이버 상호 표기 차이를 더 받아 준다(`BBQ 패밀리타운점` ↔ `BBQ치킨 패밀리타운점`,
   `삼국정 본점` ↔ `삼국정 연남본점`). 그 전에 "못 찾음"으로 담긴 장소는 10분 뒤 저절로
   다시 찾지만, 그 사이 앱을 열면 여전히 사진이 빈다.
2. 네이버에서 끝내 못 찾는 가게는 담을 때 받아 둔 **원본 게시물 썸네일**로 물러선다.

이 스크립트는 ① 사진이 비어 있는 장소를 모아 ② 그 장소의 실패 표시를 지우고 ③ 지금 코드로
다시 찾아 캐시에 담는다. 그래서 배포 직후 한 번 돌리면 앱에서 사진이 바로 뜬다.

쓰는 법 (Render 셸 또는 DATABASE_URL 이 있는 곳):

    python scripts/backfill_venue_photos.py              # 무엇이 채워질지 미리 보기(기본)
    python scripts/backfill_venue_photos.py --apply      # 실제로 찾아 캐시에 담기
    python scripts/backfill_venue_photos.py --apply --limit 200

- 네이버 요청은 한 곳당 최대 1회(검색 + 상세), 사이 1.5초 — 서버 한도(분당 30회)를 넘기지 않는다.
- 원본 썸네일만 있는 장소는 캐시에 담지 않는다(만료되는 주소를 굳히지 않는다). `source=photo`
  표시만 남긴다.
- 지금 로그인한 사용자와 무관하게 모든 장소를 훑는다(운영자용).
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from typing import Any

sys.path.insert(0, ".")

from app import db  # noqa: E402
from app.services import naver_place  # noqa: E402


def _places_without_photo(limit: int) -> list[dict[str, Any]]:
    """사진이 한 장도 없는 저장 장소(최근 저장부터)."""
    with get_conn() as conn:
        rows = conn.execute(
            """
            SELECT p.id, p.name, p.region, p.address, p.lat, p.lng, p.coord_accuracy,
                   p.source_url, p.source_photo_url, p.is_sample
            FROM places p
            WHERE p.is_sample = 0
              AND NOT EXISTS (SELECT 1 FROM place_photos ph WHERE ph.place_id = p.id)
            ORDER BY p.created_at DESC
            LIMIT ?
            """,
            (limit,),
        ).fetchall()
    return [dict(row) for row in rows]


def get_conn():  # pragma: no cover - 운영 DB 연결은 db 모듈이 만든다
    return db.get_conn()


def _clear_failure(place: dict[str, Any]) -> None:
    """이 장소의 '못 찾음' 표시를 지워 곧바로 다시 찾게 한다."""
    keys = [db.venue_cache_key(place, section) for section in db.VENUE_CACHE_SECTIONS]
    with get_conn() as conn:
        conn.execute(
            f"DELETE FROM venue_cache WHERE key IN ({','.join('?' for _ in keys)}) AND failed_at IS NOT NULL",
            keys,
        )
        conn.commit()


def _store(place: dict[str, Any], venue: dict[str, Any]) -> None:
    """찾은 네이버 자료를 상세 화면과 같은 모양으로 캐시에 담는다."""
    place_id = str(venue.get("place_id") or "")
    entries: list[tuple[str, str, str | None, str]] = []
    for section in db.VENUE_CACHE_SECTIONS:
        payload = venue.get(section)
        if not payload:
            continue
        text = json.dumps(payload, ensure_ascii=False)
        key = db.venue_cache_key(place, section)
        entries.append((key, "naver", place_id, text))
        if section == "photos" and place_id:
            entries.append((f"naver:{place_id}:photos", "naver", place_id, text))
    if entries:
        db.venue_cache_put_many(entries)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="사진 없는 저장 장소를 다시 찾아 채운다")
    parser.add_argument("--apply", action="store_true", help="실제로 찾아 캐시에 담는다(기본은 미리 보기)")
    parser.add_argument("--limit", type=int, default=400, help="훑을 장소 수(기본 400)")
    parser.add_argument("--gap", type=float, default=1.5, help="네이버 요청 사이 간격(초)")
    args = parser.parse_args(argv)

    naver_place.reset_block()
    places = _places_without_photo(max(1, args.limit))
    print(f"사진 없는 장소 {len(places)}곳")

    found = source_only = missing = failed = 0
    for index, place in enumerate(places, start=1):
        label = f"{place['name']} ({place['address'] or place['region'] or '주소 없음'})"
        if not naver_place.can_lookup(place):
            missing += 1
            print(f"  [{index}/{len(places)}] {label} → 건너뜀(이름·좌표 없음)")
            continue
        if args.apply:
            _clear_failure(place)
        venue = naver_place.resolve(place)
        if venue and (venue.get("photos") or {}).get("items"):
            found += 1
            if args.apply:
                _store(place, venue)
            print(f"  [{index}/{len(places)}] {label} → 네이버 사진 {(venue.get('photos') or {}).get('total') or '?'}장")
        elif (place.get("source_photo_url") or "").startswith("https://"):
            source_only += 1
            print(f"  [{index}/{len(places)}] {label} → 원본 게시물 썸네일로 표시")
        else:
            failed += 1
            reason = naver_place.last_reason() if venue is None else "no_photos"
            print(f"  [{index}/{len(places)}] {label} → 못 찾음({reason})")
        if index < len(places):
            time.sleep(max(0.0, args.gap))

    print(
        f"결과: 네이버 사진 {found}곳 · 원본 썸네일 {source_only}곳 · 못 찾음 {failed}곳 · 건너뜀 {missing}곳"
    )
    if not args.apply:
        print("미리 보기입니다. 실제로 담으려면 --apply 를 붙여 다시 실행하세요.")
    return 0


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
