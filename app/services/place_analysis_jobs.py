"""Durable place-analysis job queue (SQLite local · PostgreSQL operations)."""
from __future__ import annotations

import hashlib
import json
import logging
import os
import socket
import threading
import time
import uuid
from datetime import datetime, timedelta
from typing import Any
from urllib.parse import urlsplit, urlunsplit

from pydantic import ValidationError

from .. import db
from ..db import KST
from ..models import PlaceCreate
from . import ai_extractor, ai_usage, analysis_push, billing, extractor, geocode, overseas

_WORKERS: list[threading.Thread] = []
_WORKER: threading.Thread | None = None  # 첫 워커(예전 단일 워커 이름과 호환)
_WORKER_LOCK = threading.Lock()
_HEARTBEAT_THREAD: threading.Thread | None = None
_STOP = threading.Event()
_WAKE = threading.Event()
# 지금 이 프로세스가 처리 중인 작업 id(다중 워커 · 하트비트 · 복구에서 함께 쓴다).
_ACTIVE_JOBS: set[str] = set()
_ACTIVE_LOCK = threading.Lock()
_RECOVERY_LOCK = threading.Lock()
# 이 프로세스의 워커 이름. 어느 인스턴스가 작업을 점유했는지 남긴다(개인정보 없음).
WORKER_ID = f"{socket.gethostname() or 'host'}:{os.getpid()}:{uuid.uuid4().hex[:8]}"
# 환경변수 `PLACE_ANALYSIS_WORKERS`(기본 3, 최소 1) 개의 워커가 큐를 나눠 처리한다.
_DEFAULT_WORKERS = 3
_MAX_WORKERS = 16
# 작업 하나가 실패해도 워커가 잠깐 쉬었다가 다음 작업으로 넘어가게 한다(스레드를 죽이지 않는다).
_ERROR_PAUSE_SECONDS = 1.0
# 일이 없을 때 DB를 다시 읽는 주기(초). 예전에는 1초마다 `place_analysis_jobs`와
# `analysis_push`를 따로 조회해 유휴 상태에서도 원격 DB 접속이 초당 2회씩 붙었다
# (실서버 실측 접속 1회 ~845ms, 0.1 CPU 를 계속 차지). 새 작업은 `_WAKE.set()`으로
# 즉시 깨우므로 체감 지연은 늘지 않는다.
_IDLE_POLL_SECONDS = max(1.0, float(os.getenv("PINMAP_ANALYSIS_IDLE_POLL_SECONDS", "5")))

# 오래 멈춘 `running` 작업 복구 기준(초). 분석은 보통 수십 초 안에 끝난다.
STALE_RUNNING_SECONDS = int(os.getenv("PINMAP_ANALYSIS_STALE_SECONDS", "900"))
# 작업 점유 lease(초)와 lease를 갱신하는 하트비트 주기(초). 워커가 살아 있는 동안은
# lease_expires_at·updated_at을 계속 늘려 다른 인스턴스가 이 작업을 되돌리지 않게 한다.
LEASE_SECONDS = int(os.getenv("PINMAP_ANALYSIS_LEASE_SECONDS", "300"))
_HEARTBEAT_SECONDS = float(os.getenv("PINMAP_ANALYSIS_HEARTBEAT_SECONDS", "60"))
# 같은 작업을 이만큼 재시도해도 끝나지 않으면 사용자가 다시 시도할 수 있는 실패 상태로 둔다.
MAX_ANALYSIS_ATTEMPTS = int(os.getenv("PINMAP_ANALYSIS_MAX_ATTEMPTS", "3"))
_RECOVERY_INTERVAL_SECONDS = float(os.getenv("PINMAP_ANALYSIS_RECOVERY_SECONDS", "60"))

_LAST_RECOVERY_AT = 0.0

LOGGER = logging.getLogger(__name__)

# --------------------------------------------------------------------------- #
# 장소가 정해지면 사진·메뉴·영업시간을 미리 받아 두는 곳(2026-12-13)
# --------------------------------------------------------------------------- #
# 공유한 인스타 글이 분석으로 장소를 찾아내거나(자동 저장·수동 저장), 사용자가 카드에서
# 저장을 누르면, 그 장소의 네이버 사진·메뉴·영업시간을 **응답 뒤 백그라운드로** 미리 채워
# 둔다. 그러면 앱을 열어 카드를 보거나 핀을 누르는 순간 상세가 기다림 없이 뜬다.
#
# 이 모듈은 워커 스레드에서 도므로 FastAPI `BackgroundTasks` 를 쓸 수 없다(요청이 이미 끝났다).
# 그래서 실제 선반입 함수는 `app.main` 이 자기 것을 여기에 **등록**하고, 이 모듈은 등록된 것만
# 부른다 — 이 모듈이 main 을 import 하면 순환 import 가 된다.
_VenueWarmer = Any  # (seed: dict, owner_id: str | None) -> None
_venue_warmers: list[_VenueWarmer] = []


def register_venue_warmer(warmer: _VenueWarmer) -> None:
    """장소가 정해졌을 때 사진·메뉴·영업시간을 미리 받을 함수를 등록한다(main 이 한 번 부른다)."""
    if warmer not in _venue_warmers:
        _venue_warmers.append(warmer)


