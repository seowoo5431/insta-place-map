"""핸드오프 브랜치의 **백엔드** 수정만 main 작업 트리에 옮긴다.

main 은 핸드오프와 줄바꿈(LF)과 일부 기능(폴더 같이 담기)이 달라 파일을 통째로 복사하지 않고,
같은 의도를 main 코드에 다시 적용한다. 각 치환이 정확히 한 번만 맞는지 확인한다.
"""
from __future__ import annotations

import pathlib
import shutil

MAIN = pathlib.Path("/workspace/.tmp/wt-main")
SRC = pathlib.Path("/workspace/projects/insta-place-map")

# 1) 그대로 복사해도 되는 파일(핸드오프에서 바뀐 부분이 우리 수정뿐)
COPY = [
    "app/auth.py",
    "app/services/app_store.py",
]
for name in COPY:
    shutil.copyfile(SRC / name, MAIN / name)
    print("copied", name)


def replace(path: str, old: str, new: str, *, count: int = 1) -> None:
    file = MAIN / path
    text = file.read_text(encoding="utf-8")
    found = text.count(old)
    assert found == count, f"{path}: {found} matches (expected {count}) for {old[:60]!r}"
    file.write_text(text.replace(old, new), encoding="utf-8")


# --------------------------------------------------------------------------- #
# app/db.py
# --------------------------------------------------------------------------- #
SQLITE_ANCHOR = '''CREATE TABLE IF NOT EXISTS ai_daily_usage (
    user_id         TEXT NOT NULL,
    day             TEXT NOT NULL,
    used            INTEGER NOT NULL DEFAULT 0,
    rewarded_count  INTEGER NOT NULL DEFAULT 0,
    last_reward_at  INTEGER,
    updated_at      TEXT NOT NULL,
    PRIMARY KEY (user_id, day)
);
'''
replace(
    "app/db.py",
    SQLITE_ANCHOR,
    SQLITE_ANCHOR
    + '''CREATE TABLE IF NOT EXISTS ad_free_purchases (
    transaction_id TEXT PRIMARY KEY,
    user_id        TEXT NOT NULL,
    provider       TEXT NOT NULL DEFAULT 'apple',
    product_id     TEXT,
    created_at     TEXT NOT NULL
);
''',
)

PG_ANCHOR = '''CREATE TABLE IF NOT EXISTS ai_daily_usage (
    user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    day             TEXT NOT NULL,
    used            INTEGER NOT NULL DEFAULT 0,
    rewarded_count  INTEGER NOT NULL DEFAULT 0,
    last_reward_at  INTEGER,
    updated_at      TEXT NOT NULL,
    PRIMARY KEY (user_id, day)
);
'''
replace(
    "app/db.py",
    PG_ANCHOR,
    PG_ANCHOR
    + '''CREATE TABLE IF NOT EXISTS ad_free_purchases (
    transaction_id TEXT PRIMARY KEY,
    user_id        TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    provider       TEXT NOT NULL DEFAULT 'apple',
    product_id     TEXT,
    created_at     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ad_free_purchases_user ON ad_free_purchases(user_id);
''',
)

replace(
    "app/db.py",
    '''        # AI 분석 사용량도 계정과 함께 지운다(남은 횟수 기록이 남지 않게).
        conn.execute("DELETE FROM ai_daily_usage WHERE user_id = ?", (user_id,))
''',
    '''        # AI 분석 사용량도 계정과 함께 지운다(남은 횟수 기록이 남지 않게).
        conn.execute("DELETE FROM ai_daily_usage WHERE user_id = ?", (user_id,))
        # 광고 제거 결제 거래 기록도 계정과 함께 지운다(남은 거래 id 로 다시 적용되지 않게).
        conn.execute("DELETE FROM ad_free_purchases WHERE user_id = ?", (user_id,))
''',
)

