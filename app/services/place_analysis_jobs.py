"""Durable, single-process place-analysis job queue for local SQLite development."""
from __future__ import annotations

import hashlib
import json
import os
import threading
import time
import uuid
from typing import Any
from urllib.parse import urlsplit, urlunsplit

from .. import db
from . import extractor, geocode

_LOCKS: dict[str, threading.Lock] = {}
_LOCKS_GUARD = threading.Lock()
_WORKER: threading.Thread | None = None
_STOP = threading.Event()
_WAKE = threading.Event()


def _now() -> str:
    return db.timestamp()


def _scope(owner_id: str | None) -> str:
    return owner_id or ""


def normalize_url(value: str | None) -> str | None:
    text = (value or "").strip()
    if not text:
        return None
    parts = urlsplit(text)
    if not parts.scheme or not parts.netloc:
        return text.rstrip("/")
    return urlunsplit((parts.scheme.lower(), parts.netloc.lower(), parts.path.rstrip("/"), parts.query, ""))


def normalize_text(value: str | None) -> str | None:
    text = "\n".join(line.strip() for line in (value or "").splitlines() if line.strip())
    return text or None


def _key(url: str | None, text: str | None) -> str:
    return hashlib.sha256(f"{url or ''}\x00{text or ''}".encode()).hexdigest()


def _row(row: Any) -> dict[str, Any]:
    item = dict(row)
    item["result"] = json.loads(item.pop("result_json")) if item.get("result_json") else None
    item["error"] = ({"code": item.pop("error_code"), "message": item.pop("error_message")} if item.get("error_code") else None)
    item.pop("owner_scope", None)
    item.pop("input_key", None)
    item.pop("owner_id", None)
    return item


def create(owner_id: str | None, url: str | None, text: str | None, idempotency_key: str) -> tuple[dict[str, Any], bool]:
    url, text = normalize_url(url), normalize_text(text)
    scope, input_key, now = _scope(owner_id), _key(url, text), _now()
    with db.get_conn() as conn:
        existing = conn.execute("SELECT * FROM place_analysis_jobs WHERE owner_scope = ? AND input_key = ?", (scope, input_key)).fetchone()
        if existing:
            return _row(existing), True
        existing = conn.execute("SELECT * FROM place_analysis_jobs WHERE owner_scope = ? AND idempotency_key = ?", (scope, idempotency_key)).fetchone()
        if existing:
            return _row(existing), True
        job_id = f"paj_{uuid.uuid4().hex}"
        try:
            conn.execute("""INSERT INTO place_analysis_jobs
                (id, owner_id, owner_scope, input_key, idempotency_key, url, text, status, attempts, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', 0, ?, ?)""",
                (job_id, owner_id, scope, input_key, idempotency_key, url, text, now, now))
            conn.commit()
        except Exception:
            conn.rollback()
            row = conn.execute("SELECT * FROM place_analysis_jobs WHERE owner_scope = ? AND (input_key = ? OR idempotency_key = ?)", (scope, input_key, idempotency_key)).fetchone()
            if row:
                return _row(row), True
            raise
        row = conn.execute("SELECT * FROM place_analysis_jobs WHERE id = ?", (job_id,)).fetchone()
    _WAKE.set()
    return _row(row), False


def get(job_id: str, owner_id: str | None) -> dict[str, Any] | None:
    with db.get_conn() as conn:
        row = conn.execute("SELECT * FROM place_analysis_jobs WHERE id = ? AND owner_scope = ?", (job_id, _scope(owner_id))).fetchone()
    return _row(row) if row else None


def list_for_owner(owner_id: str | None) -> list[dict[str, Any]]:
    with db.get_conn() as conn:
        rows = conn.execute("SELECT * FROM place_analysis_jobs WHERE owner_scope = ? ORDER BY created_at DESC", (_scope(owner_id),)).fetchall()
    return [_row(row) for row in rows]


def cancel(job_id: str, owner_id: str | None) -> dict[str, Any] | None:
    job = get(job_id, owner_id)
    if not job:
        return None
    if job["status"] in {"queued", "running"}:
        with db.get_conn() as conn:
            conn.execute("UPDATE place_analysis_jobs SET status='canceled', updated_at=? WHERE id=? AND status IN ('queued', 'running')", (_now(), job_id))
            conn.commit()
    return get(job_id, owner_id)