def venue_seed(draft: dict[str, Any] | None, saved: dict[str, Any] | None = None) -> dict[str, Any] | None:
    """선반입에 넘길 장소 모양. 저장된 행이 있으면 그것을, 없으면 **초안**을 쓴다.

    초안은 저장 전이라 `id` 가 없다. 캐시 키는 이름·지역·주소로 만들므로(`db.venue_cache_key`)
    사용자가 이름·주소를 고치지 않고 저장하면 저장된 장소와 같은 키가 되어 그대로 재사용된다.
    이름이 없거나(`이름 미확인`) 좌표가 없으면 어느 가게인지 알 수 없어 넘기지 않는다.
    """
    if saved and saved.get("id"):
        return dict(saved)
    source = draft or {}
    name = str(source.get("name") or "").strip()
    if not name or name == "이름 미확인" or source.get("lat") is None or source.get("lng") is None:
        return None
    return {
        "name": name,
        "region": source.get("region"),
        "address": source.get("address"),
        "lat": source.get("lat"),
        "lng": source.get("lng"),
        "source_url": source.get("source_url"),
        "canonical_place_key": source.get("canonical_place_key"),
        "category": source.get("category"),
    }


def _warm_venue(seed: dict[str, Any] | None, owner_id: str | None) -> None:
    """등록된 선반입 함수에 넘긴다. 없거나 실패해도 분석 결과·저장에는 영향을 주지 않는다."""
    if not seed or not _venue_warmers:
        return
    for warmer in list(_venue_warmers):
        try:
            warmer(seed, owner_id)
        except Exception:  # noqa: BLE001 - 선반입은 부가 작업이다
            LOGGER.warning("venue_warm_dispatch_failed")


def _now() -> str:
    return db.timestamp()


def _scope(owner_id: str | None) -> str:
    return owner_id or ""


def normalize_url(value: str | None) -> str | None:
    text = (value or "").strip()
    if not text:
        return None
    try:
        parts = urlsplit(text)
    except ValueError:
        # 잘못된 링크도 작업에 남겨 두고 분석 결과에서 실패 이유를 보여 준다.
        return text
    if not parts.scheme or not parts.netloc:
        return text.rstrip("/")
    return urlunsplit((parts.scheme.lower(), parts.netloc.lower(), parts.path.rstrip("/"), parts.query, ""))


def normalize_text(value: str | None) -> str | None:
    text = "\n".join(line.strip() for line in (value or "").splitlines() if line.strip())
    return text or None


def _raw_key(url: str | None, text: str | None) -> str:
    return hashlib.sha256(f"{url or ''}\x00{text or ''}".encode()).hexdigest()


def _key(url: str | None, text: str | None) -> str:
    if url and extractor.detect_source_platform(url) == "instagram":
        url = extractor.normalize_instagram_url(url)
    return _raw_key(url, text)


def _row(row: Any) -> dict[str, Any]:
    item = dict(row)
    item["result"] = json.loads(item.pop("result_json")) if item.get("result_json") else None
    if item["result"] and (item["result"].get("saved") or {}).get("id") != item.get("saved_place_id"):
        item["result"]["saved"] = None
        item["result"].pop("auto_save", None)
    item["error"] = ({"code": item.pop("error_code"), "message": item.pop("error_message")} if item.get("error_code") else None)
    item.pop("owner_scope", None)
    item.pop("input_key", None)
    item.pop("owner_id", None)
    item.pop("manual_save", None)
    item.pop("ios_share", None)
    # 점유 메타데이터는 서버 내부용이라 응답에 내보내지 않는다.
    item.pop("worker_id", None)
    item.pop("lease_expires_at", None)
    return item


def _reuse(conn: Any, row: Any, manual_save: bool, folder_id: str | None = None, ios_share: bool = False) -> tuple[dict[str, Any], bool]:
    """이미 접수한 링크는 다시 쓰되, 이번에 고른 폴더가 있으면 그 폴더를 기억한다.

    이미 분석이 끝난 작업이면 다시 돌리지 않으므로, 그때는 저장된 장소를 고른 폴더에
    직접 담아 준다(폴더 선택이 조용히 무시되던 5차 점검 F9).
    iOS 공유로 다시 접수된 링크는 `ios_share`를 켜 두어, 아직 대기 중인 작업이 엄격한
    자동 저장 게이트를 타게 한다(이미 끝난 작업은 다시 돌리지 않는다).
    """
    promote_share = ios_share and not row["ios_share"]
    if (manual_save and not row["manual_save"]) or promote_share or folder_id:
        row = conn.execute(
            "UPDATE place_analysis_jobs SET manual_save=?, ios_share=?, folder_id=COALESCE(?, folder_id) WHERE id=? RETURNING *",
            (int(bool(manual_save or row["manual_save"])), int(bool(ios_share or row["ios_share"])), folder_id, row["id"]),
        ).fetchone()
        # 폴더 추가는 다른 연결을 쓰므로, 이 연결의 쓰기 트랜잭션을 먼저 끝낸다.
        conn.commit()
    saved_place_id = row["saved_place_id"]
    owner_id = row["owner_id"]
    item = _row(row)
    if folder_id and saved_place_id:
        try:
            db.collection_add_places(folder_id, [saved_place_id], owner_id)
        except Exception:  # 권한이 없거나 폴더가 지워졌으면 조용히 건너뛴다.
            LOGGER.debug("reused job folder attach failed", exc_info=True)
    return item, True