replace(
    "docs/migrations/001_init_postgres.sql",
    '''CREATE TABLE IF NOT EXISTS ai_daily_usage (
    user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    day             TEXT NOT NULL,
    used            INTEGER NOT NULL DEFAULT 0,
    rewarded_count  INTEGER NOT NULL DEFAULT 0,
    last_reward_at  INTEGER,
    updated_at      TEXT NOT NULL,
    PRIMARY KEY (user_id, day)
);
''',
    '''CREATE TABLE IF NOT EXISTS ai_daily_usage (
    user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    day             TEXT NOT NULL,
    used            INTEGER NOT NULL DEFAULT 0,
    rewarded_count  INTEGER NOT NULL DEFAULT 0,
    last_reward_at  INTEGER,
    updated_at      TEXT NOT NULL,
    PRIMARY KEY (user_id, day)
);

CREATE TABLE IF NOT EXISTS ad_free_purchases (
    transaction_id TEXT PRIMARY KEY,
    user_id        TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    provider       TEXT NOT NULL DEFAULT 'apple',
    product_id     TEXT,
    created_at     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ad_free_purchases_user ON ad_free_purchases(user_id);
''',
)

replace(
    "app/db.py",
    "def delete_user(user_id: str) -> dict[str, int]:",
    '''def claim_ad_free_transaction(
    user_id: str, transaction_id: str, *, provider: str = "apple", product_id: str | None = None
) -> dict[str, Any]:
    """스토어 거래 하나가 한 계정에만 적용되게 묶는다(같은 영수증 재사용 방지).

    같은 JWS·transaction_id 를 여러 계정에 붙이면 4,900원 한 번으로 여러 계정이 광고 제거를
    얻는다. 처음 본 거래는 이 계정에 묶고, 다른 계정이 먼저 쓴 거래는 적용하지 않는다.

    반환: `{"newly": bool, "owned_by_other": bool, "owner_id": str | None}`
    """
    if not transaction_id:
        return {"newly": False, "owned_by_other": False, "owner_id": None}
    with get_conn() as conn:
        row = conn.execute(
            "SELECT user_id FROM ad_free_purchases WHERE transaction_id = ?", (transaction_id,)
        ).fetchone()
        if row is not None:
            owner = row["user_id"]
            return {"newly": False, "owned_by_other": owner != user_id, "owner_id": owner}
        try:
            conn.execute(
                "INSERT INTO ad_free_purchases (transaction_id, user_id, provider, product_id, created_at) "
                "VALUES (?, ?, ?, ?, ?)",
                (transaction_id, user_id, provider, product_id, _now()),
            )
        except Exception:  # 같은 순간에 다른 요청이 먼저 넣었다(SQLite·PostgreSQL) → 다시 읽는다.
            conn.rollback()
            row = conn.execute(
                "SELECT user_id FROM ad_free_purchases WHERE transaction_id = ?", (transaction_id,)
            ).fetchone()
            if row is None:
                raise
            owner = row["user_id"]
            return {"newly": False, "owned_by_other": owner != user_id, "owner_id": owner}
    return {"newly": True, "owned_by_other": False, "owner_id": user_id}


def delete_user(user_id: str) -> dict[str, int]:''',
)

PHOTO_VIEW_ANCHOR = '''def photo_view(photo: dict[str, Any]) -> dict[str, Any]:
    """사진 한 장의 응답 형태. 픽셀 데이터는 넣지 않는다."""
    return {
        "id": photo["id"],
        "url": f"/api/photos/{photo['id']}",
        # 목록 카드·핀용 작은 사진. 상세·사진 보기는 원본(url)을 쓴다.
        "thumb_url": f"/api/photos/{photo['id']}?w=200",
'''
replace(
    "app/db.py",
    PHOTO_VIEW_ANCHOR,
    '''def photo_view(photo: dict[str, Any]) -> dict[str, Any]:
    """사진 한 장의 응답 형태. 픽셀 데이터는 넣지 않는다.

    주소에는 이 사진만을 위한 서명(`s=`)을 붙인다. 앱은 이미지를 헤더 없이 받아 오므로,
    사진 id만으로 열리지 않게 하려면 주소 자체가 티켓이어야 한다(프라이버시 감사 2026-12-06).
    """
    from .auth import photo_signature  # auth 가 db 를 쓰므로 함수 안에서 불러 온다.

    signature = photo_signature(photo["id"])
    return {
        "id": photo["id"],
        "url": f"/api/photos/{photo['id']}?s={signature}",
        # 목록 카드·핀용 작은 사진. 상세·사진 보기는 원본(url)을 쓴다.
        "thumb_url": f"/api/photos/{photo['id']}?w=200&s={signature}",
''',
)

