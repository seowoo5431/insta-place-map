#!/usr/bin/env python3
"""기존 SQLite(`INSTA_PLACE_DB`)의 장소·사용자 데이터를 PostgreSQL(`DATABASE_URL`)로 옮긴다.

issue #3의 "SQLite → Postgres 마이그레이션" 중 **데이터 승계** 단계. 스키마는
`docs/migrations/001_init_postgres.sql`을 먼저 적용한다.

    export DATABASE_URL=postgresql://...
    python scripts/copy_sqlite_to_postgres.py --sqlite app/data/places.db --owner us_me --dry-run
    python scripts/copy_sqlite_to_postgres.py --sqlite app/data/places.db --owner us_me

- `--owner`: 로컬에 쌓인(소유자 없는) 장소를 승계할 사용자 id. 그 사용자가 아직 없으면
  `--owner-provider-sub`·`--owner-email`로 `provider`(`local` 기본) 사용자를 새로 만든다.
- `--dry-run`: 읽은 행 수만 세고 DB는 건드리지 않는다.
- 같은 id가 이미 있으면 건너뛴다(여러 번 돌려도 안전).
- iOS 분석 알림의 발송 대기열은 임시 기기 데이터라 복사하지 않는다.
"""

from __future__ import annotations

import argparse
import json
import sqlite3
import sys
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

PLACE_COLUMNS = [
    "id", "owner_id", "canonical_place_key", "name", "region", "address", "category", "sub_category", "menus",
    "summary", "ai_summary", "tags", "note", "rating", "status", "visited", "visited_at", "visit_verdict", "visit_note", "lat", "lng", "coord_accuracy", "source_url",
    "source_text", "source_photo_url", "station", "is_sample", "created_at", "updated_at",
]
USER_COLUMNS = ["id", "provider", "provider_sub", "email", "display_name", "created_at"]


def read_sqlite(path: Path) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """SQLite 파일에서 사용자·장소를 읽는다(옛 스키마면 없는 컬럼은 비운다)."""
    conn = sqlite3.connect(str(path))
    conn.row_factory = sqlite3.Row
    try:
        tables = {row["name"] for row in conn.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
        users: list[dict[str, Any]] = []
        if "users" in tables:
            users = [{column: row[column] for column in USER_COLUMNS if column in row.keys()} for row in conn.execute("SELECT * FROM users")]
        places: list[dict[str, Any]] = []
        for row in conn.execute("SELECT * FROM places ORDER BY created_at"):
            keys = row.keys()
            item = {column: (row[column] if column in keys else None) for column in PLACE_COLUMNS}
            item["visited"] = bool(item.get("visited")) or item["status"] == "visited"
            item["status"] = "visited" if item["visited"] else "before"
            if item["visited"]:
                item["visited_at"] = item["visited_at"] or item["updated_at"] or item["created_at"]
            else:
                item.update(visited_at=None, visit_verdict=None, visit_note=None)
            for key in ("menus", "tags", "ai_summary"):
                if isinstance(item.get(key), str):
                    try:
                        json.loads(item[key])
                    except json.JSONDecodeError:
                        item[key] = "[]"
            places.append(item)
        return users, places
    finally:
        conn.close()


def copy(sqlite_path: Path, owner_id: str | None, *, dry_run: bool, owner_email: str | None = None) -> dict[str, int]:
    from app import db

    users, places = read_sqlite(sqlite_path)
    if owner_id:
        for place in places:
            if place.get("owner_id") in (None, ""):
                place["owner_id"] = owner_id
    stats = {"users": 0, "places": 0, "skipped": 0}
    if dry_run:
        stats.update(users=len(users), places=len(places))
        return stats

    with db.get_conn() as conn:
        if owner_id and not db.get_user(owner_id):
            conn.execute(
                "INSERT INTO users (id, provider, provider_sub, email, display_name, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                (owner_id, "local", owner_id, owner_email, "기존 로컬 사용자", db.timestamp()),
            )
            stats["users"] += 1
        for user in users:
            if db.get_user(user["id"]):
                stats["skipped"] += 1
                continue
            conn.execute(
                f"INSERT INTO users ({', '.join(USER_COLUMNS)}) VALUES ({', '.join('?' for _ in USER_COLUMNS)})",
                [user.get(column) for column in USER_COLUMNS],
            )
            stats["users"] += 1
        for place in places:
            exists = conn.execute("SELECT 1 FROM places WHERE id = ?", (place["id"],)).fetchone()
            if exists:
                stats["skipped"] += 1
                continue
            conn.execute(
                f"INSERT INTO places ({', '.join(PLACE_COLUMNS)}) VALUES ({', '.join('?' for _ in PLACE_COLUMNS)})",
                [place.get(column) for column in PLACE_COLUMNS],
            )
            stats["places"] += 1
    return stats


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="SQLite 장소 데이터를 PostgreSQL로 복사한다.")
    parser.add_argument("--sqlite", required=True, help="원본 SQLite 파일 경로")
    parser.add_argument("--owner", default=None, help="소유자 없는 장소를 귀속할 사용자 id")
    parser.add_argument("--owner-email", default=None, help="--owner 사용자를 새로 만들 때 쓸 이메일")
    parser.add_argument("--dry-run", action="store_true", help="행 수만 세고 쓰지 않는다")
    args = parser.parse_args(argv)

    source = Path(args.sqlite).expanduser()
    if not source.exists():
        print(f"SQLite 파일이 없습니다: {source}", file=sys.stderr)
        return 2
    if not args.dry_run:
        from app import db

        if not db.database_url():
            print("DATABASE_URL(PostgreSQL)이 설정되어 있지 않습니다.", file=sys.stderr)
            return 2
        db.init_db(seed=False)

    stats = copy(source, args.owner, dry_run=args.dry_run, owner_email=args.owner_email)
    prefix = "dry-run: " if args.dry_run else ""
    print(f"{prefix}users={stats['users']} places={stats['places']} skipped={stats['skipped']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