def create(
    owner_id: str | None, url: str | None, text: str | None, idempotency_key: str, *,
    manual_save: bool = False, folder_id: str | None = None, ios_share: bool = False,
) -> tuple[dict[str, Any], bool]:
    url, text = normalize_url(url), normalize_text(text)
    scope, input_key, now = _scope(owner_id), _key(url, text), _now()
    with db.get_conn() as conn:
        # 이미 접수한 링크인지 **한 번의 질의**로 본다(예전에는 입력 키·idempotency 키를
        # 따로 물어 공유 접수에 원격 DB 왕복이 두 번 더 붙었다 — 실서버 2026-12-14 실측).
        # 입력 키가 같은 작업을 먼저 고른다(정규화 전 키도 같은 게시물로 본다).
        raw_key = _raw_key(url, text)
        existing = conn.execute(
            """SELECT * FROM place_analysis_jobs WHERE owner_scope = ?
               AND (input_key IN (?, ?) OR idempotency_key = ?)
               ORDER BY CASE WHEN input_key = ? THEN 0 WHEN input_key = ? THEN 1 ELSE 2 END LIMIT 1""",
            (scope, input_key, raw_key, idempotency_key, input_key, raw_key),
        ).fetchone()
        if existing:
            return _reuse(conn, existing, manual_save, folder_id, ios_share)
        job_id = f"paj_{uuid.uuid4().hex}"
        row = None
        try:
            # 넣은 행을 그대로 돌려받아, 응답에 쓸 값을 다시 조회하지 않는다(왕복 1회 절약).
            row = conn.execute("""INSERT INTO place_analysis_jobs
                (id, owner_id, owner_scope, input_key, idempotency_key, url, text, manual_save, folder_id, ios_share, status, attempts, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', 0, ?, ?) RETURNING *""",
                (job_id, owner_id, scope, input_key, idempotency_key, url, text, int(manual_save), folder_id, int(ios_share), now, now),
            ).fetchone()
            conn.commit()
        except Exception:
            conn.rollback()
            row = conn.execute("SELECT * FROM place_analysis_jobs WHERE owner_scope = ? AND (input_key = ? OR idempotency_key = ?)", (scope, input_key, idempotency_key)).fetchone()
            if row:
                return _reuse(conn, row, manual_save, ios_share=ios_share)
            raise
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
            conn.execute("UPDATE place_analysis_jobs SET status='canceled', worker_id=NULL, lease_expires_at=NULL, updated_at=? WHERE id=? AND status IN ('queued', 'running')", (_now(), job_id))
            conn.commit()
    return get(job_id, owner_id)


def retry(job_id: str, owner_id: str | None, text: str | None = None) -> dict[str, Any] | None:
    job = get(job_id, owner_id)
    if not job or job.get("saved_place_id") or job["status"] in {"queued", "running"}:
        return job
    if job["status"] == "succeeded" and not (job.get("result") or {}).get("seek_text"):
        return job
    new_text = normalize_text(text) if text is not None else job["text"]
    input_key = _key(job["url"], new_text)
    scope = _scope(owner_id)
    with db.get_conn() as conn:
        source = conn.execute("SELECT manual_save, ios_share FROM place_analysis_jobs WHERE id=? AND owner_scope=?", (job_id, scope)).fetchone()
        manual_save = bool(source and source["manual_save"])
        ios_share = bool(source and source["ios_share"])
        duplicate_query = "SELECT * FROM place_analysis_jobs WHERE owner_scope=? AND input_key=? AND id<>?"
        duplicate = conn.execute(duplicate_query, (scope, input_key, job_id)).fetchone()
        if duplicate:
            return _reuse(conn, duplicate, manual_save, ios_share=ios_share)[0]
        try:
            conn.execute("""UPDATE place_analysis_jobs SET text=?, input_key=?, status='queued', attempts=0, result_json=NULL,
                error_code=NULL, error_message=NULL, worker_id=NULL, lease_expires_at=NULL, updated_at=? WHERE id=? AND owner_scope=?
                AND status=? AND attempts=? AND saved_place_id IS NULL""",
                (new_text, input_key, _now(), job_id, scope, job["status"], job["attempts"]))
        except Exception:
            conn.rollback()
            duplicate = conn.execute(duplicate_query, (scope, input_key, job_id)).fetchone()
            if duplicate:
                return _reuse(conn, duplicate, manual_save, ios_share=ios_share)[0]
            raise
        conn.commit()
    _WAKE.set()
    return get(job_id, owner_id)


def auto_save_enabled() -> bool:
    """C S3 자동 저장 스위치(`PINMAP_AUTO_SAVE_ENABLED`, 기본 꺼짐).

    12차 승인: 엄격한 게이트를 구현만 하고, 새 30개 링크 일반화 검증(A)에서 오인 0건이
    확인되기 전에는 실사용 기본값으로 켜지 않는다. 켜는 시점은 구름이 검토 뒤 서우 님이 정한다.
    """
    return (os.environ.get("PINMAP_AUTO_SAVE_ENABLED") or "").strip().lower() in {"1", "true", "yes", "on"}