# main 의 place_photos 에는 kind 컬럼이 없다(핸드오프 4단계에서 생김). SELECT 는 그대로 둔다.

replace(
    "app/db.py",
    '''def public_photo_view('''
    if False
    else '''def photo_view(photo: dict[str, Any]) -> dict[str, Any]:
''',
    '''def public_photo_view(photo: dict[str, Any]) -> dict[str, Any]:
    """남에게 보여 주는 사진(공유 지도·공유 폴더·파티). 사진 설명(caption)은 주인만 본다."""
    view = photo_view(photo)
    view.pop("caption", None)
    return view


def place_in_public_share(place_id: str) -> bool:
    """이 장소가 지금 **공개 링크**로 나가 있는지(장소 1곳 공유·공유 지도·공유 폴더).

    같은 장소를 담은 사람이 여럿이어도, 공유를 켠 사람이 없으면 False 다.
    """
    if not place_id:
        return False
    with get_conn() as conn:
        if conn.execute("SELECT 1 FROM place_shares WHERE place_id = ? LIMIT 1", (place_id,)).fetchone():
            return True
        # 공유 지도는 place_ids_json 에 장소 id 를 그대로 담는다(따옴표로 감싸 정확히 찾는다).
        if conn.execute(
            "SELECT 1 FROM shared_collections WHERE place_ids_json LIKE ? LIMIT 1", (f'%"{place_id}"%',)
        ).fetchone():
            return True
        if conn.execute(
            "SELECT 1 FROM collections c JOIN collection_places cp ON cp.collection_id = c.id "
            "WHERE cp.place_id = ? AND c.share_code IS NOT NULL LIMIT 1",
            (place_id,),
        ).fetchone():
            return True
    return False


def can_view_place_photo(photo: dict[str, Any], viewer_id: str | None) -> bool:
    """사진 한 장을 이 사람이 볼 수 있는지(App Store 심사 전 프라이버시 보강).

    - 올린 사람·그 장소의 주인은 언제나 볼 수 있다.
    - 방문 사진(kind="visit")처럼 개인 기록 사진은 주인만 본다.
    - 그 밖에는 **지금 공개 링크로 나가 있는 장소**의 사진만, 또는 그 장소가 후보로 올라간
      파티의 멤버만 볼 수 있다. 사진 id 를 아는 것만으로는 열리지 않는다.
    """
    place_id = photo.get("place_id")
    if not place_id:
        return False
    # 로그인 전(로컬 체험) 범위는 owner_id IS NULL 이다(_owner_where). 같은 범위면 주인이다.
    same = (photo.get("owner_id") or None) == (viewer_id or None)
    if same:
        return True
    if (photo.get("kind") or "place") != "place":
        return False
    with get_conn() as conn:
        row = conn.execute("SELECT owner_id, is_sample FROM places WHERE id = ?", (place_id,)).fetchone()
        if row is not None:
            if (row["owner_id"] or None) == (viewer_id or None):
                return True
            if row["is_sample"]:
                return True
        if viewer_id and conn.execute(
            "SELECT 1 FROM party_places pp JOIN party_members pm ON pm.party_id = pp.party_id "
            "WHERE pp.place_id = ? AND pm.user_id = ? LIMIT 1",
            (place_id, viewer_id),
        ).fetchone():
            return True
    return place_in_public_share(place_id)


def photo_view(photo: dict[str, Any]) -> dict[str, Any]:
''',
)

