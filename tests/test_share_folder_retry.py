from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

from app import db
from app.main import _resolve_share_folder_id


def test_parallel_share_same_folder(login, monkeypatch):
    owner = login()["user"]["id"]
    other = login()["user"]["id"]
    db.create_collection(other, "Same")
    gate = Barrier(2)
    create = db.create_collection

    def concurrent_create(*args, **kwargs):
        gate.wait(timeout=5)
        return create(*args, **kwargs)

    monkeypatch.setattr(db, "create_collection", concurrent_create)
    with ThreadPoolExecutor(max_workers=2) as pool:
        ids = list(pool.map(lambda _: _resolve_share_folder_id(owner, None, " Same "), range(2)))
    assert ids[0] and ids[0] == ids[1]
    assert [item["id"] for item in db.list_collections(owner)] == [ids[0]]
    assert db.list_collections(other)[0]["id"] != ids[0]


def test_share_folder_beyond_first_page(login):
    owner = login()["user"]["id"]
    for i in range(101):
        db.create_collection(owner, f"Folder {i}")
    page = {row["id"] for row in db.list_collections(owner)}
    older = next(row for row in db.list_collections(owner, limit=102) if row["id"] not in page)
    assert _resolve_share_folder_id(owner, None, older["title"]) == older["id"]