def _strict_auto_save_place(result: dict[str, Any], row: Any) -> dict[str, Any] | None:
    """C S3: 아주 확실할 때만 사람 손 없이 담는다(플래그 뒤).

    게이트(모두 만족해야 한다):
    - 내 계정 작업 + 링크 공유, 상호명이 있다
    - 지도에서 확정된 장소 신호(`auto_save_match`)가 있다
    - 이름·주소·좌표·지역 확인 필요가 없다(menus 확인 필요는 무시 — 메뉴를 못 읽은 것은 저장을 막지 않는다)
    - 좌표가 `exact`이고 지도에서 확인된 장소(provider_place_id)다
    - 다중 장소·비장소 게시물 신호가 없고, 지역 라벨 충돌로 숨긴 상태가 아니다
    - 검색 후보 중 실제 경쟁 상호(다중 장소·본문이 말한 다른 상호 등)가 없고,
      추가 정보 필요(seek_text)·다른 주소 후보(address_candidate)가 없다
      (해시태그 낱말·같은 주소의 다른 입점 후보 같은 저신뢰 잡음은 막지 않는다 —
      `_candidate_blocks_strict_auto_save`)

    하나라도 걸리면 `None`을 돌려 결과함의 '확인 필요'로 남긴다. 저장이 중복이면
    `db.save_automatic_place`가 `existing`으로 돌려주고 새 핀은 생기지 않는다.
    """
    draft = result["draft"]
    signals = result.get("signals") or {}
    review = set(result.get("needs_review") or []) - {"menus"}
    if not (row["owner_id"] and row["url"] and draft.get("name")):
        return None
    if not signals.get("auto_save_match"):
        return None
    if review:
        return None
    if result.get("seek_text"):
        return None
    if any(_candidate_blocks_strict_auto_save(candidate, draft) for candidate in result.get("candidates") or []):
        return None
    if draft.get("address_candidate"):
        return None
    if draft.get("coord_accuracy") != "exact" or draft.get("lat") is None or draft.get("lng") is None:
        return None
    if not (draft.get("address") and draft.get("provider_place_id")):
        return None
    if signals.get("multiple_places") or int(signals.get("multiple_place_count") or 0) > 1:
        return None
    if signals.get("non_place_guard") or signals.get("multiple_addresses"):
        return None
    # 지역 라벨 충돌은 해시태그 추정이 주소와 다를 때 숨긴다. 캡션이 스스로 적은 주소가
    # 장소와 정확히 맞고 지도에서 확인된 단일 장소면(auto_save_match) 라벨을 숨긴 채로도
    # 저장한다(2026-12-25 새숨찜방: #대전예비신부 해시태그 vs 공주 주소).
    if signals.get("region_label_hidden") and not _cited_address_in_source(draft):
        return None
    sub_category = draft.get("sub_category") or draft.get("category_detail")
    try:
        data = PlaceCreate.model_validate({**draft, "sub_category": sub_category, "note": None}).model_dump()
    except ValidationError:
        return None
    return {
        **data,
        "owner_id": row["owner_id"],
        "canonical_place_key": draft["provider_place_id"],
        "auto_save_mode": "strict",
    }


# 엄격한 자동 저장을 막지 않는 잡음 후보의 출처와 신뢰도 기준.
# - `hashtag`: 해시태그 낱말에서 뽑은 후보(0.45). `#대전보쌈`처럼 메뉴·지역 태그가 대부분이다.
# - `address`: 같은 주소 건물의 다른 입점 상호(0.6). 캡션이 그 이름을 말하지 않으면 잡음이다.
# - `first_line`: 첫 줄에서 짐작한 이름(0.55). `우연히 들린 찜질방에` 같은 문장 조각이 흔하다.
_NOISE_CANDIDATE_THRESHOLDS: dict[str, float] = {"hashtag": 0.6, "address": 0.7, "first_line": 0.6}


def _cited_address_in_source(draft: dict[str, Any]) -> bool:
    """초안 주소가 캡션 본문에 그대로 적혀 있는가(작성자가 밝힌 주소)."""
    address = "".join(str(draft.get("address") or "").split())
    source = "".join(str(draft.get("source_text") or "").split())
    return bool(address and source and address in source)


def _caption_corroborates_place(draft: dict[str, Any], matched: dict[str, Any]) -> bool:
    """AI가 찾은 장소를 캡션(상호·주소)이 확인해 주는가.

    AI가 지도 이름을 바꿨거나 주소를 도로명으로 고쳐 놓았어도, 원문에 적힌 상호
    (`핀투 대박! 양념오뎅 본점`)나 주소(`서울 마포구 망원동 377-16` 지번도 포함)가
    그 장소와 같으면 사실이다.
    """
    source = str(draft.get("source_text") or "")
    if not source:
        return False
    name = str(draft.get("name") or "")
    if name and extractor._name_cited_in_text(name, source):
        return True
    for cited in extractor._cited_address_set(source):
        if extractor.matches_place_address(cited, matched):
            return True
    return False


def _candidate_blocks_strict_auto_save(candidate: dict[str, Any], draft: dict[str, Any]) -> bool:
    """엄격 자동 저장을 멈춰야 할 '다른 가게' 후보다.

    해시태그 낱말·같은 주소의 다른 입점 후보처럼 신뢰도가 낮은 잡음 후보는 확실히 확인된
    단일 장소(auto_save_match·exact 좌표·지도 장소 id·주소 확인)를 막지 않는다. 대신
    출처를 모르거나 신뢰도가 높은 후보, 캡션 본문이 이름을 말한 주소 후보는 그대로 막는다.
    다만 확정한 상호와 기호·공백만 다른 같은 이름(`대왕꽈배기&호떡` vs `대왕꽈배기호떡`)은
    경쟁 후보가 아니라 같은 가게라 막지 않는다(2026-12-25 Dg2Km0cRDNL).
    """
    candidate_name = str(candidate.get("name") or "").strip()
    draft_name = str(draft.get("name") or "").strip()
    if candidate_name and extractor._valid_name(candidate_name) is None:
        return False  # 상호가 될 수 없는 장식 구분선·지역·기간 조각은 경쟁 후보가 아니다.
    if candidate_name and draft_name and extractor._same_place_name(candidate_name, draft_name, draft.get("region")):
        return False
    # 지도에서 확인된 단일 장소(주소·장소 id·exact 좌표)면 업종어·지점명만 다른 같은 가게
    # 표기(`토방`↔`토방식당`, `대원물류`↔`대원종합물류`)를 경쟁 후보로 보지 않는다.
    if (
        candidate_name
        and draft_name
        and draft.get("address")
        and draft.get("provider_place_id")
        and draft.get("coord_accuracy") == "exact"
        and draft.get("lat") is not None
        and extractor._same_store_name_variant(candidate_name, draft_name)
    ):
        return False
    source = str(candidate.get("source") or "").strip().lower()
    threshold = _NOISE_CANDIDATE_THRESHOLDS.get(source)
    if threshold is None:
        return True  # 출처를 알 수 없는 후보(예전·외부 결과)는 보수적으로 막는다.
    raw_confidence = candidate.get("confidence")
    try:
        confidence = float(raw_confidence) if raw_confidence is not None else threshold
    except (TypeError, ValueError):
        return True
    if confidence >= threshold:
        return True
    if source == "address":
        # 같은 건물의 다른 가게라도 캡션이 그 이름을 직접 적었으면 실제 경쟁 후보다.
        name = str(candidate.get("name") or "").strip()
        if name and extractor._name_cited_in_text(name, str(draft.get("source_text") or "")):
            return True
    return False