# --------------------------------------------------------------------------- #
# app/main.py
# --------------------------------------------------------------------------- #
replace(
    "app/main.py",
    '''def place_view(place: dict[str, Any], photos: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    """응답에 UI가 바로 쓰는 파생 필드를 붙인다. `owner_id`는 절대 내보내지 않는다.''',
    '''# 공개(발견·테마·취향 추천)에 나가도 되는 장소 필드만 모은 화이트리스트.
# 다른 사람의 메모·별점·방문 이력·붙여넣은 원문·사진은 여기에 없다(프라이버시 감사 2026-12-06).
PUBLIC_PLACE_FIELDS = (
    "id", "name", "region", "address", "category", "sub_category", "summary", "tags",
    "lat", "lng", "coord_accuracy", "station", "source_platform", "canonical_place_key",
    "is_sample", "created_at", "updated_at",
)


def public_place_view(place: dict[str, Any]) -> dict[str, Any]:
    """발견·추천 카드용 **공개** 장소. 남의 개인 기록은 하나도 담지 않는다.

    `place_view`는 소유자 화면(내 지도·상세)에서 메모·별점·방문 기록·사진을 그대로 내보내므로
    공개 피드에는 쓰지 않는다. 여기서는 이름·주소·카테고리·요약·태그·좌표 같은
    "가게 정보"만 담고, 사진은 빈 목록으로 둔다(사진 id가 새면 픽셀까지 열렸다).
    """
    view: dict[str, Any] = {key: place.get(key) for key in PUBLIC_PLACE_FIELDS}
    view["menus"] = extractor.stored_post_menus(place)
    if not view["menus"]:
        public_menu = venue_menus.public_menu(place)
        if public_menu:
            view["menus"], view["menu_source"] = public_menu
    view["has_coords"] = place.get("lat") is not None and place.get("lng") is not None
    view["coord_label"] = geocode.format_coord(place.get("lat"), place.get("lng"))
    view["route_links"] = map_links.route_links(place.get("name"), place.get("lat"), place.get("lng"))
    # 발견 카드는 사진을 쓰지 않는다(남의 사진·사진 설명 비공개). 빈 목록으로 키만 맞춘다.
    view["photos"] = []
    view["photo_count"] = 0
    return view


def place_view(place: dict[str, Any], photos: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    """응답에 UI가 바로 쓰는 파생 필드를 붙인다. `owner_id`는 절대 내보내지 않는다.''',
)

replace(
    "app/main.py",
    '''def _discovery_item(
    place: dict[str, Any],
    *,
    reason: str,
    source: str,
    saved_keys: dict[str, str],
) -> dict[str, Any]:
    """발견 카드 한 건. `key`가 있으면 앱이 랭킹 1탭 담기(`/api/rankings/{key}/save`)를 쓴다."""
    key = place.get("canonical_place_key") or place.get("key")
    view = place_view(place)''',
    '''def _discovery_item(
    place: dict[str, Any],
    *,
    reason: str,
    source: str,
    saved_keys: dict[str, str],
    own: bool = False,
) -> dict[str, Any]:
    """발견 카드 한 건. `key`가 있으면 앱이 랭킹 1탭 담기(`/api/rankings/{key}/save`)를 쓴다.

    `own=True`는 내 지도 장소(내 기록 그대로), 기본은 **공개 화이트리스트**다.
    """
    key = place.get("canonical_place_key") or place.get("key")
    # 남의 장소 행을 그대로 넘기지 않는다 — 공개 화이트리스트로만 그린다(프라이버시 감사 2026-12-06).
    view = place_view(place) if own else public_place_view(place)''',
)

replace(
    "app/main.py",
    '''        {**_discovery_item(place, reason=f"{theme['title']} · 내 지도", source="saved", saved_keys=saved_keys),
         "already_saved": True, "my_place_id": place["id"]}''',
    '''        {**_discovery_item(place, reason=f"{theme['title']} · 내 지도", source="saved", saved_keys=saved_keys, own=True),
         "already_saved": True, "my_place_id": place["id"]}''',
)