def retry(job_id: str, owner_id: str | None, text: str | None = None) -> dict[str, Any] | None:
    job = get(job_id, owner_id)
    if not job or job["status"] in {"queued", "running"}:
        return job
    if job["status"] == "succeeded" and not (job.get("result") or {}).get("seek_text"):
        return job
    new_text = normalize_text(text) if text is not None else job["text"]
    with db.get_conn() as conn:
        conn.execute("""UPDATE place_analysis_jobs SET text=?, input_key=?, status='queued', result_json=NULL,
            error_code=NULL, error_message=NULL, updated_at=? WHERE id=? AND owner_scope=?""",
            (new_text, _key(job["url"], new_text), _now(), job_id, _scope(owner_id)))
        conn.commit()
    _WAKE.set()
    return get(job_id, owner_id)


def _run_job(job_id: str) -> bool:
    with db.get_conn() as conn:
        claimed = conn.execute("UPDATE place_analysis_jobs SET status='running', attempts=attempts+1, updated_at=? WHERE id=? AND status='queued'", (_now(), job_id))
        conn.commit()
        if not claimed.rowcount:
            return False
        row = conn.execute("SELECT * FROM place_analysis_jobs WHERE id=?", (job_id,)).fetchone()
    try:
        result = extractor.extract_place(url=row["url"], text=row["text"])
        draft = result["draft"]
        if draft.get("lat") is None and draft.get("region"):
            lat, lng, accuracy = geocode.geocode(draft.get("name"), draft.get("region"), draft.get("address"))
            if lat is not None:
                draft.update({"lat": lat, "lng": lng, "coord_accuracy": accuracy})
        result["draft"] = draft
        result["saved"] = None
        with db.get_conn() as conn:
            conn.execute("UPDATE place_analysis_jobs SET status='succeeded', result_json=?, error_code=NULL, error_message=NULL, updated_at=? WHERE id=? AND status='running'", (json.dumps(result, ensure_ascii=False), _now(), job_id))
            conn.commit()
    except Exception as exc:
        with db.get_conn() as conn:
            conn.execute("UPDATE place_analysis_jobs SET status='failed', error_code='analysis_failed', error_message=?, updated_at=? WHERE id=? AND status='running'", (str(exc)[:500] or 'Analysis failed.', _now(), job_id))
            conn.commit()
    return True


def run_one() -> bool:
    with db.get_conn() as conn:
        row = conn.execute("SELECT id FROM place_analysis_jobs WHERE status='queued' ORDER BY created_at LIMIT 1").fetchone()
    return _run_job(row["id"]) if row else False


def recover_running() -> None:
    with db.get_conn() as conn:
        conn.execute("UPDATE place_analysis_jobs SET status='queued', updated_at=? WHERE status='running'", (_now(),))
        conn.commit()


def _worker() -> None:
    while not _STOP.is_set():
        if not run_one():
            _WAKE.wait(1)
            _WAKE.clear()


def start_worker() -> None:
    global _WORKER
    if os.getenv("PINMAP_ANALYSIS_WORKER_ENABLED", "").lower() != "true":
        return
    if _WORKER and _WORKER.is_alive():
        return
    recover_running()
    _STOP.clear()
    _WORKER = threading.Thread(target=_worker, name="pinmap-analysis-worker", daemon=True)
    _WORKER.start()


def stop_worker() -> None:
    _STOP.set()
    _WAKE.set()


def save(job_id: str, owner_id: str | None, data: dict[str, Any]) -> tuple[dict[str, Any], bool] | None:
    with _LOCKS_GUARD:
        lock = _LOCKS.setdefault(job_id, threading.Lock())
    with lock:
        job = get(job_id, owner_id)
        if not job:
            return None
        if job.get("saved_place_id"):
            place = db.get_place(job["saved_place_id"], owner_id=owner_id)
            if place:
                return place, False
            with db.get_conn() as conn:
                conn.execute("UPDATE place_analysis_jobs SET saved_place_id=NULL, updated_at=? WHERE id=? AND owner_scope=?", (_now(), job_id, _scope(owner_id)))
                conn.commit()
        # Validation belongs to the route's PlaceCreate model. This only persists explicit confirmation.
        place = db.create_place(data, owner_id=owner_id)
        with db.get_conn() as conn:
            conn.execute("UPDATE place_analysis_jobs SET saved_place_id=?, updated_at=? WHERE id=? AND owner_scope=? AND saved_place_id IS NULL", (place["id"], _now(), job_id, _scope(owner_id)))
            conn.commit()
            row = conn.execute("SELECT saved_place_id FROM place_analysis_jobs WHERE id=?", (job_id,)).fetchone()
        if row["saved_place_id"] != place["id"]:
            winner = db.get_place(row["saved_place_id"], owner_id=owner_id)
            if winner:
                return winner, False
        return place, True