def _automatic_place(result: dict[str, Any], row: Any) -> dict[str, Any] | None:
    draft = result["draft"]
    signals = result.get("signals") or {}
    # 가게가 지도 검색으로 확인된 경우만 저장한다. 지역 중심점·모호한 이름은 검토 대상으로 남긴다.
    if not (row["owner_id"] and row["url"] and draft.get("address") and draft.get("provider_place_id")):
        return None
    if result.get("seek_text") or result.get("candidates") or draft.get("coord_accuracy") != "exact":
        return None
    if {"name", "address", "coords"}.intersection(result.get("needs_review") or []):
        return None
    if not signals.get("auto_save_match"):
        return None
    if draft.get("lat") is None or draft.get("lng") is None:
        return None
    # 추출 초안은 세부 업종을 `category_detail`로 두고, 저장 컬럼은 `sub_category`다(5차 점검 F3).
    sub_category = draft.get("sub_category") or draft.get("category_detail")
    try:
        data = PlaceCreate.model_validate({**draft, "sub_category": sub_category, "note": None}).model_dump()
    except ValidationError:
        return None
    return {**data, "owner_id": row["owner_id"], "canonical_place_key": draft["provider_place_id"]}


def _verify_link_location(result: dict[str, Any]) -> None:
    """AI가 확인하지 않았거나 AI 확인이 미검증인 단일 상호를 지도 검색 결과와 맞춰 본다."""
    draft = result["draft"]
    signals = result.get("signals") or {}
    if signals.get("coord_source") == "block_uncertain" or signals.get("non_place_guard") or signals.get("multiple_places"):
        return
    if signals.get("location_review_reason"):
        return  # AI가 모호·주소 충돌로 이미 확인 필요를 남긴 경우
    # AI가 지도에서 찾았어도 검증(auto_save_match)이 안 됐으면 다시 맛춰 본다.
    # 대신 AI에만 의존한 장소는 캡션(상호·주소)이 그 장소를 확인해 줄 때만 인정한다.
    ai_unverified = bool(signals.get("ai_matched_place"))
    review = set(result.get("needs_review") or [])
    # 2026-12-25: 해시태그·같은 주소 입점 같은 잡음 후보(저신뢰)는 지도 교차 확인을 막지 않는다.
    # 실제 경쟁 상호(다른 가게·여러 곳 목록 등)가 있을 때만 확인을 건너뛴다.
    blocking_candidate = any(
        _candidate_blocks_strict_auto_save(candidate, draft)
        for candidate in (result.get("candidates") or [])
    )
    if (signals.get("auto_save_match") or signals.get("multiple_addresses") or signals.get("is_map") or result.get("seek_text") or blocking_candidate or "name" in review
            or not draft.get("name") or not (draft.get("region") or draft.get("address"))):
        return
    cited = (draft.get("address") or "").strip()
    matched = extractor.match_shared_place(draft["name"], draft.get("region"), cited)
    if matched and matched.get("ambiguous"):
        result["signals"] = {**signals, "location_review_reason": "multiple_matches"}
        return
    if not matched or not matched.get("verified_for_auto_save"):
        return
    if ai_unverified and not _caption_corroborates_place(draft, matched):
        return
    address = matched.get("road_address") or matched.get("address") or ""
    if cited and not extractor.matches_place_address(cited, matched):
        result["signals"] = {**signals, "location_review_reason": "address_conflict"}
        return
    if not cited:
        # 캡션에 주소가 없을 때, 동 이름(`성수동`)이 도로명 주소(`성수이로 78`)에 없다고
        # 불일치로 보지 않는다. 지도 주소에서 읽은 동네 이름까지 함께 비교한다.
        districts = {name for name, _score in geocode.find_districts(address)}
        if draft["region"] not in address and draft["region"] not in districts:
            result["signals"] = {**signals, "location_review_reason": "address_conflict"}
            return
    key = ai_extractor.place_key(matched.get("place_url"))
    if draft.get("provider_place_id") and draft["provider_place_id"] != key:
        result["signals"] = {**signals, "location_review_reason": "map_conflict"}
        return
    draft.update(address=address, lat=matched["lat"], lng=matched["lng"], coord_accuracy="exact",
                 provider_place_id=key, canonical_place_key=key)
    result["needs_review"] = [field for field in result.get("needs_review", []) if field not in {"address", "coords"}]
    result["signals"] = {**signals, "auto_save_match": True}


def _active_job_ids() -> list[str]:
    with _ACTIVE_LOCK:
        return list(_ACTIVE_JOBS)


def _lease_deadline(now_dt: datetime) -> str:
    return (now_dt + timedelta(seconds=max(1, LEASE_SECONDS))).isoformat(timespec="seconds")