replace(
    "app/main.py",
    '''        extra = discovery.recommend_by_taste(public, profile, limit=limit - len(items))
        items.extend({**entry, "place": place_view(entry["place"])} for entry in extra)''',
    '''        extra = discovery.recommend_by_taste(public, profile, limit=limit - len(items))
        # 공개 풀에서 고른 곳은 다른 사람의 기록이므로 공개 뷰로만 내보낸다.
        items.extend({**entry, "place": public_place_view(entry["place"])} for entry in extra)''',
)

replace(
    "app/main.py",
    '''    place_ids = [place["id"] for place in places]
    photos = db.photos_for_places(place_ids)''',
    '''    place_ids = [place["id"] for place in places]
    # 공유 지도에도 사진 설명(caption)은 내보내지 않는다(프라이버시 감사 2026-12-06).
    photos = {
        place_id: [db.public_photo_view(photo) for photo in items]
        for place_id, items in db.photos_for_places(place_ids).items()
    }''',
)

replace(
    "app/main.py",
    '''    """공유 페이지에 나가는 장소 정보. 메모·별점은 공유자가 허용했을 때만 담는다.

    사진과 핀별 좋아요·코멘트(핀맵 보완)는 링크를 받은 사람이 같이 보는 내용이라 항상 담는다.
    """''',
    '''    """공유 페이지에 나가는 장소 정보. 메모·별점은 공유자가 허용했을 때만 담는다.

    사진과 핀별 좋아요·코멘트(핀맵 보완)는 링크를 받은 사람이 같이 보는 내용이라 항상 담는다.
    다만 사진 설명(caption)은 주인만 보는 개인 메모라 공유 응답에서는 빼고 담는다.
    """''',
)

# 파티 요약: 비멤버 미리보기
replace(
    "app/main.py",
    '''def _party_summary(
    party: dict[str, Any],
    base_url: str | None = None,
    photos: list[dict[str, Any]] | None = None,
    photo_count: int | None = None,
    top_place: dict[str, Any] | None = None,
) -> dict[str, Any]:
    base = (base_url or "").rstrip("/")
    photo_list = photos or []
    summary = {
        "id": party["id"],
        "invite_code": party["invite_code"],
        "title": party["title"],
        "theme": party.get("theme"),
        "memo": party.get("memo"),
        "meet_date": party.get("meet_date"),
        "end_date": party.get("end_date"),
        "created_at": party["created_at"],
        "member_count": party["member_count"],
        "place_count": party["place_count"],
        "is_member": bool(party.get("is_member")),
        "deep_link": f"pinmap://party/{party['invite_code']}",
        # 추억 목록: 후보 장소의 사진을 그대로 모은다(새 업로드 없음).
        "cover_photo": photo_list[0] if photo_list else None,
        "photo_count": int(photo_count if photo_count is not None else len(photo_list)),
        "top_place": top_place,
        "share_text": _party_share_text(party, party["member_count"], base_url),
    }
    if base:
        summary["share_url"] = f"{base}/party/{party['invite_code']}"
    return summary''',
    '''def _party_summary(
    party: dict[str, Any],
    base_url: str | None = None,
    photos: list[dict[str, Any]] | None = None,
    photo_count: int | None = None,
    top_place: dict[str, Any] | None = None,
    public: bool = False,
) -> dict[str, Any]:
    """파티 한 줄. `public=True`는 아직 참여하지 않은 사람(가입 전 미리보기)에게 보내는 모습이다.

    미리보기에서는 제목·명수·후보 이름 같은 초대에 필요한 값만 남기고, 모임 메모·날짜·
    사진·공유 문구는 내보내지 않는다.
    """
    base = (base_url or "").rstrip("/")
    photo_list = photos or []
    summary = {
        "id": party["id"],
        "invite_code": party["invite_code"],
        "title": party["title"],
        "theme": party.get("theme"),
        "memo": None if public else party.get("memo"),
        "meet_date": None if public else party.get("meet_date"),
        "end_date": None if public else party.get("end_date"),
        "created_at": party["created_at"],
        "member_count": party["member_count"],
        "place_count": party["place_count"],
        "is_member": bool(party.get("is_member")),
        "deep_link": f"pinmap://party/{party['invite_code']}",
        # 추억 목록: 후보 장소의 사진을 그대로 모은다(새 업로드 없음).
        "cover_photo": None if public else (photo_list[0] if photo_list else None),
        "photo_count": 0 if public else int(photo_count if photo_count is not None else len(photo_list)),
        "top_place": top_place,
        "share_text": None if public else _party_share_text(party, party["member_count"], base_url),
    }
    if base:
        summary["share_url"] = f"{base}/party/{party['invite_code']}"
    return summary


def _public_party_item(item: dict[str, Any]) -> dict[str, Any]:
    """비멤버에게 보이는 후보 한 곳: 가게 이름·지역·업종·좌표·득표만(메모·올린 사람 제외)."""
    return {
        "id": item["id"],
        "name": item["name"],
        "region": item.get("region"),
        "category": item.get("category") or "기타",
        "lat": item.get("lat"),
        "lng": item.get("lng"),
        "has_coords": item.get("lat") is not None and item.get("lng") is not None,
        "vote_count": int(item.get("vote_count") or 0),
        "rank": int(item.get("rank") or 0),
        "created_at": item.get("created_at"),
    }''',
)

