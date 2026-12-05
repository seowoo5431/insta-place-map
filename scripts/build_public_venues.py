"""분기별 공개 상가·병원 파일을 지도 조회용 SQLite로 만든다."""

from __future__ import annotations

import argparse
import csv
import io
import sqlite3
import tempfile
from collections.abc import Iterator
from contextlib import closing
from pathlib import Path
from zipfile import ZipFile

from app.services.public_venues import name_key

Row = tuple[str, str, str, str, str, str, float, float]


def read_rows(archive: Path, source: str) -> Iterator[Row]:
    shops = source == "shops"
    with ZipFile(archive) as bundle:
        for file in bundle.namelist():
            if not file.endswith(".csv"):
                continue
            if not shops and not file.startswith(("1.", "2.")):
                continue
            with bundle.open(file) as raw, io.TextIOWrapper(raw, encoding="utf-8-sig" if shops else "cp949") as stream:
                for row in csv.DictReader(stream):
                    name = (row.get("상호명" if shops else "요양기관명") or "").strip()
                    branch = (row.get("지점명") or "").strip()
                    address = (row.get("도로명주소" if shops else "주소") or "").strip()
                    category = (row.get("상권업종소분류명" if shops else "종별코드명") or "").strip()
                    phone = (row.get("전화번호") or "").strip()
                    try:
                        lat = float(row["위도" if shops else "좌표(Y)"])
                        lng = float(row["경도" if shops else "좌표(X)"])
                    except (KeyError, ValueError, TypeError):
                        continue
                    if not name or not address or not (32 <= lat <= 39 and 124 <= lng <= 133):
                        continue
                    full_name = f"{name} {branch}" if branch and not name_key(name).endswith(name_key(branch)) else name
                    for key in sorted({name_key(name), name_key(full_name)} - {""}):
                        yield key, full_name, address, category, phone, source, lat, lng


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("--shops", type=Path, required=True)
    parser.add_argument("--care", type=Path, required=True)
    args = parser.parse_args()
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=args.output.parent) as temp:
        directory = Path(temp)
        pending = directory / "venues.sqlite"
        with closing(sqlite3.connect(pending)) as conn:
            conn.execute("PRAGMA journal_mode=OFF")
            conn.execute("CREATE TABLE venues (name_key TEXT, name TEXT, address TEXT, category TEXT, "
                         "phone TEXT, source TEXT, lat REAL, lng REAL)")
            for source, archive in (("shops", args.shops), ("care", args.care)):
                conn.executemany("INSERT INTO venues VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                                 read_rows(archive, source))
                count = conn.execute("SELECT count(*) FROM venues WHERE source=?", (source,)).fetchone()[0]
                if not count:
                    raise ValueError(f"공개 장소 자료가 비어 있어요. {source}")
                print(f"{source}: {count:,}")
            conn.execute("CREATE INDEX venue_name_location ON venues(name_key, lat)")
            conn.commit()
        pending.replace(args.output)


if __name__ == "__main__":
    main()