def _run_job(job_id: str) -> bool:
    """queued 작업 하나를 점유해 처리한다. 처리 중인 id는 오래 멈춘 작업 복구에서 뺀다.

    점유는 `status='queued'` 조건부 UPDATE 한 번이라 워커 여러 개·인스턴스 여러 개가 같은
    작업을 골라도 한 곳만 가져간다. 점유와 함께 worker_id·lease_expires_at을 적고, 처리 중에는
    하트비트가 lease를 갱신한다.
    """
    now_dt = datetime.now(KST)
    now = now_dt.isoformat(timespec="seconds")
    with db.get_conn() as conn:
        claimed = conn.execute(
            "UPDATE place_analysis_jobs SET status='running', attempts=attempts+1, updated_at=?, "
            "worker_id=?, lease_expires_at=? WHERE id=? AND status='queued'",
            (now, WORKER_ID, _lease_deadline(now_dt), job_id),
        )
        conn.commit()
        if not claimed.rowcount:
            return False
        row = conn.execute("SELECT * FROM place_analysis_jobs WHERE id=?", (job_id,)).fetchone()
    with _ACTIVE_LOCK:
        _ACTIVE_JOBS.add(job_id)
    try:
        return _process_claimed_job(job_id, row)
    finally:
        with _ACTIVE_LOCK:
            _ACTIVE_JOBS.discard(job_id)


def _process_claimed_job(job_id: str, row: Any) -> bool:
    try:
        owner = db.get_user(row["owner_id"]) if row["owner_id"] else None
        # 수익화: 실제 OpenAI 호출 직전에 일일 한도를 확인·차감한다(규칙만으로 끝나면 세지 않는다).
        gate = billing.ai_gate(owner)
        # 3차 C: 분석 작업의 OpenAI usage도 계정·하루 칸에 더한다.
        with ai_usage.collect(row["owner_id"], endpoint="analysis_job"):
            result = extractor.extract_place(url=row["url"], text=row["text"], before_ai=gate)
        draft = result["draft"]
        # 11차 A: 비장소 게시물 가드가 좌표를 비운 경우에는 다시 채우지 않는다.
        if (
            draft.get("lat") is None
            and draft.get("region")
            and not (result.get("signals") or {}).get("non_place_guard")
            and not (result.get("signals") or {}).get("multiple_places")
            and (result.get("signals") or {}).get("coord_source") != "block_uncertain"
        ):
            lat, lng, accuracy = geocode.geocode(draft.get("name"), draft.get("region"), draft.get("address"))
            if lat is not None:
                draft.update({"lat": lat, "lng": lng, "coord_accuracy": accuracy})
        result["draft"] = draft
        result["saved"] = None
        if row["owner_id"] and row["url"]:
            _verify_link_location(result)
        # 해외 오배치 안전장치(3차 A): 재지오코딩·링크 위치 검증이 국내 좌표를 붙였을 수 있다.
        overseas.guard_result(result, row["text"])
        signals = result.get("signals") or {}
        if row["url"] and (signals.get("location_review_reason") or signals.get("multiple_addresses") or
            draft.get("lat") is None or draft.get("lng") is None or (
            draft.get("coord_accuracy") == "approx" and not draft.get("address")
        )):
            result["seek_text"] = True
        automatic = _automatic_place(result, row)
        # iOS 공유 작업은 확실할 때만 사람 손 없이 저장한다(엄격한 게이트).
        # `PINMAP_AUTO_SAVE_ENABLED`가 켜지면 모든 작업이 이 엄격한 게이트를 쓴다.
        strict_default = auto_save_enabled()
        with db.get_conn() as conn:
            # lease를 잃고 다른 인스턴스가 다시 점유한 작업이면 늦게 끝난 내 결과로 덮지 않는다.
            completed = conn.execute(
                "UPDATE place_analysis_jobs SET status='succeeded', error_code=NULL, error_message=NULL, "
                "worker_id=NULL, lease_expires_at=NULL, updated_at=? "
                "WHERE id=? AND status='running' AND worker_id=? "
                "RETURNING saved_place_id, manual_save, ios_share, folder_id",
                (_now(), job_id, WORKER_ID),
            ).fetchone()
            if completed is None:
                return True
            # 분석 도중 같은 링크가 공유되면 저장 기준과 폴더가 바뀔 수 있다.
            strict_auto = strict_default or bool(completed["ios_share"])
            if strict_auto:
                automatic = _strict_auto_save_place(result, row)
            folder_id = completed["folder_id"]
            saved_id = completed["saved_place_id"]
            if automatic and not saved_id and (strict_auto or not completed["manual_save"]):
                place, result["auto_save"] = db.save_automatic_place(conn, automatic)
                saved_id = place["id"]
                result["saved"] = {key: value for key, value in place.items() if key != "owner_id"}
            conn.execute("UPDATE place_analysis_jobs SET result_json=?, saved_place_id=? WHERE id=?", (json.dumps(result, ensure_ascii=False), saved_id, job_id))
        # 자동 저장도 공유 시트에서 고른 폴더에 담는다(권한이 없으면 조용히 건너뛴다).
        if saved_id and folder_id:
            try:
                db.collection_add_places(folder_id, [saved_id], row["owner_id"])
            except Exception:
                pass
        # 사진·메뉴·영업시간 선반입(2026-12-13): 저장까지 끝난 곳, 또는 저장 전이라도 어느
        # 가게인지 확정된 초안을 응답 뒤 백그라운드로 데워 둔다. 앱을 열어 카드를 보거나
        # 핀을 누르는 순간 상세가 기다림 없이 뜬다(등록된 선반입 함수가 없으면 그냥 넘어간다).
        seed = venue_seed(result.get("draft"), result.get("saved"))
        if saved_id:
            seed = {**(seed or {}), "id": saved_id}
        _warm_venue(seed, row["owner_id"])
    except Exception as exc:
        error_code = "analysis_failed"
        error_message = str(exc)[:500] or "Analysis failed."
        if isinstance(exc, billing.AIQuotaExceeded):
            # 앱은 이 코드를 보고 "광고 보고 더 저장"·"광고 제거" 카드를 띄운 뒤 같은 링크로 재시도한다.
            error_code = exc.code
            error_message = exc.message
        elif isinstance(exc, billing.AIGlobalBudgetExceeded):
            # 전체 합산 하루 원가 회로 차단기: 개인 한도가 아니라 앱 한도 시트 없이 안내 문장만 남긴다.
            error_code = exc.code
            error_message = exc.message
        with db.get_conn() as conn:
            conn.execute(
                "UPDATE place_analysis_jobs SET status='failed', error_code=?, error_message=?, "
                "worker_id=NULL, lease_expires_at=NULL, updated_at=? "
                "WHERE id=? AND status='running' AND worker_id=?",
                (error_code, error_message, _now(), job_id, WORKER_ID),
            )
            conn.commit()
    return True