replace(
    "app/main.py",
    '''    """파티 상세: 멤버·후보·득표·취향 매칭. 계정 id·다른 사람 장소 id 는 내보내지 않는다."""
    is_member = bool(ctx.owner_id) and db.party_member(party["id"], ctx.owner_id) is not None
    voter = db.liker_key(ctx.owner_id, viewer_key)
    items = db.party_items(party["id"], voter, owner_id=ctx.owner_id)
    raw_members = db.party_members(party["id"], owner_id=party.get("owner_id"))''',
    '''    """파티 상세: 멤버·후보·득표·취향 매칭. 계정 id·다른 사람 장소 id 는 내보내지 않는다.

    **참여하지 않은 사람(비로그인·로그인 비멤버)** 에게는 초대에 필요한 것만 준다:
    제목·테마·명수·후보 이름·득표. 모임 메모·날짜·참가자·사진·후보 메모·취향 매칭은
    멤버가 된 뒤에만 보인다(프라이버시 감사 2026-12-06).
    """
    is_member = bool(ctx.owner_id) and db.party_member(party["id"], ctx.owner_id) is not None
    voter = db.liker_key(ctx.owner_id, viewer_key)
    items = db.party_items(party["id"], voter, owner_id=ctx.owner_id)

    if not is_member:
        summary = _party_summary(
            {**party, "is_member": False},
            base_url,
            top_place=db.party_top_places([party["id"]]).get(party["id"]),
            public=True,
        )
        return {
            **summary,
            # 실시간 갱신: 날짜·제목이 바뀌는 값이므로 멤버 화면에서만 그 값을 쓴다.
            "revision": db.party_revision(party["id"]),
            "photos": [],
            "viewer": {
                "authenticated": bool(ctx.owner_id),
                "is_member": False,
                "can_vote": False,
            },
            "members": [],
            "items": [_public_party_item(item) for item in items],
            "match": None,
            "preview": True,
        }

    raw_members = db.party_members(party["id"], owner_id=party.get("owner_id"))''',
)

replace(
    "app/main.py",
    '''        "members": members,
        "items": items,
        "match": match,
    }''',
    '''        "members": members,
        "items": items,
        "match": match,
        "preview": False,
    }''',
)

# 파티 상세(멤버): 캘린더 티켓 주소
replace(
    "app/main.py",
    '''    photos = db.party_photos([party["id"]]).get(party["id"], [])
    summary = _party_summary(
        {**party, "is_member": is_member},
        base_url,
        photos=photos,
        photo_count=db.party_photo_count(party["id"]),
        top_place=db.party_top_places([party["id"]]).get(party["id"]),
    )''',
    '''    photos = db.party_photos([party["id"]]).get(party["id"], [])
    summary = _party_summary(
        {**party, "is_member": is_member},
        base_url,
        photos=photos,
        photo_count=db.party_photo_count(party["id"]),
        top_place=db.party_top_places([party["id"]]).get(party["id"]),
    )
    # 브라우저로 .ics를 열 수 있게 멤버에게만 1시간짜리 티켓 주소를 준다.
    summary["calendar_url"] = (
        f"{(base_url or '').rstrip('/')}/api/parties/{party['invite_code']}/calendar.ics"
        f"?t={auth.create_calendar_ticket(party['id'], ctx.owner_id)}"
        if ctx.owner_id
        else None
    )''',
)

# .ics: 멤버 전용
replace(
    "app/main.py",
    '''def party_calendar_file(code: str, request: Request) -> Response:
    """파티 약속을 .ics로 내려준다. 앱은 이 주소를 브라우저로 열어 캘린더 추가를 띄운다."""
    party = _party_code_or_404(code)''',
    '''def party_calendar_file(
    code: str,
    request: Request,
    ctx: Annotated[auth.AuthContext, Depends(optional_auth_context)],
    t: str | None = Query(default=None, max_length=512, description="멤버에게 발급된 캘린더 티켓"),
) -> Response:
    """파티 약속을 .ics로 내려준다. 앱은 이 주소를 브라우저로 열어 캘린더 추가를 띄운다.

    **참여한 사람만** 받을 수 있다(제목·날짜가 담기고, 최대 1시간 유효).
    브라우저는 Authorization 헤더를 못 붙이므로 파티 상세 응답이 `calendar_url`에
    티켓(`?t=`)을 붙여 준다. 로그인 토큰으로 직접 받을 수도 있다.
    """
    party = _party_code_or_404(code)
    member_id = ctx.owner_id
    if not member_id and t:
        ticket = auth.read_calendar_ticket(t)
        if ticket and ticket["party_id"] == party["id"]:
            member_id = ticket["user_id"]
    if not member_id or db.party_member(party["id"], member_id) is None:
        raise api_error(403, "not_member", "파티에 참여한 뒤에 캘린더에 추가할 수 있어요.")''',
)

# 사진 접근 검사
replace(
    "app/main.py",
    '''def get_place_photo(photo_id: str, w: str | None = Query(default=None, max_length=8)) -> Response:
    """사진. 사진 id(24자 hex)를 아는 사람만 열 수 있다(공유 지도와 같은 방식).

    `?w=200` 처럼 폭을 주면 카드용 썸네일을 돌려준다(원본은 상세 화면에서 폭 없이).
    잘못된 폭은 422 대신 원본으로 답한다 — 사진 주소가 오래 캐시돼 있어도 사진은 보여야 한다.
    """
    photo = db.get_place_photo(photo_id)
    if photo is None:
        raise api_error(404, "not_found", "사진을 찾을 수 없습니다.")''',
    '''def get_place_photo(
    photo_id: str,
    ctx: Annotated[auth.AuthContext, Depends(optional_auth_context)],
    w: str | None = Query(default=None, max_length=8),
    s: str | None = Query(default=None, max_length=64, description="우리 API가 사진 주소에 붙여 준 서명"),
) -> Response:
    """사진. **볼 수 있는 사람만** 연다(프라이버시 감사 2026-12-06).

    - 올린 사람·장소 주인
    - 지금 공개 링크(장소 1곳 공유·공유 지도·공유 폴더)로 나간 장소의 사진
    - 그 장소가 후보로 올라간 파티의 멤버

    사진 id(24자 hex)만 아는 것으로는 열리지 않는다. `?w=200` 처럼 폭을 주면 카드용
    썸네일을 돌려준다(원본은 상세 화면에서 폭 없이). 잘못된 폭은 422 대신 원본으로 답한다.
    """
    photo = db.get_place_photo(photo_id)
    if photo is None:
        raise api_error(404, "not_found", "사진을 찾을 수 없습니다.")
    # 서명이 붙은 주소(우리 응답이 발급)나, 이 사진을 볼 수 있는 사람만 연다.
    if not auth.photo_signature_valid(photo_id, s) and not db.can_view_place_photo(
        photo, ctx.owner_id if ctx else None
    ):
        # 있는지 없는지도 알려 주지 않는다(남의 사진 탐색 방지).
        raise api_error(404, "not_found", "사진을 찾을 수 없습니다.")''',
)