def worker_count() -> int:
    """분석 워커 수. `PLACE_ANALYSIS_WORKERS`(기본 3, 최소 1, 최대 16)."""
    raw = (os.getenv("PLACE_ANALYSIS_WORKERS") or "").strip()
    try:
        value = int(raw) if raw else _DEFAULT_WORKERS
    except ValueError:
        value = _DEFAULT_WORKERS
    return max(1, min(_MAX_WORKERS, value))


def run_one() -> bool:
    """대기 중인 작업 하나를 점유해 처리한다.

    워커 여러 개가 같은 첫 작업을 고를 수 있으므로, 점유가 실패하면 다음 대기 작업도 시도한다
    (그래야 동시에 깨어난 워커들이 한 작업을 두고 헛돌지 않는다).
    """
    with db.get_conn() as conn:
        rows = conn.execute(
            "SELECT id FROM place_analysis_jobs WHERE status='queued' ORDER BY created_at LIMIT ?",
            (max(1, min(16, worker_count() * 4)),),
        ).fetchall()
    for row in rows:
        if _run_job(row["id"]):
            return True
    return False


def recover_running() -> dict[str, int]:
    """서버 시작 때 오래 멈춘 `running` 작업만 복구한다(다른 인스턴스 작업 보호).

    예전에는 `status='running'`을 전부 `queued`로 되돌려, 다른 Render 인스턴스가 정상 처리 중인
    작업까지 다시 실행됐다. 이제는 lease가 만료됐거나(lease가 없는 옛 행은 `updated_at`이
    오래된) 작업만 복구한다.
    """
    return recover_stale_running()


def recover_stale_running(
    *, stale_seconds: int | None = None, current_job: str | None = None,
    current_jobs: set[str] | list[str] | tuple[str, ...] | None = None,
) -> dict[str, int]:
    """오래 멈춘 `running` 작업만 다시 `queued`로 돌리거나(재시도 초과 시) 실패로 내린다.

    다중 인스턴스 안전(2026-12-19):
    - lease(`lease_expires_at`)가 살아 있는 작업은 건드리지 않는다. 처리 중인 워커의
      하트비트가 lease와 `updated_at`을 계속 늘린다.
    - lease가 없는 옛 행은 `updated_at`이 `stale_seconds`보다 오래된 것만 복구한다.
    - 지금 이 프로세스가 처리 중인 작업(`current_jobs`·모듈 활성 목록·`current_job`)은 뺨다.
    """
    global _LAST_RECOVERY_AT
    span = max(1, int(STALE_RUNNING_SECONDS if stale_seconds is None else stale_seconds))
    now_dt = datetime.now(KST)
    now = now_dt.isoformat(timespec="seconds")
    cutoff = (now_dt - timedelta(seconds=span)).isoformat(timespec="seconds")
    skip = set(current_jobs or ()) | set(_active_job_ids())
    if current_job:
        skip.add(current_job)
    requeued = failed = 0
    try:
        with db.get_conn() as conn:
            rows = conn.execute(
                "SELECT id, attempts, updated_at FROM place_analysis_jobs WHERE status='running' AND "
                "((lease_expires_at IS NULL AND updated_at < ?) OR lease_expires_at < ?)",
                (cutoff, now),
            ).fetchall()
            for row in rows:
                if row["id"] in skip:
                    continue
                # 읽은 뒤 다른 워커가 하트비트로 갱신했으면 건드리지 않는다(updated_at 조건).
                if int(row["attempts"] or 0) >= MAX_ANALYSIS_ATTEMPTS:
                    changed = conn.execute(
                        "UPDATE place_analysis_jobs SET status='failed', error_code='analysis_timeout', "
                        "error_message=?, worker_id=NULL, lease_expires_at=NULL, updated_at=? "
                        "WHERE id=? AND status='running' AND updated_at=? "
                        "AND (lease_expires_at IS NULL OR lease_expires_at < ?)",
                        ("분석이 끝나지 않았어요. 다시 시도해 주세요.", now, row["id"], row["updated_at"], now),
                    )
                    failed += int(changed.rowcount or 0)
                else:
                    changed = conn.execute(
                        "UPDATE place_analysis_jobs SET status='queued', worker_id=NULL, "
                        "lease_expires_at=NULL, updated_at=? "
                        "WHERE id=? AND status='running' AND updated_at=? "
                        "AND (lease_expires_at IS NULL OR lease_expires_at < ?)",
                        (now, row["id"], row["updated_at"], now),
                    )
                    requeued += int(changed.rowcount or 0)
            conn.commit()
    except Exception:
        # 복구 실패로 워커를 죽이지 않는다. 다음 주기에 다시 시도한다.
        LOGGER.warning("stale analysis job recovery failed", exc_info=True)
    _LAST_RECOVERY_AT = time.monotonic()
    if requeued:
        _WAKE.set()
    return {"requeued": requeued, "failed": failed}