# 영업시간 배치: 요청 1회
replace(
    "app/main.py",
    '''    - 장소마다 따로 부르면 Google 한도(분당 30회)에 걸리므로 앱이 목록 단위로 묶어 부른다.
    - 6시간 캐시에 있는 장소는 제공처를 부르지 않는다(한도에도 세지 않는다).
    - 키가 없으면 `available: false` — 앱은 필터를 끄고 이유를 한 줄로 알린다.
    """
    response.headers["Cache-Control"] = "private, no-store"
    key = venue_hours.lookup_key()
    if not key:
        return {"available": False, "items": {}}
    items: dict[str, Any] = {}
    for place_id in dict.fromkeys(payload.place_ids):
        place = db.get_place(place_id, owner_id=ctx.owner_id)
        if place is None:
            continue
        if not venue_hours.is_cached(place):
            _rate_limit("venue_hours_batch", owner_id=ctx.owner_id)
        items[place_id] = venue_hours.lookup_hours(place, key)
    return {"available": True, "items": items}''',
    '''    - 장소마다 따로 부르면 Google 한도(분당 30회)에 걸리므로 앱이 목록 단위로 묶어 부른다.
    - 6시간 캐시에 있는 장소는 제공처를 부르지 않는다(한도에도 세지 않는다).
    - 한도는 **요청 한 번에 한 번만** 센다. 예전에는 미캐시 장소마다 세서 21곳부터 429가 났다.
    - 키가 없으면 `available: false` — 앱은 필터를 끄고 이유를 한 줄로 알린다.
    """
    response.headers["Cache-Control"] = "private, no-store"
    key = venue_hours.lookup_key()
    if not key:
        return {"available": False, "items": {}}
    items: dict[str, Any] = {}
    places: list[dict[str, Any]] = []
    uncached = False
    for place_id in dict.fromkeys(payload.place_ids):
        place = db.get_place(place_id, owner_id=ctx.owner_id)
        if place is None:
            continue
        places.append(place)
        uncached = uncached or not venue_hours.is_cached(place)
    # 제공처를 실제로 부르는 요청만 1회로 센다(장소 수와 무관).
    if uncached:
        _rate_limit("venue_hours_batch", owner_id=ctx.owner_id)
    for place in places:
        items[place["id"]] = venue_hours.lookup_hours(place, key)
    return {"available": True, "items": items}''',
)

# 영수증 재사용 차단
replace(
    "app/main.py",
    '''    user = require_user(ctx)
    verified = billing.verify_receipt(payload.provider, payload.receipt, payload.product_id)
    updated = db.set_ad_free(user["id"], True)''',
    '''    user = require_user(ctx)
    verified = billing.verify_receipt(payload.provider, payload.receipt, payload.product_id)
    # 같은 영수증을 다른 계정에 다시 붙이지 못하게 거래 id를 한 계정에 묶는다(같은 계정 재시도는 통과).
    transaction_id = verified.get("transaction_id")
    if transaction_id and payload.provider in {"apple", "google"}:
        claim = db.claim_ad_free_transaction(
            user["id"], str(transaction_id), provider=payload.provider, product_id=verified.get("product_id")
        )
        if claim["owned_by_other"]:
            raise api_error(
                409,
                "receipt_already_used",
                "이미 다른 계정에 적용된 결제예요. 결제한 계정으로 로그인해 주세요.",
            )
    updated = db.set_ad_free(user["id"], True)''',
)

print("main port OK")