def _maybe_recover_stale() -> None:
    """워커 루프에서 일정 간격으로만 오래 멈춘 작업을 살린다(매초 DB를 읽지 않게)."""
    if time.monotonic() - _LAST_RECOVERY_AT < _RECOVERY_INTERVAL_SECONDS:
        return
    with _RECOVERY_LOCK:
        if time.monotonic() - _LAST_RECOVERY_AT < _RECOVERY_INTERVAL_SECONDS:
            return
        recover_stale_running()


def _heartbeat_interval() -> float:
    """lease의 1/3을 넘지 않게 하트비트를 보낸다(설정값이 더 작으면 그 값)."""
    return max(1.0, min(_HEARTBEAT_SECONDS, max(1.0, LEASE_SECONDS / 3.0)))


def _refresh_leases() -> int:
    """이 프로세스가 처리 중인 작업의 lease와 updated_at을 연장한다."""
    ids = _active_job_ids()
    if not ids:
        return 0
    now_dt = datetime.now(KST)
    now = now_dt.isoformat(timespec="seconds")
    placeholders = ", ".join("?" for _ in ids)
    with db.get_conn() as conn:
        changed = conn.execute(
            f"UPDATE place_analysis_jobs SET lease_expires_at=?, updated_at=? "
            f"WHERE status='running' AND worker_id=? AND id IN ({placeholders})",
            (_lease_deadline(now_dt), now, WORKER_ID, *ids),
        )
        conn.commit()
        return int(changed.rowcount or 0)


def _heartbeat_loop() -> None:
    interval = _heartbeat_interval()
    while not _STOP.is_set():
        if _STOP.wait(interval):
            break
        try:
            _refresh_leases()
        except Exception:  # noqa: BLE001 - 하트비트 실패가 워커를 죽이지 않는다
            LOGGER.warning("analysis job lease heartbeat failed", exc_info=True)


def _worker(index: int = 0) -> None:
    # 한 번의 예외(DB 연결 끊김·SQLite lock·푸시 오류)가 데몬 스레드를 영구히 죽이면,
    # 그 뒤 공유한 링크는 영원히 `queued`로 남는다(5차 점검 F1). 루프 전체를 보호하고
    # 실패하면 잠깐 쉬었다가 다음 작업으로 넘어간다.
    while not _STOP.is_set():
        try:
            _maybe_recover_stale()
            analyzed = run_one()
            # 푸시 발송은 한 워커만 맡아 같은 대기열을 여러 스레드가 번갈아 읽지 않게 한다.
            delivered = analysis_push.deliver_one() if index == 0 and not analyzed else False
        except Exception:
            LOGGER.exception("place analysis worker iteration failed")
            _STOP.wait(_ERROR_PAUSE_SECONDS)
            _WAKE.clear()
            continue
        if _STOP.is_set():
            break
        if not analyzed and not delivered:
            # 다음 작업이 들어오면 `_WAKE.set()`이 즉시 깨운다(폴링은 안전망).
            _WAKE.wait(_IDLE_POLL_SECONDS)
            _WAKE.clear()


def wake_worker() -> None:
    """새 작업·푸시 알림이 들어왔을 때 유휴 워커를 바로 깨운다."""
    _WAKE.set()


def start_worker() -> None:
    global _WORKER, _HEARTBEAT_THREAD
    if os.getenv("PINMAP_ANALYSIS_WORKER_ENABLED", "").lower() != "true":
        return
    with _WORKER_LOCK:
        if any(thread.is_alive() for thread in _WORKERS):
            return
        recover_running()
        _STOP.clear()
        _WORKERS.clear()
        count = worker_count()
        for index in range(count):
            name = "pinmap-analysis-worker" if index == 0 else f"pinmap-analysis-worker-{index + 1}"
            _WORKERS.append(threading.Thread(target=_worker, kwargs={"index": index}, name=name, daemon=True))
        _WORKER = _WORKERS[0]
        for thread in _WORKERS:
            thread.start()
        if _HEARTBEAT_THREAD is None or not _HEARTBEAT_THREAD.is_alive():
            _HEARTBEAT_THREAD = threading.Thread(
                target=_heartbeat_loop, name="pinmap-analysis-heartbeat", daemon=True,
            )
            _HEARTBEAT_THREAD.start()


def stop_worker() -> None:
    global _HEARTBEAT_THREAD
    _STOP.set()
    _WAKE.set()
    heartbeat, _HEARTBEAT_THREAD = _HEARTBEAT_THREAD, None
    if heartbeat is not None and heartbeat.is_alive():
        heartbeat.join(timeout=1.0)


def save(
    job_id: str, owner_id: str | None, data: dict[str, Any],
) -> tuple[dict[str, Any], bool, dict[str, Any]] | None:
    """분석 결과를 장소로 저장한다(작업 행, 장소, 저장 뒤 작업 행)."""
    saved = db.save_confirmed_analysis_place(job_id, owner_id, data)
    if saved:
        place, _created, _job = saved
        # 저장 직후 그 가게의 사진·메뉴·영업시간을 미리 받아 둔다(2026-12-13). 앱은 저장 응답을
        # 받자마자 저장된 카드의 사진을 부르므로, 응답 뒤 백그라운드로 채워 두면 다음 화면부터
        # 네이버를 기다리지 않는다(캐시 키는 저장된 행에서 만들므로 그대로 재사용된다).
        _warm_venue(dict(place), owner_id)
    return saved
