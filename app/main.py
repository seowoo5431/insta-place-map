"""FastAPI 앱: 장소 저장·조회·수정·삭제, 인스타 추출, 기분별 추천, 인증, 랭킹, 정적 UI."""

from __future__ import annotations

import asyncio
import base64
import binascii
import contextlib
import hashlib
import json
import logging
import os
import threading
import time
import uuid
from contextlib import asynccontextmanager
from contextvars import ContextVar
from datetime import date
from html import escape
from pathlib import Path
from typing import Annotated, Any
from urllib.parse import urlencode, urlsplit

from fastapi import BackgroundTasks, Depends, FastAPI, HTTPException, Query, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from fastapi.staticfiles import StaticFiles
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from . import __version__, auth, db, folder_page, invite_page, legal, privacy, share_page
from .http_retry import get_with_retry
from .models import (
    PARTY_THEMES,
    AdFreeVerifyRequest,
    AppleLoginRequest,
    AppOpenEventRequest,
    BatchCreateRequest,
    CaptureExtractRequest,
    CourseRecommendRequest,
    ExtractRequest,
    FeedbackCreate,
    FolderCreate,
    FolderPlaces,
    FolderUpdate,
    GoogleLoginRequest,
    GuestLinkRequest,
    GuestLoginRequest,
    KakaoLoginRequest,
    MapSymbolSave,
    MultiExtractRequest,
    NaverLoginRequest,
    NearbyEventsRequest,
    NicknameUpdate,
    OutboundEventRequest,
    PartyCreate,
    PartyJoinRequest,
    PartyPlaceCreate,
    PartyUpdate,
    PartyVoteRequest,
    PinCommentCreate,
    PinCommentReport,
    PinLikeRequest,
    PlaceAnalysisJobCreate,
    PlaceAnalysisJobRetry,
    PlaceCreate,
    PlaceIdsBulkRequest,
    PlaceIdsRequest,
    PlacePhotoCreate,
    PlaceShareCreate,
    PlaceUpdate,
    QuickLoginRequest,
    RankingSaveRequest,
    ReferralApplyRequest,
    RouteDirectionsRequest,
    RoutePlanRequest,
    SharedCollectionCreate,
    ShareExtensionRegistration,
    ShareInterestEventRequest,
    runnable_input,
)
from .services import (
    affiliate,
    ai_usage,
    analysis_push,
    app_store,
    billing,
    calendar_ics,
    capture,
    categories,
    content_filter,
    course_recommender,
    discovery,
    extractor,
    geo,
    geocode,
    map_links,
    menu_search,
    multi_place,
    naver_place,
    nearby_events,
    overseas,
    party_match,
    photo_thumbs,
    place_analysis_jobs,
    places_budget,
    play_store,
    public_venues,
    ranking_seed,
    recommender,
    route_directions,
    route_planner,
    share_cards,
    share_interest,
    tour_api,
    url_safety,
    venue_hours,
    venue_menus,
    venue_photos,
)
from .services.tags import normalize_tags, public_tags

STATIC_DIR = Path(__file__).resolve().parent / "static"
INDEX_FILE = STATIC_DIR / "index.html"

_bearer = HTTPBearer(
    auto_error=False,
    description="`POST /api/auth/apple|google|kakao|naver|guest` 에서 받은 access_token",
)

LOGGER = logging.getLogger(__name__)
# 보관 기한이 지난 분석 기록(링크·캡션·푸시 알림)을 지우는 주기(초). 기본 6시간.
ANALYSIS_CLEANUP_INTERVAL_SECONDS = max(
    60, int(os.getenv("PINMAP_ANALYSIS_CLEANUP_SECONDS", str(6 * 3600)))
)


def run_analysis_cleanup_once() -> int:
    """보관 기한이 지난 분석 기록을 한 번 정리한다(주기 작업·테스트 공용).

    진행 중(`queued`·`running`)인 작업과 사용자가 저장한 장소(핀)는 지우지 않는다.
    """
    return db.purge_stale_analysis_jobs()


def _analysis_cleanup_tick() -> int | None:
    """정리 한 번. 실패해도 예외 내용(링크·캡션)을 로그에 남기지 않고 None을 돌려준다."""
    try:
        return run_analysis_cleanup_once()
    except Exception:  # noqa: BLE001 - 정리 실패가 서버를 멈추지 않게 한다.
        LOGGER.warning("analysis retention cleanup failed; retrying next cycle")
        return None


async def _analysis_cleanup_once_offloaded() -> int | None:
    """정리 한 번을 **이벤트 루프 밖(작업 스레드)** 에서 돌린다.

    `db.purge_stale_analysis_jobs()`는 SQLite/DB 를 오래 집는 동기 함수다. 이벤트 루프에서
    그대로 부르면 정리가 끝날 때까지 지도·추출·health 를 비롯한 모든 요청이 멈춘다.
    """
    return await asyncio.to_thread(_analysis_cleanup_tick)


async def _analysis_cleanup_loop() -> None:
    """서버가 계속 켜져 있어도 보관 기한이 지난 기록을 주기적으로 지운다.

    시작할 때 한 번은 lifespan 이 정리하므로, 여기서는 주기마다 한 번씩(스레드에서) 지운다.
    정리 한 번이 실패해도 루프는 살아 다음 주기에 다시 시도한다.
    """
    while True:
        await asyncio.sleep(ANALYSIS_CLEANUP_INTERVAL_SECONDS)
        try:
            await _analysis_cleanup_once_offloaded()
        except asyncio.CancelledError:
            raise
        except Exception:  # noqa: BLE001 - 정리 루프가 죽으면 기한 지난 기록이 영원히 남는다.
            LOGGER.warning("analysis retention cleanup loop failed; retrying next cycle")


@asynccontextmanager
async def lifespan(_: FastAPI):
    auth.validate_config()
    privacy.install_access_log_filter()
    db.init_db()
    # 배포 직후, 코드가 고쳐지기 전에 남은 네이버 실패 기록(매칭 실패 등)을 지운다.
    # 지우지 않으면 이미 실패한 가게는 쿨다운(최대 6시간) 동안 새 코드로도 사진이 0이다.
    try:
        cleared = await asyncio.to_thread(db.venue_cache_clear_failures)
        if cleared:
            LOGGER.info("venue_cache_failures_cleared count=%s", cleared)
    except Exception:  # noqa: BLE001 - 캐시 정리 실패가 서버를 멈추지 않게 한다.
        LOGGER.warning("venue_cache failures cleanup failed")
    # 예전에 빈 메뉴로 담긴 캐시도 배포 직후 비운다. 그대로 두면 그 가게는 14일 동안 메뉴가
    # 비어 보인다(사진·영업시간 캐시는 남긴다).
    try:
        cleared_menus = await asyncio.to_thread(db.venue_cache_clear_empty_menus)
        if cleared_menus:
            LOGGER.info("venue_cache_empty_menus_cleared count=%s", cleared_menus)
    except Exception:  # noqa: BLE001 - 캐시 정리 실패가 서버를 멈추지 않게 한다
        LOGGER.warning("venue_cache empty menus cleanup failed")
    # 오래된 공유 시트 분석 작업(붙여넣은 글·URL·결과)은 보관 기한이 지나면 지운다.
    # 동기 함수라 **작업 스레드**에서 돌려 이벤트 루프를 붙잡지 않는다. 정리가 끝난 뒤에
    # 요청을 받기 시작하므로(같은 정리를 주기 작업과 겹쳐 돌리지 않는다) 시작 상태도 예측 가능하다.
    await _analysis_cleanup_once_offloaded()
    cleanup_task = asyncio.create_task(_analysis_cleanup_loop())
    # 운영에 Apple·Google 인앱결제 키가 있으면 광고 제거 영수증 검증기를 연결한다.
    app_store.install()
    play_store.install()
    place_analysis_jobs.start_worker()
    try:
        yield
    finally:
        cleanup_task.cancel()
        with contextlib.suppress(asyncio.CancelledError, Exception):
            await cleanup_task
        place_analysis_jobs.stop_worker()
        # 요청이 끝나면 커넥션 풀을 닫아 DB 쪽 유휴 연결을 남기지 않는다.
        db.close_pool()


# 요청 본문 상한(바이트). 사진 한 장은 최대 2MB(raw) → base64 약 2.67MB 이고, 앱은 캡처·배치를
# 한 번에 최대 10장(CAPTURE_MAX)까지 보낸다. 10 × 2.67MB ≈ 26.7MB 라 그 정상 최대 요청이
# 통과하도록 32MiB 로 둔다(모델 필드 상한 4,000,000자 × 10 = 40M자 보다 작다).
# 100MB 급 JSON 한두 건으로 512MB 인스턴스가 멎는 것을 막는다.
MAX_REQUEST_BODY_BYTES = 32 * 1024 * 1024

_PAYLOAD_TOO_LARGE_BODY = json.dumps(
    {"error": {"code": "payload_too_large", "message": "요청이 너무 커요."}}, ensure_ascii=False
).encode("utf-8")


def _request_content_length(scope: Scope) -> int | None:
    for key, value in scope.get("headers") or []:
        if key == b"content-length":
            try:
                return int(value)
            except ValueError:
                return None
    return None


async def _send_payload_too_large(send: Send) -> None:
    await send(
        {
            "type": "http.response.start",
            "status": 413,
            "headers": [
                (b"content-type", b"application/json; charset=utf-8"),
                (b"content-length", str(len(_PAYLOAD_TOO_LARGE_BODY)).encode("ascii")),
                (b"cache-control", b"no-store"),
            ],
        }
    )
    await send({"type": "http.response.body", "body": _PAYLOAD_TOO_LARGE_BODY, "more_body": False})


class RequestBodyLimitMiddleware:
    """요청 본문(Content-Length·청크 누적)이 상한을 넘으면 413 JSON 으로 끊는 ASGI 미들웨어.

    Starlette 내장 `max_body_size` 는 평문 413 을 돌려줘 API 오류 모양(`{"error": {...}}`)과
    다르므로, 상한 이하의 본문은 그대로 받아 앱에 넘기고 넘을 때만 여기서 답한다.
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or scope.get("method") not in {"POST", "PUT", "PATCH"}:
            await self.app(scope, receive, send)
            return
        limit = MAX_REQUEST_BODY_BYTES
        declared = _request_content_length(scope)
        if declared is not None and declared > limit:
            await _send_payload_too_large(send)
            return
        chunks: list[bytes] = []
        total = 0
        while True:
            message = await receive()
            if message["type"] == "http.disconnect":
                return
            chunk = message.get("body", b"")
            total += len(chunk)
            if total > limit:
                await _send_payload_too_large(send)
                return
            chunks.append(chunk)
            if not message.get("more_body", False):
                break
        body = b"".join(chunks)
        delivered = False

        async def replay_receive() -> Message:
            nonlocal delivered
            if not delivered:
                delivered = True
                return {"type": "http.request", "body": body, "more_body": False}
            return {"type": "http.disconnect"}

        await self.app(scope, replay_receive, send)


app = FastAPI(
    lifespan=lifespan,
    title="땅콩 API",
    version=__version__,
    description="인스타그램에서 본 맛집·카페를 땅콩에 담아 두고, 기분에 맞춰 다시 꺼내 보는 개인 지도 API",
)

# 본문 상한 미들웨어를 먼저 등록하고 CORS 를 바깥에 둬 413 응답에도 CORS 헤더가 붙게 한다.
app.add_middleware(RequestBodyLimitMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # MVP: 로컬/Expo 개발 클라이언트에서 바로 호출 가능하게
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


# --------------------------------------------------------------------------- #
# 인증 의존성
# --------------------------------------------------------------------------- #
def auth_context(
    request: Request,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)],
) -> auth.AuthContext:
    """Bearer 토큰을 읽어 요청 주체를 정한다.

    - 토큰이 없으면 `PINMAP_AUTH_REQUIRED=false`(기본)일 때 로컬 체험 범위로 동작한다.
    - 토큰이 있는데 만료·위조·삭제된 계정이면 항상 401.
    """
    token = credentials.credentials if credentials else None
    if token is None and request.headers.get("authorization"):
        # `Basic …` 처럼 다른 스킴이 오면 조용히 익명으로 처리하지 않고 형식을 알려 준다.
        raise api_error(401, "invalid_token", "Authorization 헤더는 `Bearer <token>` 형식이어야 해요.")
    return auth.authenticate(token)


def optional_auth_context(
    request: Request,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)],
) -> auth.AuthContext:
    """공개 엔드포인트용 인증 의존성.

    공유 링크(`/api/collections/{slug}`)는 **로그인 전에도 열려야** 한다. 토큰이 없거나
    만료·위조되어도 익명 범위로 계속 진행한다(개인화 정보만 빠진다).
    """
    try:
        return auth_context(request, credentials)
    except (auth.AuthError, HTTPException):
        return auth.AuthContext()


def require_user(ctx: auth.AuthContext) -> dict[str, Any]:
    if not ctx.user:
        raise api_error(401, "unauthorized", "로그인이 필요해요. 먼저 로그인해 주세요.")
    return ctx.user


# --------------------------------------------------------------------------- #
# 오류 형식 통일: {"error": {"code", "message"}}
# --------------------------------------------------------------------------- #
def api_error(status_code: int, code: str, message: str) -> HTTPException:
    return HTTPException(status_code=status_code, detail={"error": {"code": code, "message": message}})


@app.exception_handler(HTTPException)
async def _http_error_handler(request: Request, exc: HTTPException) -> JSONResponse:
    detail = exc.detail
    if isinstance(detail, dict) and "error" in detail:
        body = detail
    else:
        body = {"error": {"code": "http_error", "message": str(detail)}}
    return JSONResponse(status_code=exc.status_code, content=body, headers=getattr(exc, "headers", None))


@app.exception_handler(auth.AuthError)
async def _auth_error_handler(request: Request, exc: auth.AuthError) -> JSONResponse:
    return JSONResponse(
        status_code=exc.status_code,
        content={"error": {"code": exc.code, "message": exc.message}},
        headers={"WWW-Authenticate": "Bearer"},
    )


@app.exception_handler(db.DatabaseBusy)
async def _db_busy_handler(request: Request, exc: db.DatabaseBusy) -> JSONResponse:
    """커넥션 풀이 잠시 비었을 때: 500 대신 503 + Retry-After 로 알린다(새 연결을 더 열지 않는다)."""
    return JSONResponse(
        status_code=503,
        content={"error": {"code": "db_busy", "message": str(exc) or "잠시 뒤 다시 시도해 주세요."}},
        headers={"Retry-After": "2"},
    )


@app.exception_handler(billing.BillingError)
async def _billing_error_handler(request: Request, exc: billing.BillingError) -> JSONResponse:
    return JSONResponse(
        status_code=exc.status_code,
        content={"error": {"code": exc.code, "message": exc.message, **exc.extra}},
        headers={"Retry-After": str(exc.extra["retry_after_seconds"])} if exc.extra.get("retry_after_seconds") else None,
    )


@app.exception_handler(RequestValidationError)
async def _validation_error_handler(request: Request, exc: RequestValidationError) -> JSONResponse:
    errors = exc.errors()
    first = errors[0] if errors else {}
    field = ".".join(str(part) for part in first.get("loc", [])[1:]) or "요청"
    message = str(first.get("msg", "요청 형식이 올바르지 않습니다."))
    # ctx에는 ValueError 객체가 들어와 JSON 직렬화가 깨질 수 있어 직렬화 가능한 값만 남긴다.
    fields = [
        {"loc": [str(part) for part in err.get("loc", [])], "msg": str(err.get("msg", "")), "type": str(err.get("type", ""))}
        for err in errors
    ]
    return JSONResponse(
        status_code=422,
        content={"error": {"code": "invalid_request", "message": f"{field}: {message}", "fields": fields}},
    )


# 공개(발견·테마·취향 추천)에 나가도 되는 장소 필드만 모은 화이트리스트.
# 다른 사람의 메모·별점·방문 이력·붙여넣은 원문·사진은 여기에 없다(프라이버시 감사 2026-12-06).
PUBLIC_PLACE_FIELDS = (
    "id", "name", "region", "address", "category", "sub_category",
    "lat", "lng", "coord_accuracy", "station", "source_platform", "canonical_place_key",
    "is_sample", "created_at", "updated_at",
)


def public_summary(place: dict[str, Any]) -> str | None:
    """공개 카드의 한 줄 소개는 **가게 사실**로만 만든다(동네 + 업종).

    `summary` 는 붙여넣은 캡션에서 뽑은 문장("오늘 남자친구랑 …")이라 남에게 보여 주면
    안 된다. 공개 피드·테마·취향 추천에서는 이 중립 문장을 쓴다(2차 보안 점검 C4).
    """
    region = str(place.get("region") or "").strip()
    category = str(place.get("category") or "").strip()
    if region and category:
        return f"{region} · {category}"
    return region or category or None


def public_place_view(place: dict[str, Any]) -> dict[str, Any]:
    """발견·추천 카드용 **공개** 장소. 남의 개인 기록은 하나도 담지 않는다.

    `place_view`는 소유자 화면(내 지도·상세)에서 메모·별점·방문 기록·사진을 그대로 내보내므로
    공개 피드에는 쓰지 않는다. 여기서는 이름·주소·카테고리·요약·태그·좌표 같은
    "가게 정보"만 담고, 사진은 빈 목록으로 둔다(사진 id가 새면 픽셀까지 열렸다).
    """
    view: dict[str, Any] = {key: place.get(key) for key in PUBLIC_PLACE_FIELDS}
    # 개인 문장(summary)·자유 태그(tags)는 그대로 내보내지 않는다.
    view["summary"] = public_summary(place)
    view["tags"] = public_tags(place.get("tags"))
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


# 응답에 그대로 내보내지 않는 내부 컬럼(소유자·구글 사진 확인 상태). 필요하면 파생 필드로만 준다.
_PLACE_INTERNAL_COLUMNS = frozenset({"owner_id", "venue_photo_place_id", "venue_photo_checked_at"})


def place_view(
    place: dict[str, Any],
    photos: list[dict[str, Any]] | None = None,
    *,
    visit_photos: list[dict[str, Any]] | None = None,
    folder: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """응답에 UI가 바로 쓰는 파생 필드를 붙인다. `owner_id`는 절대 내보내지 않는다.

    `photos`를 넘기지 않으면 이 장소의 사진을 그때 읽어 붙인다(목록은 한 번에 묶어 넘긴다).
    `visit_photos`를 `[]`로 넘기면 방문 사진 조회를 건너뛴다(목록 N+1 방지).
    `folder`를 넘기면 지도 핀 색에 쓸 폴더 정보를 붙인다.
    """
    view = {key: value for key, value in place.items() if key not in _PLACE_INTERNAL_COLUMNS}
    view["menus"] = extractor.stored_post_menus(place)
    if not view["menus"]:
        public_menu = venue_menus.public_menu(place)
        if public_menu:
            view["menus"], view["menu_source"] = public_menu
    if place.get("source_url") == public_venues.SOURCES["care"] and place.get("lat") is not None and place.get("lng") is not None:
        verified = public_venues.find(place["name"], place["lat"], place["lng"])
        if verified and verified["address"] == place.get("address"):
            view["phone"] = public_venues.verified_phone(verified["phone"])
    view["has_coords"] = place.get("lat") is not None and place.get("lng") is not None
    view["coord_label"] = geocode.format_coord(place.get("lat"), place.get("lng"))
    # 길찾기 딥링크(카카오·네이버). 좌표가 없으면 None → 버튼을 숨긴다.
    view["route_links"] = map_links.route_links(place.get("name"), place.get("lat"), place.get("lng"))
    # 제휴 예약 링크. 설정이 없으면 None → 기존 source_url만 보여 준다.
    view["affiliate"] = affiliate.place_affiliate(place)
    # 음식·분위기 사진(핀맵 보완). 카드·상세에서 썸네일로 바로 보여 준다.
    # 사진과 방문 사진을 따로 묻으면 원격 DB 왕복이 두 번이라, 둘 다 없을 때는 **한 번에** 읽는다.
    if photos is None and visit_photos is None:
        attached_map, visits_map = db.photos_for_places_both([place["id"]])
        attached = attached_map.get(place["id"], [])
        visits = visits_map.get(place["id"], [])
    else:
        attached = photos if photos is not None else db.photos_for_places([place["id"]]).get(place["id"], [])
        visits = (
            visit_photos
            if visit_photos is not None
            else db.visit_photos_for_places([place["id"]]).get(place["id"], [])
        )
    view["photos"] = attached
    view["photo_count"] = len(attached)
    view["visit_photos"] = visits
    view["visit_photo_count"] = len(visits)
    # 매장 사진은 **네이버 플레이스만** 쓴다(2026-12-13). 예전에 확인해 둔 구글 지점 id
    # (`venue_photo_place_id`)로는 더 이상 사진 경로를 만들지 않는다. 네이버 사진은
    # `/api/places/{id}/venue-photos`(갤러리)·`/venue-photo`(한 장)로 받는다.
    view["venue_photo_path"] = None
    if folder:
        view["folder_id"] = folder.get("id")
        view["folder_title"] = folder.get("title")
        view["folder_color"] = folder.get("color")
    return view


def _folder_map(places: list[dict[str, Any]], owner_id: str | None) -> dict[str, dict[str, Any]]:
    """목록 응답에 붙일 장소별 대표 폴더(색)."""
    return db.folders_for_places([place["id"] for place in places], owner_id)


# --------------------------------------------------------------------------- #
# 상태/메타
# --------------------------------------------------------------------------- #
@app.get("/api/health")
def health(db_check: bool = Query(default=False, alias="db", description="저장 수·연결 모드까지 확인")) -> dict[str, Any]:
    """헬스체크. 기본은 **DB를 건드리지 않는다**(Docker HEALTHCHECK·Render 30초·5초 주기).

    예전에는 매 호출마다 `SELECT COUNT(*)`을 원격 DB로 보내 30초마다 접속을 하나씩 썼다.
    저장 수·연결 모드까지 보는 진단은 `?db=1` 로 요청한다(운영 점검·배포 확인용).
    """
    body: dict[str, Any] = {
        "status": "ok", "version": __version__, "db": db.backend_label(),
        "menu_catalog": venue_menus.catalog_status(),
        # 연결 풀 상태는 프로세스 안에서만 세므로 DB를 부르지 않는다(장애 때도 보인다).
        "db_pool": db.pool_status(),
    }
    if db_check:
        body["places"] = db.total_places()
        body["db_pool"] = db.pool_status()
    return body


@app.get("/api/meta")
def meta(ctx: Annotated[auth.AuthContext, Depends(auth_context)]) -> dict[str, Any]:
    return {
        "tags": extractor.TAG_VOCAB,
        "categories": db.CATEGORIES,
        "statuses": [
            {"key": "before", "label": "방문 전"},
            {"key": "visited", "label": "방문 완료"},
        ],
        "moods": recommender.mood_list(),
        "source_platforms": extractor.source_platform_list(),
        "geocode": geocode.provider_status(),
        "stats": db.stats(owner_id=ctx.owner_id),
        "auth": {"required": auth.auth_required(), "authenticated": ctx.authenticated},
        # 어떤 로그인 방식을 쓸 수 있는지(bool). 키 값 자체는 절대 내보내지 않는다.
        "auth_providers": auth.auth_provider_status(),
        "monetization": {
            "affiliate": affiliate.status(),
            "ad_free": billing.status(),
            "ai_quota": billing.quota_policy(),
        },
        "version": __version__,
    }


# --------------------------------------------------------------------------- #
# 인증
# --------------------------------------------------------------------------- #
def _login_result(user: dict[str, Any], **extra: Any) -> dict[str, Any]:
    """토큰 + 사용자. 초대 혜택·파티 참여 결과는 있을 때만 덧붙인다."""
    # 로그인하면서 이름·플랜이 바뀌었을 수 있다. 이 계정 토큰의 인증 캐시를 비운다.
    auth.invalidate_user_cache(user["id"])
    return {
        **auth.create_access_token(user["id"], provider=user["provider"]),
        "user": db.with_pass_benefits(user),
        **extra,
    }


def _welcome_extras(user: dict[str, Any], invite_code: str | None, party_code: str | None) -> dict[str, Any]:
    """1초 진입: 가입 직후 추천코드 적용·파티 참여를 조용히 해 본다.

    둘 다 실패해도 로그인은 그대로 성공한다(초대 링크가 상했어도 지도부터 열리게).
    """
    extras: dict[str, Any] = {}
    if invite_code:
        try:
            extras["referral"] = db.apply_referral(user["id"], invite_code)
        except db.ReferralError as exc:
            extras["referral"] = {"applied": False, "reason": exc.code, "message": exc.message}
    if party_code:
        party = db.get_party_by_code(party_code)
        if party is None:
            extras["party"] = {
                "joined": False,
                "reason": "party_not_found",
                "message": "초대 코드에 맞는 파티가 없어요.",
            }
        else:
            db.join_party(party["id"], user["id"], user.get("display_name"))
            extras["party"] = {
                "joined": True,
                "invite_code": party["invite_code"],
                "title": party["title"],
                "id": party["id"],
            }
    return extras


@app.get("/api/auth/config", tags=["auth"])
def login_config() -> dict[str, Any]:
    """로그인 전에도 모바일 앱이 인가에 필요한 공개 설정을 읽는다."""
    return {"providers": auth.auth_provider_status(), "client_ids": auth.public_oauth_client_ids()}


def _remember_apple_token(user: dict[str, Any], authorization_code: str | None) -> None:
    """앱이 준 authorizationCode 를 refresh_token 으로 바꿔 보관한다(실패해도 로그인은 성공)."""
    code = (authorization_code or "").strip()
    if not code or user.get("provider") != "apple" or not auth.apple_server_configured():
        return
    try:
        with db.without_request_connection():
            token = auth.exchange_apple_authorization_code(code)
    except Exception:  # noqa: BLE001 - 부가 기능이라 로그인·앱 이용을 막지 않는다.
        return
    db.set_apple_refresh_token(user["id"], token)


@app.post("/api/auth/apple", tags=["auth"])
def login_apple(payload: AppleLoginRequest) -> dict[str, Any]:
    """Sign in with Apple. identity_token을 검증하고 자체 액세스 토큰을 준다.

    `authorization_code`가 함께 오고 서버에 Apple 키(팀·키 id·.p8)가 있으면 refresh_token을
    교환해 보관한다. 계정 삭제(5.1.1(v)) 때 `/auth/revoke`로 Apple 연결을 해제하는 데 쓴다.
    """
    claims = auth.verify_apple_identity_token(payload.identity_token)
    user = db.upsert_user(
        "apple",
        str(claims["sub"]),
        email=payload.email or claims.get("email"),
        display_name=payload.display_name or claims.get("name"),
    )
    _remember_apple_token(user, payload.authorization_code)
    return _login_result(user)


@app.post("/api/auth/google", tags=["auth"])
def login_google(payload: GoogleLoginRequest) -> dict[str, Any]:
    """구글 ID 토큰을 검증하고 앱 토큰을 발급한다."""
    token = payload.id_token
    if token is None:
        token = auth.exchange_google_code(payload.code or "", payload.redirect_uri or "", payload.code_verifier)
    claims = auth.verify_google_identity_token(token)
    user = db.upsert_user(
        "google",
        str(claims["sub"]),
        email=payload.email or claims.get("email"),
        display_name=payload.display_name or claims.get("name"),
    )
    return _login_result(user)


@app.post("/api/auth/kakao", tags=["auth"])
def login_kakao(payload: KakaoLoginRequest) -> dict[str, Any]:
    """카카오 로그인. 인가 코드(또는 액세스 토큰)를 카카오 API로 확인하고 앱 토큰을 준다."""
    claims = auth.resolve_kakao_identity(
        code=payload.code, redirect_uri=payload.redirect_uri, access_token=payload.access_token
    )
    user = db.upsert_user(
        "kakao",
        claims["sub"],
        email=payload.email or claims.get("email"),
        display_name=payload.display_name or claims.get("name"),
    )
    return _login_result(user)


@app.post("/api/auth/naver", tags=["auth"])
def login_naver(payload: NaverLoginRequest) -> dict[str, Any]:
    """네이버 로그인. 인가 코드(또는 액세스 토큰)를 네이버 API로 확인하고 앱 토큰을 준다."""
    claims = auth.resolve_naver_identity(
        code=payload.code,
        state=payload.state,
        redirect_uri=payload.redirect_uri,
        access_token=payload.access_token,
    )
    user = db.upsert_user(
        "naver",
        claims["sub"],
        email=payload.email or claims.get("email"),
        display_name=payload.display_name or claims.get("name"),
    )
    return _login_result(user)


@app.post("/api/auth/guest", tags=["auth"])
def login_guest(payload: GuestLoginRequest | None = None) -> dict[str, Any]:
    """로그인 없이 앱을 둘러보는 게스트 계정. 기기당 한 번만 만들면 토큰을 보관해 쓴다.

    초대 링크에서 왔다면 `invite_code`·`party_code`를 함께 보내
    1초 만에 추천 혜택과 파티까지 이어진다.
    """
    if not auth.guest_login_allowed():
        raise api_error(403, "guest_login_disabled", "게스트 로그인이 꺼져 있어요. 로그인해 주세요.")
    # 계정을 계속 찍어내 AI 무료 한도를 새로 받는 일을 IP 기준으로 막는다(3차 점검 #5).
    _limit_guest_login()
    display_name = (payload.display_name if payload else None) or "게스트"
    user = db.upsert_user("guest", f"g_{uuid.uuid4().hex}", display_name=display_name)
    db.ensure_referral_code(user["id"])
    extras = _welcome_extras(
        user, payload.invite_code if payload else None, payload.party_code if payload else None
    )
    return _login_result(user, **extras)


@app.post("/api/auth/quick", tags=["auth"])
def quick_login(payload: QuickLoginRequest) -> dict[str, Any]:
    """1초 진입: 한 번의 인증으로 계정·토큰·초대 혜택·파티 참여를 한 번에 끝낸다.

    닉네임·약관 화면을 따로 두지 않는다. 인증이 끝나면 바로 `user`와 토큰을 주고,
    `invite_code`·`party_code`가 있으면 추천 혜택과 파티 참여를 뒤이어 처리한다.
    """
    if payload.provider in ("apple", "google") and len((payload.identity_token or payload.id_token or "").strip()) < 10:
        raise api_error(422, "invalid_request", "로그인 토큰이 필요해요. 다시 시도해 주세요.")
    if payload.provider in ("kakao", "naver") and not (
        (payload.code or "").strip() or (payload.access_token or "").strip()
    ):
        raise api_error(422, "invalid_request", "로그인 인가 코드가 필요해요. 다시 시도해 주세요.")
    if payload.provider == "guest":
        result = login_guest(GuestLoginRequest(display_name=payload.display_name))
    elif payload.provider == "apple":
        result = login_apple(
            AppleLoginRequest(
                identity_token=payload.identity_token or "",
                authorization_code=payload.authorization_code,
                display_name=payload.display_name,
                email=payload.email,
            )
        )
    elif payload.provider == "google":
        result = login_google(
            GoogleLoginRequest(
                id_token=payload.id_token or "",
                display_name=payload.display_name,
                email=payload.email,
            )
        )
    elif payload.provider == "kakao":
        result = login_kakao(
            KakaoLoginRequest(
                code=payload.code,
                redirect_uri=payload.redirect_uri,
                access_token=payload.access_token,
                display_name=payload.display_name,
                email=payload.email,
            )
        )
    else:
        result = login_naver(
            NaverLoginRequest(
                code=payload.code,
                state=payload.state,
                redirect_uri=payload.redirect_uri,
                access_token=payload.access_token,
                display_name=payload.display_name,
                email=payload.email,
            )
        )
    user = result["user"]
    return {**result, **_welcome_extras(user, payload.invite_code, payload.party_code)}


@app.get("/api/auth/{provider}/callback", tags=["auth"])
def auth_callback(provider: str, request: Request) -> RedirectResponse:
    if provider not in {"kakao", "naver", "google"}:
        raise api_error(404, "unknown_provider", "지원하지 않는 로그인 제공자예요.")
    query = request.url.query
    code = request.query_params.get("code")
    if provider == "google" and code and "error" not in request.query_params:
        # 콘솔에 등록한 주소와 정확히 같아야 한다. Render 는 RENDER_EXTERNAL_URL 을 주므로
        # 프록시 뒤에서도 https 주소가 나온다(테스트·로컬은 request.base_url).
        public_base = (
            os.environ.get("PINMAP_PUBLIC_BASE_URL")
            or os.environ.get("RENDER_EXTERNAL_URL")
            or str(request.base_url)
        ).rstrip("/")
        redirect_uri = (os.environ.get("GOOGLE_REDIRECT_URI") or "").strip()
        if not redirect_uri:
            redirect_uri = f"{public_base}/api/auth/google/callback"
        try:
            token = auth.exchange_google_code(code, redirect_uri)
            params = {"id_token": token}
        except auth.AuthError as error:
            params = {"error": error.code, "error_description": error.message}
        state = request.query_params.get("state")
        if state is not None:
            params["state"] = state
        query = urlencode(params)
    target = f"pinmap://auth/{provider}" + (f"?{query}" if query else "")
    return RedirectResponse(target, status_code=302, headers={"Cache-Control": "no-store"})


@app.get("/api/auth/me", tags=["auth"])
def get_me(ctx: Annotated[auth.AuthContext, Depends(auth_context)]) -> dict[str, Any]:
    user = require_user(ctx)
    # 추천 패스 만료값은 인증 단계에서 이미 한 번 읽었다(ctx.referral_reward_until).
    # 예전에는 `with_pass_benefits`와 `ai_quota`가 이 컬럼을 각각 다시 조회해 원격 DB
    # 왕복이 두 번 붙었다(요청당 접속 5회 → 3회).
    internal = {**user, "referral_reward_until": ctx.referral_reward_until}
    view = db.with_pass_benefits(internal)
    if view is not None:
        # 내부 계산용 값은 응답에 내보내지 않는다.
        view.pop("referral_reward_until", None)
    # 통계와 오늘 AI 사용량은 한 문장으로 읽는다(왕복 2 → 1).
    stats_view, usage = db.me_overview(ctx.owner_id, db.ai_usage_day())
    return {
        "user": view,
        "stats": stats_view,
        "ai_quota": billing.ai_quota(internal, usage=usage),
    }


@app.patch("/api/auth/me/nickname", tags=["auth"])
def update_my_nickname(
    payload: NicknameUpdate,
    ctx: Annotated[auth.AuthContext, Depends(auth_context)],
) -> dict[str, str]:
    user = require_user(ctx)
    if not db.set_user_nickname(user["id"], payload.nickname):
        raise api_error(401, "unauthorized", "로그인이 필요해요. 다시 로그인해 주세요.")
    return {"nickname": payload.nickname}


def _revoke_apple_before_delete(user: dict[str, Any]) -> dict[str, Any]:
    """Apple 계정이면 보관한 refresh_token을 회수한다. 실패해도 삭제는 계속한다.

    `apple_revoked`=Apple 쪽 연결이 실제로 해제됐는지, `apple_revoke_skipped`=회수할 토큰이나
    서버 키가 없어 건너뛰었는지다. 앱은 이 값으로 안내 문구만 다르게 보여 준다.
    """
    if user.get("provider") != "apple":
        return {"apple_revoked": False, "apple_revoke_skipped": True}
    token = db.apple_refresh_token(user["id"])
    if not token or not auth.apple_server_configured():
        return {"apple_revoked": False, "apple_revoke_skipped": True}
    try:
        with db.without_request_connection():
            revoked = auth.revoke_apple_token(token)
    except Exception:  # noqa: BLE001 - 회수 실패로 삭제를 막지 않는다(요청 자체는 200).
        return {"apple_revoked": False, "apple_revoke_skipped": False}
    db.clear_apple_refresh_token(user["id"])
    return {"apple_revoked": bool(revoked), "apple_revoke_skipped": False}


@app.delete("/api/auth/me", tags=["auth"])
def delete_account(ctx: Annotated[auth.AuthContext, Depends(auth_context)]) -> dict[str, Any]:
    """계정 삭제(App Store 심사 필수). 계정과 그 계정이 저장한 장소를 함께 지운다.

    Apple 계정이면 저장해 둔 refresh_token을 Apple `/auth/revoke`로 회수해 로그인 연결도 끝낸다
    (App Store 5.1.1(v)). 키 설정이 없거나 교환하지 못한 경우에도 삭제는 그대로 성공한다.
    """
    user = require_user(ctx)
    apple = _revoke_apple_before_delete(user)
    deleted = db.delete_user(user["id"])
    # 삭제한 계정의 토큰이 인증 캐시(15초)에 남아 있지 않게 즉시 비운다(삭제 뒤 바로 401).
    auth.invalidate_user_cache(user["id"])
    return {"deleted": True, "user_id": user["id"], **apple, **deleted}


# --------------------------------------------------------------------------- #
# 게스트 → 로그인 계정 이어가기 (데이터 이관)
# --------------------------------------------------------------------------- #
def _account_from_link(payload: GuestLinkRequest) -> dict[str, Any]:
    """이어갈 새 계정 자격 증명을 기존 로그인 경로로 검증하고 그 사용자를 돌려준다."""
    if payload.provider == "apple":
        return login_apple(
            AppleLoginRequest(
                identity_token=payload.identity_token or "",
                authorization_code=payload.authorization_code,
                display_name=payload.display_name,
                email=payload.email,
            )
        )["user"]
    if payload.provider == "google":
        return login_google(
            GoogleLoginRequest(
                id_token=payload.id_token or payload.identity_token,
                code=payload.code,
                redirect_uri=payload.redirect_uri,
                display_name=payload.display_name,
                email=payload.email,
            )
        )["user"]
    if payload.provider == "kakao":
        return login_kakao(
            KakaoLoginRequest(
                code=payload.code,
                redirect_uri=payload.redirect_uri,
                access_token=payload.access_token,
                display_name=payload.display_name,
                email=payload.email,
            )
        )["user"]
    return login_naver(
        NaverLoginRequest(
            code=payload.code,
            state=payload.state,
            redirect_uri=payload.redirect_uri,
            access_token=payload.access_token,
            display_name=payload.display_name,
            email=payload.email,
        )
    )["user"]


@app.post("/api/auth/link", tags=["auth"])
def link_guest_account(
    payload: GuestLinkRequest,
    ctx: Annotated[auth.AuthContext, Depends(optional_auth_context)],
) -> dict[str, Any]:
    """게스트로 저장한 장소·폴더·사진·메모·코멘트·파티를 새 로그인 계정으로 옮긴다.

    - 게스트 신원: `Authorization: Bearer <게스트 토큰>`(앱의 현재 세션) 또는 본문 `guest_token`.
    - 새 계정은 이 요청에서 처음 만들어져도 된다(1초 로그인과 같은 검증).
    - 이미 있는 가게는 기록을 합치고, 폴더·파티·코멘트는 소유자만 바꾼다.
    - 성공하면 새 계정의 액세스 토큰을 준다(앱은 이것으로 세션을 바꾼다).
    """
    guest_id = ctx.owner_id
    if not guest_id and payload.guest_token:
        try:
            guest_id = str(auth.decode_access_token(payload.guest_token)["sub"])
        except auth.AuthError as exc:
            raise api_error(401, exc.code, exc.message) from exc
    if not guest_id:
        raise api_error(401, "unauthorized", "게스트 로그인 상태에서만 장소를 이어갈 수 있어요.")
    guest = db.get_user(guest_id)
    if guest is None or guest.get("provider") != "guest":
        raise api_error(400, "not_guest", "게스트 계정에서만 저장한 장소를 이어갈 수 있어요.")
    with db.without_request_connection():
        target = _account_from_link(payload)
    if target["id"] == guest_id or target.get("provider") == "guest":
        raise api_error(400, "invalid_link", "이어갈 계정을 확인하지 못했어요.")
    try:
        linked = db.link_guest_account(guest_id, target["id"])
    except db.GuestLinkError as exc:
        raise api_error(400, exc.code, exc.message) from exc
    fresh = db.get_user(target["id"]) or target
    return {**_login_result(fresh), "linked": linked, "guest_user_id": guest_id}


# --------------------------------------------------------------------------- #
# Apple 서버 알림(S2S): 연결 해제·계정 삭제
# --------------------------------------------------------------------------- #
@app.post("/api/auth/apple/notifications", tags=["auth"])
def apple_account_notifications(payload: dict[str, Any]) -> dict[str, Any]:
    """Apple이 보내는 서버 알림(JWS). `credential-revoked`면 보관한 토큰을 지운다.

    서명·iss·aud를 확인한 뒤 처리한다(확인 실패는 400). 모르는 계정·이벤트도 200으로 답해
    Apple이 같은 알림을 반복해서 보내지 않게 한다.
    """
    signed = payload.get("payload")
    if not isinstance(signed, str) or not signed.strip():
        raise api_error(400, "invalid_request", "Apple 알림 본문(payload)이 없어요.")
    try:
        events = auth.verify_apple_notification(signed)
    except auth.AuthError as exc:
        raise api_error(exc.status_code, exc.code, exc.message) from exc
    event_type = str(events.get("type") or "")
    sub = str(events.get("sub") or "")
    user_id = db.user_id_by_apple_sub(sub) if sub else None
    handled = False
    if user_id and event_type == "credential-revoked":
        db.clear_apple_refresh_token(user_id)
        handled = True
    elif user_id and event_type == "account-deleted":
        # Apple 쪽에서 계정을 지운 경우: 앱 데이터도 함께 정리한다(다시 로그인할 수 없다).
        db.delete_user(user_id)
        handled = True
    return {"received": True, "type": event_type or None, "handled": handled}


# --------------------------------------------------------------------------- #
# 장소 CRUD (소유자 범위)
# --------------------------------------------------------------------------- #
def _parse_bbox(raw: str | None) -> tuple[float, float, float, float] | None:
    """`서,남,동,북`(경도·위도) 문자열 → `(남, 서, 북, 동)`. 값이 없으면 None."""
    text = (raw or "").strip()
    if not text:
        return None
    try:
        parts = [float(value) for value in text.split(",")]
    except ValueError:
        raise api_error(400, "invalid_bbox", "지도 영역(bbox)을 읽지 못했어요.") from None
    if len(parts) != 4:
        raise api_error(400, "invalid_bbox", "지도 영역은 서,남,동,북 네 숫자로 보내 주세요.")
    west, south, east, north = parts
    if not (-180 <= west <= 180 and -180 <= east <= 180 and -90 <= south <= 90 and -90 <= north <= 90):
        raise api_error(400, "invalid_bbox", "지도 영역 좌표가 범위를 벗어났어요.")
    if west >= east or south >= north:
        raise api_error(400, "invalid_bbox", "지도 영역의 남서·북동 모서리를 확인해 주세요.")
    return south, west, north, east


def _region_label(items: list[dict[str, Any]]) -> str | None:
    """지금 보이는 장소들의 가장 흔한 동네 이름("성수동"). 없으면 None."""
    counts: dict[str, int] = {}
    for item in items:
        region = (item.get("region") or "").strip()
        if region:
            counts[region] = counts.get(region, 0) + 1
    if not counts:
        return None
    return max(counts.items(), key=lambda pair: (pair[1], pair[0]))[0]


@app.get("/api/places")
def list_places(
    background: BackgroundTasks,
    ctx: Annotated[auth.AuthContext, Depends(auth_context)],
    tag: str | None = Query(default=None),
    status: str | None = Query(default=None),
    category: str | None = Query(default=None),
    sub_category: str | None = Query(default=None, max_length=40, description="세부 업종(베이커리·브런치 등)"),
    region: str | None = Query(default=None, max_length=40, description="동네(성수동 등)"),
    q: str | None = Query(default=None),
    sort: str = Query(default="recent", pattern="^(recent|rating|name|near)$"),
    limit: int = Query(default=200, ge=1, le=500),
    offset: int | None = Query(default=None, ge=0, le=2_147_483_647),
    lat: float | None = Query(default=None, ge=-90, le=90, description="가까운 순 정렬 기준 위도"),
    lng: float | None = Query(default=None, ge=-180, le=180, description="가까운 순 정렬 기준 경도"),
    bbox: str | None = Query(
        default=None,
        max_length=80,
        description="지도 보이는 영역 `서,남,동,북`(경도·위도). 이 지역 재검색(#6)",
    ),
    count_only: bool = Query(default=False, description="개수만(지도 배지). items 는 빈 배열"),
    max_price: int | None = Query(
        default=None, ge=0, le=1_000_000, description="메뉴 가격 상한(원). 예: 10000 → 1만원 이하 메뉴가 있는 곳"
    ),
    price_filter: str | None = Query(
        default=None, max_length=20, description="가격 칩 키(under_5000·under_10000·under_20000·under_30000)"
    ),
    menu_only: bool = Query(default=False, description="`q`가 메뉴 이름에 걸린 곳만(메뉴 검색, #55)"),
) -> dict[str, Any]:
    """내 장소 목록. `q`는 이름·동네·주소·메모·AI 요약·태그·원본 링크·세부 업종을 한 번에 찾는다.

    - `sort=near`이면 `lat`·`lng`(현재 위치 또는 지도 중심)에서 가까운 순으로 정렬하고
      각 항목에 `distance_m`·`distance_label`을 붙인다. 좌표는 계산에만 쓰고 저장·에코하지 않는다.
    - `region`·`sub_category`는 칩 필터(#45), `bbox`는 "이 지역 재검색"(#6)에 쓴다.
    - `matched`는 페이지와 무관한 전체 개수다(지도 배지 "성수동 12곳"). `region_label`은
      bbox 안 장소들의 가장 흔한 동네다.
    - `offset` 을 보내면 페이지 단위로 나눠 주고 `next_offset` 을 함께 준다(앱은 null 이 될 때까지
      이어 받아 지도에 저장한 곳을 끝까지 그린다).
    """
    bounds = _parse_bbox(bbox)
    filters = {
        "tag": tag, "status": status, "category": category, "sub_category": sub_category,
        "region": region, "q": q, "sort": sort,
    }
    base = dict(
        tag=tag, status=status, category=category, sub_category=sub_category,
        region=region, q=q, owner_id=ctx.owner_id, bbox=bounds,
    )
    # 메뉴·가격 필터(#55): 메뉴 가격은 JSON 안에 있어 SQL 로 거르지 않고 파이썬에서 거른다.
    chip_max, chip_min, price_label = menu_search.resolve_price_filter(price_filter)
    price_max = max_price if max_price is not None else chip_max
    price_min = chip_min
    price_active = price_max is not None or price_min is not None
    if price_label:
        filters["price"] = price_label
    # `matched`(페이지와 무관한 전체 개수)는 지도 배지·필터·페이지 이동에만 쓴다. 홈 기본 목록처럼
    # 필요 없는 화면에서는 세지 않는다(요청당 원격 DB 조회 1회 절약). 앱은 `matched`가 없으면
    # `total`로 대체한다(mobile/src/hooks/usePlaces.ts).
    # 가격·메뉴 필터는 파이썬에서 거르므로 그 결과 길이가 곧 `matched`다(COUNT 조회를 겹쳐 하지 않는다).
    filtering_in_python = price_active or menu_only
    needs_matched = bool(
        count_only
        or offset is not None
        or bounds is not None
        or limit < 200
        or any((tag, status, category, sub_category, region, q))
    )
    # DB 목록 자체에 필요한 개수는 세지 않고, 목록을 읽을 때 같은 문장에서 함께 센다(왕복 2 → 1).
    matched = db.count_places(**base) if (count_only and not filtering_in_python) else None
    filtered_items: list[dict[str, Any]] | None = None
    if filtering_in_python:
        filtered_items = db.list_places(**base, sort="recent", limit=None)
        if price_active:
            filtered_items = menu_search.filter_places(
                filtered_items, max_price=price_max, min_price_value=price_min
            )
        if menu_only and q:
            filtered_items = [item for item in filtered_items if menu_search.matching_menus(item, q, limit=1)]
        matched = len(filtered_items)

    region_label: str | None = None

    if count_only:
        if bounds is not None:
            sample = db.list_places(**base, sort="recent", limit=80)
            region_label = _region_label(sample)
        result: dict[str, Any] = {
            "items": [], "total": 0, "matched": matched, "region_label": region_label, "filters": filters,
        }
        if offset is not None:
            result["next_offset"] = None
        return result

    start = offset or 0
    if filtered_items is not None:
        # 가격·메뉴 필터가 걸린 목록: 정렬은 파이썬에서, 페이지는 여기서 자른다.
        ordered_items = list(filtered_items)
        if sort == "near":
            if lat is None or lng is None:
                raise api_error(400, "no_location", "가까운 순으로 보려면 현재 위치나 지도 중심 좌표가 필요해요.")
            measured = [
                (geo.distance_meters(lat, lng, item["lat"], item["lng"]), item)
                for item in ordered_items
                if item.get("lat") is not None and item.get("lng") is not None
            ]
            measured.sort(key=lambda pair: pair[0])
            without = [item for item in ordered_items if item.get("lat") is None or item.get("lng") is None]
            ordered_items = [pair[1] for pair in measured] + without
            distances = {item["id"]: distance for distance, item in measured}
        elif sort == "name":
            ordered_items.sort(key=lambda item: str(item.get("name") or "").lower())
            distances = {}
        elif sort == "rating":
            ordered_items.sort(key=lambda item: (-int(item.get("rating") or 0), str(item.get("created_at") or "")))
            distances = {}
        else:
            ordered_items.sort(key=lambda item: str(item.get("created_at") or ""), reverse=True)
            distances = {}
        page = ordered_items[start:start + limit]
        photos = db.photos_for_places([item["id"] for item in page])
        folders = _folder_map(page, ctx.owner_id)
        views = []
        for item in page:
            view = place_view(item, photos.get(item["id"], []), visit_photos=[], folder=folders.get(item["id"]))
            if q:
                view["menu_matches"] = menu_search.matching_menus(item, q)
            distance = distances.get(item["id"])
            view["distance_m"] = int(round(distance)) if distance is not None else None
            view["distance_label"] = geo.distance_label(distance) if distance is not None else None
            view["menu_min_price"] = menu_search.min_price(item)
            view["menu_min_price_label"] = menu_search.format_price(view["menu_min_price"])
            views.append(view)
        if bounds is not None:
            region_label = _region_label(page)
        result = {
            "items": views, "total": len(views), "matched": matched,
            "region_label": region_label, "filters": filters,
        }
        if offset is not None:
            result["next_offset"] = start + limit if len(ordered_items) > start + limit else None
        _schedule_naver_prefetch(background, page, ctx.owner_id)
        return result

    if sort == "near":
        if lat is None or lng is None:
            raise api_error(
                400, "no_location", "가까운 순으로 보려면 현재 위치나 지도 중심 좌표가 필요해요."
            )
        # 정렬은 파이썬에서 한다(좌표가 없는 곳은 맨 뒤).
        start = offset or 0
        if needs_matched:
            items, counted = db.list_places_with_count(
                **base, sort="recent",
                limit=None if offset is not None else 500,
            )
            matched = counted if counted is not None else db.count_places(**base)
        else:
            items = db.list_places(
                **base, sort="recent",
                limit=None if offset is not None else 500,
            )
        measured = [
            (geo.distance_meters(lat, lng, item["lat"], item["lng"]), item)
            for item in items
            if item.get("lat") is not None and item.get("lng") is not None
        ]
        measured.sort(key=lambda pair: pair[0])
        without = [item for item in items if item.get("lat") is None or item.get("lng") is None]
        ordered = [pair[1] for pair in measured] + without
        distances = {item["id"]: distance for distance, item in measured}
        items = ordered[start:start + limit]
        photos = db.photos_for_places([item["id"] for item in items])
        folders = _folder_map(items, ctx.owner_id)
        views = []
        for item in items:
            view = place_view(item, photos.get(item["id"], []), visit_photos=[], folder=folders.get(item["id"]))
            distance = distances.get(item["id"])
            view["distance_m"] = int(round(distance)) if distance is not None else None
            view["distance_label"] = geo.distance_label(distance) if distance is not None else None
            views.append(view)
        if bounds is not None:
            region_label = _region_label(items)
        result = {
            "items": views, "total": len(views), "matched": matched,
            "region_label": region_label, "filters": filters,
        }
        if offset is not None:
            result["next_offset"] = start + limit if len(ordered) > start + limit else None
        _schedule_naver_prefetch(background, items, ctx.owner_id)
        return result

    start = offset or 0
    page_limit = limit + 1 if offset is not None else limit
    if needs_matched:
        # 목록과 전체 개수를 한 번의 왕복으로 읽는다(COUNT(*) OVER()).
        items, counted = db.list_places_with_count(**base, sort=sort, limit=page_limit, offset=start)
        matched = counted if counted is not None else db.count_places(**base)
    else:
        items = db.list_places(**base, sort=sort, limit=page_limit, offset=start)
    more = len(items) > limit
    items = items[:limit]
    photos = db.photos_for_places([item["id"] for item in items])
    folders = _folder_map(items, ctx.owner_id)
    if bounds is not None:
        region_label = _region_label(items)
    views = []
    for item in items:
        view = place_view(item, photos.get(item["id"], []), visit_photos=[], folder=folders.get(item["id"]))
        if q:
            # 메뉴 검색(#55): 어떤 메뉴가 걸렸는지 함께 돌려줘 카드에서 강조한다.
            view["menu_matches"] = menu_search.matching_menus(item, q)
        views.append(view)
    result = {
        "items": views,
        "total": len(items),
        "matched": matched,
        "region_label": region_label,
        "filters": filters,
    }
    if offset is not None:
        result["next_offset"] = start + limit if more else None
    _schedule_naver_prefetch(background, items, ctx.owner_id)
    return result


# --------------------------------------------------------------------------- #
# 장소 후보 검색 (카카오·네이버·Nominatim·오프라인 사전)
# --------------------------------------------------------------------------- #
RATE_LIMIT_DEFAULT = 20
# 버킷별 사용자 한도(분당). #56: 검색은 5회에서 20회로 올려 정상적인 검색을 막지 않는다.
# 사진·영업시간처럼 한 화면에서 여러 번 부르는 조회는 넉넉히, 외부 추출은 조금 빡빡하게 둔다.
RATE_LIMIT_PER_BUCKET = {
    "place_search": 20,
    "web_clone": 6,
    "nearby_events": 10,
    "venue_photo": 60,
    "venue_menu": 30,
    "venue_hours": 30,
    "venue_hours_batch": 20,
    # 네이버 플레이스 가게 자료(사진·메뉴·영업시간)는 캐시 미스일 때만 센다.
    "venue_naver": 30,
    "multi_extract": 5,
    # 사용자가 준 링크를 서버가 대신 여는 경로(SSRF·자원 고갈 방지, 2차 보안 점검 C1).
    "place_extract": 10,
    "analysis_job": 10,
    # 캡처 10장 배치(3차 B). 한 장이 아니라 '배치'를 센다. 한 배치는 비전 읽기 5병렬로
    # 16초 안팎(최악 80초)이라 정상 사용자는 1분에 3~4회를 넘기기 어렵다. 재시도·두 기기
    # 사용을 감안해 2~3배 여유를 둔 10회/분 — 링크 분석(`place_extract`)과 같은 값이다.
    "extract_captures": 10,
    # 공개 지도에 남기는 반응(링크만 아는 비로그인 사용자도 쓸 수 있다). 양적 스팸을 막는다.
    "pin_like": 30,
    "pin_comment": 5,
    # 앱 '의견 보내기'. 연달아 누르는 스팸만 막고 정상 사용은 넉넉히 둔다.
    "feedback": 10,
}
# 외부 API 보호용 서버 전체 한도. 사용자별 한도와 별도 버킷이라 여러 사용자가 정상적으로
# 쓰는 시간에도 한 사람이 키를 고갈시키는 일만 막는다(사용자별 값의 40배, 최소 120).
RATE_LIMIT_GLOBAL_MIN = 120
RATE_LIMIT_LABELS = {
    "place_search": "장소 검색",
    "web_clone": "웹에서 담기",
    "nearby_events": "주변 행사",
    "venue_hours_batch": "영업시간 조회",
    "venue_photo": "매장 사진",
    "venue_menu": "메뉴 조회",
    "venue_hours": "영업시간 조회",
    "venue_naver": "가게 정보 조회",
    "multi_extract": "여러 장소 찾기",
    "place_extract": "링크 분석",
    "analysis_job": "링크 분석",
    "extract_captures": "캡처로 담기",
    "pin_like": "좋아요",
    "pin_comment": "코멘트",
    "feedback": "의견 보내기",
}
_rate_events: dict[str, list[float]] = {}
# 요청 하나의 클라이언트 IP. 미인증 요청의 한도 키로만 쓴다(로그·응답에는 남기지 않는다).
_request_ip: ContextVar[str] = ContextVar("request_ip", default="")


@app.middleware("http")
async def _request_scoped_db(request: Request, call_next: Any) -> Any:
    """한 HTTP 요청의 DB 사용을 커넥션 하나로 묶는다(2차 속도 개선).

    요청마다 `get_conn()` 이 풀 체크아웃·커밋·반납을 되풀이하던 것을, 첫 사용에서 한 번만
    빌리고 요청이 끝날 때 한 번만 반납한다. DB를 안 쓰는 요청(`/api/health`·정적 파일)은
    연결을 아예 열지 않는다. 요청 밖(백그라운드 워커·lifespan·테스트)은 기존처럼 독립 연결이다.
    """
    token = db.open_request_scope()
    failed = False
    try:
        response = await call_next(request)
    except BaseException:
        failed = True
        raise
    finally:
        db.close_request_scope(token, failed=failed)
    return response


@app.middleware("http")
async def _remember_client_ip(request: Request, call_next: Any) -> Any:
    """프록시 뒤(Render)에서도 실제 클라이언트 IP를 레이트리밋 키로 쓸 수 있게 기억한다."""
    forwarded = (request.headers.get("x-forwarded-for") or "").split(",")[0].strip()
    fallback = request.client.host if request.client else ""
    token = _request_ip.set(forwarded or fallback)
    try:
        return await call_next(request)
    finally:
        _request_ip.reset(token)


def _rate_window(bucket: str, default_limit: int) -> tuple[int, float]:
    """버킷별 사용자 한도·창(초). 기존 `PLACE_SEARCH_*` 환경변수를 그대로 존중한다."""
    prefix = "PLACE_SEARCH" if bucket == "place_search" else bucket.upper()
    default_limit = RATE_LIMIT_PER_BUCKET.get(bucket, default_limit)
    try:
        limit = int(os.environ.get(f"{prefix}_RATE_LIMIT", default_limit))
        window = float(os.environ.get(f"{prefix}_RATE_WINDOW", os.environ.get("PLACE_SEARCH_RATE_WINDOW", 60)))
    except ValueError:
        limit, window = default_limit, 60.0
    return limit, window


def _consume_rate(key: str, limit: int, window: float, *, message: str, retry_message: str) -> None:
    """키 하나의 이벤트를 세고 한도를 넘으면 429. 한도 0 이하면 세지 않는다."""
    if limit <= 0:
        return
    now = time.monotonic()
    events = [stamp for stamp in _rate_events.get(key, []) if now - stamp < window]
    if len(events) >= limit:
        retry_after = max(1, int(round(window - (now - events[0]))))
        raise HTTPException(
            status_code=429,
            detail={"error": {"code": "rate_limited", "message": retry_message.format(limit=limit, retry=retry_after)}},
            headers={"Retry-After": str(retry_after)},
        )
    events.append(now)
    _rate_events[key] = events
    _ = message  # 문구는 호출부가 정한다(테스트·응답 코드 확인용)


def _rate_limit(
    bucket: str = "place_search",
    default_limit: int = RATE_LIMIT_DEFAULT,
    *,
    owner_id: str | None = None,
    global_limit: int | None = None,
) -> None:
    """사용자별 요청 한도(기본: 장소 검색 분당 5회). 외부 API 쿼터를 지키는 장치.

    - 한도는 `owner_id`(로그인·게스트 계정)별로 따로 센다. 로그인 전 요청은 클라이언트 IP로 센다.
      그래서 한 사람이 한도를 다 써도 다른 사람은 그대로 쓴다.
    - 서버 전체에는 훨씬 여유 있는 별도 버킷(`{버킷}:all`)을 둔다(사용자 한도의 40배, 최소 120).
      키 고갈을 막는 마지막 울타리다.
    - 캐시 히트는 호출부가 이 함수를 부르지 않는 방식으로 뺀다(검색·영업시간).
    """
    limit, window = _rate_window(bucket, default_limit)
    if limit <= 0:
        return
    identity = f"u:{owner_id}" if owner_id else f"ip:{_request_ip.get() or 'unknown'}"
    label = RATE_LIMIT_LABELS.get(bucket, "요청")
    _consume_rate(
        f"{bucket}:{identity}",
        limit,
        window,
        message=label,
        retry_message=f"{label}을 잠시 쉬었다가 다시 해 주세요. {{retry}}초 뒤에 다시 할 수 있어요. (분당 {{limit}}회)",
    )
    total_limit = global_limit if global_limit is not None else max(RATE_LIMIT_GLOBAL_MIN, limit * 40)
    _consume_rate(
        f"{bucket}:all",
        total_limit,
        window,
        message=label,
        retry_message="지금 접속이 많아요. {retry}초 뒤에 다시 시도해 주세요.",
    )


GUEST_LOGIN_LIMIT_PER_MINUTE = 5
GUEST_LOGIN_DAILY_LIMIT = 40


def _limit_guest_login() -> None:
    """게스트 계정 발급 남용을 막는다(3차 점검 #5).

    게스트는 호출할 때마다 새 계정을 만들기 때문에, AI 무료 한도(계정 단위)가 매번 새로
    채워진다. 스크립트로 게스트를 찍어내면 서버 주인의 AI 비용으로 무제한 분석이 가능하다.
    그래서 클라이언트 IP 기준으로 **분당 5회·하루 40회**로 제한하고 넘으면 429를 준다.
    같은 사무실·카페의 공용 IP에서 정상 사용자가 잠깐 겹치는 정도는 막지 않을 만큼 넉넉하다.
    값은 `GUEST_LOGIN_RATE_LIMIT`(분당)·`GUEST_LOGIN_DAILY_LIMIT`(하루)로 조정한다.
    """
    ip = _request_ip.get() or "unknown"
    limit, window = _rate_window("guest_login", GUEST_LOGIN_LIMIT_PER_MINUTE)
    _consume_rate(
        f"guest_login:ip:{ip}",
        limit,
        window,
        message="게스트 시작",
        retry_message="게스트로 시작하는 요청이 잠깐 많아요. {retry}초 뒤에 다시 시도해 주세요.",
    )
    try:
        daily = int(os.environ.get("GUEST_LOGIN_DAILY_LIMIT", str(GUEST_LOGIN_DAILY_LIMIT)))
    except ValueError:
        daily = GUEST_LOGIN_DAILY_LIMIT
    if daily <= 0:
        return
    _consume_rate(
        f"guest_login_day:ip:{ip}",
        daily,
        86400.0,
        message="게스트 시작",
        retry_message="오늘 이 네트워크에서 게스트로 시작할 수 있는 횟수를 넘었어요. 로그인해 주세요.",
    )


def _require_safe_url(url: str | None) -> None:
    """서버가 대신 여는 링크는 http/https 일반 주소만 받는다(SSRF 1차 거부)."""
    if not url:
        return
    try:
        url_safety.check_url_shape(url)
    except url_safety.UnsafeURL as exc:
        raise api_error(400, "unsafe_url", "http 또는 https 로 시작하는 공개 링크만 붙여넣어 주세요.") from exc


def reset_rate_limits() -> None:
    """테스트·재기동 시 한도 카운터와 구글 Places 예산 카운터를 비운다."""
    _rate_events.clear()
    places_budget.reset()


@app.get("/api/places/search")
def search_places(
    ctx: Annotated[auth.AuthContext, Depends(auth_context)],
    q: str = Query(default="", max_length=80),
    limit: int = Query(default=5, ge=1, le=10),
    lat: float | None = Query(default=None, ge=-90, le=90, description="검색 기준 위도(내 위치·지도 중심)"),
    lng: float | None = Query(default=None, ge=-180, le=180, description="검색 기준 경도"),
) -> dict[str, Any]:
    """가게 이름·주소로 장소 후보를 찾는다.

    - 이름이 정확히 같은 곳, 입력한 이름으로 시작하는 곳, 지역명 뒤에 붙은 곳 순으로
      `items`를 놓는다(사용자가 제일 찾는 가게가 1번).
    - `lat`·`lng`를 함께 주면 그 지점(내 위치·지도 중심)에서 가까운 순서를 다음 기준으로 쓴다.
      계산에만 쓰고 응답에는 각 후보의 거리(`distance`, m)만 돌려준다.
    """
    query = q.strip()
    if not query:
        raise api_error(400, "empty_query", "찾을 가게명이나 주소를 입력해 주세요.")
    origin = (lat, lng) if lat is not None and lng is not None else None
    # 캐시에 있는 검색은 외부 API를 쓰지 않으므로 한도에 세지 않는다.
    cached = geocode.cached_search(query, limit=limit, origin=origin)
    if cached is not None:
        return {**cached, "providers": geocode.provider_status()}
    _rate_limit("place_search", owner_id=ctx.owner_id)
    with db.without_request_connection():
        found = geocode.search_places(query, limit=limit, origin=origin)
    return {**found, "providers": geocode.provider_status()}


# 지도 이름표 조회 결과를 잠깐(10분) 메모리에 담는다. 같은 이름표를 잇달아 누를 때(GET→POST,
# 카드 펼치기) 네이버를 다시 부르지 않고, 저장 확인이 카드와 다른 답을 받을 일도 없다.
_SYMBOL_MEMO_SECONDS = 10 * 60.0
_SYMBOL_MEMO_MAX = 512
_SYMBOL_MEMO: dict[tuple[str, str, str], tuple[float, dict[str, Any]]] = {}
_SYMBOL_MEMO_LOCK = threading.Lock()


def _symbol_memo_seconds() -> float:
    """이름표 메모 유지 시간(초). `0`이면 끈다(테스트는 끄고 돈다)."""
    raw = os.environ.get("PINMAP_SYMBOL_MEMO_SECONDS")
    if raw is None or not raw.strip():
        return _SYMBOL_MEMO_SECONDS
    try:
        return max(0.0, float(raw))
    except ValueError:
        return _SYMBOL_MEMO_SECONDS


def reset_symbol_memo() -> None:
    """이름표 메모를 비운다(테스트·장소 자료를 직접 고쳤을 때)."""
    with _SYMBOL_MEMO_LOCK:
        _SYMBOL_MEMO.clear()


def _symbol_memo_key(q: str, lat: float, lng: float) -> tuple[str, str, str]:
    """이름표 메모 키 — 상호(공백 정리) + 좌표(약 11m 격자)."""
    return (" ".join((q or "").split()).casefold(), f"{lat:.4f}", f"{lng:.4f}")


def _symbol_memo_get(q: str, lat: float, lng: float) -> dict[str, Any] | None:
    if _symbol_memo_seconds() <= 0:
        return None
    key = _symbol_memo_key(q, lat, lng)
    with _SYMBOL_MEMO_LOCK:
        item = _SYMBOL_MEMO.get(key)
        if item is None:
            return None
        stored_at, data = item
        if time.monotonic() - stored_at > _SYMBOL_MEMO_SECONDS:
            _SYMBOL_MEMO.pop(key, None)
            return None
        return data


def _symbol_memo_put(q: str, lat: float, lng: float, data: dict[str, Any]) -> None:
    if _symbol_memo_seconds() <= 0:
        return
    key = _symbol_memo_key(q, lat, lng)
    with _SYMBOL_MEMO_LOCK:
        if len(_SYMBOL_MEMO) >= _SYMBOL_MEMO_MAX and key not in _SYMBOL_MEMO:
            for name in list(_SYMBOL_MEMO)[: _SYMBOL_MEMO_MAX // 4]:
                _SYMBOL_MEMO.pop(name, None)
        _SYMBOL_MEMO[key] = (time.monotonic(), data)


def _map_symbol_data(q: str, lat: float, lng: float, owner_id: str | None) -> dict[str, Any] | None:
    """지도 이름표(상호 + 탭 좌표) → 장소 자료. **공공자료에 없으면 네이버에서 바로 찾는다.**

    예전에는 공공 상가데이터에서 못 찾으면 `None`을 돌려줬고, 앱은 이름표 카드에
    "장소 정보를 확인하지 못했어요"만 보여 주었다 — 네이버에는 사진·메뉴가 있어도 몸통이 없었다
    (2026-12-13 실서버: 대전 이름표 1,523곳 중 27%가 이 경우). 그래서
    1) 공공자료(상공인 상가·심평원)에서 같은 이름·좌표의 기록을 찾고,
    2) **지도 이름표는 네이버 지도의 상호와 같으므로** 이름 + 좌표로 네이버를 먼저 찾는다.
    네이버에서 찾으면 그 가게의 이름·주소·업종·전화·사진·메뉴를 그대로 쓰고, 결과를
    `venue_cache`에도 담아 카드를 열 때 다시 긁지 않는다.

    같은 이름표를 잇달아 누르거나 GET→POST로 두 번 불러도 네이버를 다시 부르지 않게
    10분 동안 결과를 메모리에 담는다(저장 확인과 카드 내용이 엇갈리지 않는 효과도 있다).
    """
    _rate_limit("place_search", owner_id=owner_id)
    cached = _symbol_memo_get(q, lat, lng)
    if cached is not None:
        # 메모에는 **계정 정보 없이** 담는다. 다른 사용자가 같은 이름표를 누를 수 있으므로
        # `owner_id`는 항상 지금 요청의 것으로 붙인다(예전에 메모 값을 그대로 쓰면 저장이
        # 먼저 누른 사람 계정으로 들어갔다).
        return {**cached, "owner_id": owner_id}
    item = public_venues.find(q, lat, lng)
    venue = None
    if naver_place.enabled() and not naver_place.blocked():
        try:
            with db.without_request_connection():
                with _NAVER_FETCH_SEMAPHORE:
                    venue = naver_place.lookup_label(q, lat, lng)
        except Exception:  # noqa: BLE001 - 이름표 조회가 실패해도 공공자료 폴백은 계속한다
            LOGGER.warning("map_symbol_naver_failed")
            venue = None
    data = _symbol_data(venue, item, q, lat, lng)
    if data is None:
        return None
    _symbol_memo_put(q, lat, lng, data)
    return {**data, "owner_id": owner_id}


def _symbol_data(
    venue: dict[str, Any] | None,
    item: dict[str, Any] | None,
    q: str,
    lat: float,
    lng: float,
) -> dict[str, Any] | None:
    """(네이버 가게, 공공자료 기록) → 장소 자료. 둘 다 없으면 `None`.

    네이버에서 찾은 가게를 우선한다 — 앱이 보여 줄 사진·메뉴가 그 가게 것이기 때문이다.
    공공자료만 찾았으면 지금까지처럼 그 기록(영업신고 상호·주소·전화)으로 만든다.
    """
    if venue is None and item is None:
        return None
    if venue is not None:
        naver_id = str(venue.get("place_id") or "")
        raw_category = venue.get("category") or (item or {}).get("category") or ""
        address = (
            str(venue.get("road_address") or venue.get("address") or (item or {}).get("address") or "").strip()
        )
        data = PlaceCreate(
            name=(str(venue.get("name") or q).strip() or q)[:60],
            address=address[:120] or None,
            category=categories.group_from_category(raw_category),
            sub_category=(str(raw_category).split(">")[-1].strip()[:40] or None),
            lat=venue.get("latitude") if venue.get("latitude") is not None else lat,
            lng=venue.get("longitude") if venue.get("longitude") is not None else lng,
            coord_accuracy="exact",
            source_url=venue.get("source_url"),
            source_platform="naver_map",
        ).model_dump()
        # 저장된 뒤 사진·메뉴·영업시간을 이 네이버 id로 바로 찾게 한다(검색 1회를 아깐다).
        data["canonical_place_key"] = f"naver:{naver_id}" if naver_id.isdigit() else None
        data["phone"] = public_venues.verified_phone(venue.get("phone")) or public_venues.verified_phone(
            (item or {}).get("phone")
        )
        keys = {section: db.venue_cache_key(data, section) for section in db.VENUE_CACHE_SECTIONS}
        _store_venue_sections(keys, venue)
        return {
            **data,
            "provider_category": str(raw_category) or None,
        }
    data = PlaceCreate(
        name=item["name"][:60], address=item["address"][:120],
        category=categories.group_from_category(item["category"]),
        # 세부 업종: 제공처 분류의 마지막 칸(예: "음식점 > 카페 > 디저트" → "디저트").
        sub_category=(str(item["category"]).split(">")[-1].strip()[:40] or None),
        lat=item["lat"], lng=item["lng"], coord_accuracy="exact",
        source_url=public_venues.SOURCES[item["source"]], source_platform="web",
    ).model_dump()
    return {
        **data,
        "canonical_place_key": None,
        "provider_category": item.get("category"),
        "phone": public_venues.verified_phone(item["phone"]),
    }


@app.get("/api/places/map-symbol")
def get_map_symbol(
    ctx: Annotated[auth.AuthContext, Depends(auth_context)],
    response: Response,
    q: str = Query(min_length=1, max_length=80),
    lat: float = Query(ge=-90, le=90),
    lng: float = Query(ge=-180, le=180),
    include_photo: bool = False,
    include_menu: bool = False,
) -> dict[str, Any]:
    if include_menu:
        response.headers["Cache-Control"] = "private, no-store"
    data = _map_symbol_data(q, lat, lng, ctx.owner_id)
    if data is None:
        return {"place": None, "saved": None, "photo_path": None, "attribution": None}
    saved = db.find_confirmed_place(data)
    fields = ("name", "address", "region", "category", "provider_category", "lat", "lng", "phone", "source_url")
    preview = {field: data[field] for field in fields}
    menu = venue_menus.public_menu(data)
    preview["menus"], preview["menu_source"] = menu if menu else ([], None)
    # 지도에서 바로 연 장소 카드도 사진과 **출처(작성자·사진 링크)**를 같이 보여 준다.
    # 2026-12-20: 이름표 카드(접힌 카드)도 사진을 여러 장 보여 준다. 사진 목록(최대 6장)을
    # 한 번만 받아 그중 첫 장을 예전 앱이 쓰는 `photo_path`로도 내려 준다(네이버는 서명 경로).
    photo_path, provider_id, venue_photos = (None, None, None)
    if include_photo and not saved:
        # 주소가 빈 공개 장소에는 사진을 붙이지 않고 묻지도 않는다 — 이름 + 좌표만으로 네이버를
        # 찾으면 엉뚱한 가게 사진이 붙을 수 있다(2026-12-20).
        if str(data.get("address") or "").strip():
            venue_photos = _venue_photos(data, ctx.owner_id)
            if venue_photos and venue_photos.get("photos"):
                first_url = venue_photos["photos"][0].get("url")
                if venue_photos.get("source") == "naver_place":
                    photo_path, provider_id = _naver_photo(data, ctx.owner_id)
                    photo_path = photo_path or first_url
                else:
                    photo_path = first_url
    result = {
        "place": preview, "saved": place_view(saved) if saved else None,
        "photo_path": photo_path,
        "attribution": _venue_photo_attribution(provider_id) if photo_path and provider_id else None,
    }
    if include_photo and not saved:
        result["venue_photos"] = venue_photos
    if include_menu:
        result["venue_menu"] = _live_venue_menu(data, ctx.owner_id)
    return result


@app.post("/api/places/map-symbol")
def save_map_symbol(payload: MapSymbolSave, ctx: Annotated[auth.AuthContext, Depends(auth_context)]) -> dict[str, Any]:
    owner = require_user(ctx)
    data = _map_symbol_data(payload.q, payload.lat, payload.lng, owner["id"])
    if data is None or not _same_symbol_target(data, payload):
        raise api_error(409, "map_symbol_changed", "장소를 다시 눌러 지점과 주소를 확인해 주세요.")
    place, status = db.save_map_symbol_place(data)
    return {"place": place_view(place), "created": status == "created"}


def _same_symbol_target(data: dict[str, Any], payload: MapSymbolSave) -> bool:
    """카드에 보인 장소와 지금 다시 찾은 장소가 같은 곳인지.

    이름·주소가 글자 그대로(공백만 무시) 같아야 한다 — 앱이 보여 준 주소와 서버가 다시 찾은
    주소가 다르면 사용자가 누른 가게가 바뀐 것일 수 있어 저장하지 않는다(409, 다시 눌러 확인).
    주소가 비어 있는 곳(지도 이름표만 있는 가게)은 이름과 좌표 60m 안으로 본다.
    """
    compact = lambda value: "".join(str(value or "").split()).casefold()  # noqa: E731
    if compact(data.get("name")) != compact(payload.name):
        return False
    saved_address = compact(data.get("address"))
    seen_address = compact(payload.address)
    if saved_address or seen_address:
        return saved_address == seen_address
    lat, lng = data.get("lat"), data.get("lng")
    if lat is None or lng is None:
        return True
    return geo.distance_meters(lat, lng, payload.lat, payload.lng) <= 60


# --------------------------------------------------------------------------- #
# 내 주변 가볼 곳 (issue #12: 저장 장소 근처 알림의 조회 API)
# --------------------------------------------------------------------------- #
@app.post("/api/discover/nearby-events")
def discover_nearby_events(payload: NearbyEventsRequest, ctx: Annotated[auth.AuthContext, Depends(auth_context)]) -> dict[str, Any]:
    _rate_limit("nearby_events", owner_id=ctx.owner_id)
    key = tour_api.service_key()
    with db.without_request_connection():
        return nearby_events.discover(round(payload.lat, 3), round(payload.lng, 3), key)


@app.get("/api/places/nearby")
def nearby_places(
    ctx: Annotated[auth.AuthContext, Depends(auth_context)],
    lat: float = Query(..., ge=-90, le=90, description="현재 위치 위도"),
    lng: float = Query(..., ge=-180, le=180, description="현재 위치 경도"),
    radius_m: int = Query(
        default=geo.RADIUS_DEFAULT_M,
        ge=geo.RADIUS_MIN_M,
        le=geo.RADIUS_MAX_M,
        description="검색 반경(미터). 기본 500m, 최대 5000m",
    ),
    status: str = Query(default="before", pattern="^(before|visited|all)$", description="before | visited | all"),
    limit: int = Query(default=10, ge=1, le=50),
) -> dict[str, Any]:
    """내 저장 장소 중 현재 위치 반경 안의 곳을 가까운 순으로 준다.

    - 좌표가 없는 장소(`has_coords=false`)는 지오펜스를 만들 수 없으므로 뺀다.
    - `status=before`(기본)는 아직 안 가 본 곳만, `all`은 방문 완료보다 방문 전을 먼저 놓는다.
    - 현재 위치는 계산에만 쓰고 **저장·기록하지 않는다**. 응답에도 요청 좌표를 되돌려주지 않고
      각 장소까지의 거리(`distance_m`)만 준다.
    """
    places = db.list_places(
        status=None if status == "all" else status,
        limit=5_000,
        owner_id=ctx.owner_id,
    )
    matched: list[tuple[float, dict[str, Any]]] = []
    for place in places:
        place_lat, place_lng = place.get("lat"), place.get("lng")
        if place_lat is None or place_lng is None:
            continue
        distance = geo.distance_meters(lat, lng, place_lat, place_lng)
        if distance <= radius_m:
            matched.append((distance, place))

    # 가까운 순. `all`이면 방문 전(before)을 방문 완료(visited)보다 앞에 둔다.
    matched.sort(key=lambda item: (status == "all" and item[1].get("status") == "visited", item[0]))
    photo_map = db.photos_for_places([place["id"] for _distance, place in matched[:limit]])
    folders = _folder_map([place for _distance, place in matched[:limit]], ctx.owner_id)

    items = [
        {
            **place_view(place, photo_map.get(place["id"], []), visit_photos=[], folder=folders.get(place["id"])),
            "distance_m": int(round(distance)),
            "distance_label": geo.distance_label(distance),
        }
        for distance, place in matched[:limit]
    ]
    return {
        "items": items,
        "total": len(items),
        "matched": len(matched),
        "radius_m": radius_m,
        "status": status,
        "limit": limit,
    }


def _create_place_once(data: dict[str, Any], owner_id: str | None) -> tuple[dict[str, Any], bool]:
    try:
        return db.create_place_once(data, owner_id=owner_id)
    except db.PlaceOwnerMissing as exc:
        raise api_error(401, "unauthorized", "저장할 계정을 확인할 수 없어요. 다시 로그인해 주세요.") from exc


@app.post("/api/places", status_code=201, responses={200: {"description": "이미 저장한 장소"}})
def create_place(
    payload: PlaceCreate, response: Response, background: BackgroundTasks,
    ctx: Annotated[auth.AuthContext, Depends(auth_context)],
    allow_duplicate: bool = False,
    skip_geocode: bool = Query(default=False, description="좌표가 없을 때 지오코딩하지 않는다(위치 미정 저장, #8)"),
) -> dict[str, Any]:
    data = payload.model_dump()
    if (data.get("lat") is None or data.get("lng") is None) and not skip_geocode:
        # 외부 지오코딩 HTTP는 `http_retry`가 연결을 돌려준 뒤 보낸다(오프라인·캐시 히트는 연결 유지).
        lat, lng, accuracy = geocode.geocode(data["name"], data.get("region"), data.get("address"))
        if lat is not None and lng is not None:
            data.update({"lat": lat, "lng": lng, "coord_accuracy": data.get("coord_accuracy") or accuracy})
    if data.get("coord_accuracy") is None and data.get("lat") is not None:
        data["coord_accuracy"] = "approx"
    # 해외 오배치 안전장치(3차 A): 초안이 들고 온 국내 좌표가 해외 장소의 것이면 저장하지 않는다.
    overseas.guard_draft(data, data.get("name"), data.get("region"), data.get("address"))
    # 링크·검색 저장도 같은 가게를 두 번 쌓지 않는다. 사용자가 "새 장소로 따로 저장"을
    # 고른 경우에만 allow_duplicate=true 로 이 검사를 건너뛴다.
    if allow_duplicate:
        saved, duplicate = db.create_place(data, owner_id=ctx.owner_id), False
    else:
        saved, duplicate = _create_place_once(data, owner_id=ctx.owner_id)
        if duplicate:
            response.status_code = 200
    # 사진·메뉴·영업시간을 저장할 때 미리 받아 둔다(상세를 처음 열 때 기다리지 않게).
    _schedule_naver_prefetch(background, [saved], ctx.owner_id)
    return {**place_view(saved), "duplicate": duplicate}


@app.get("/api/places/{place_id}")
def get_place(
    place_id: str, background: BackgroundTasks, ctx: Annotated[auth.AuthContext, Depends(auth_context)],
) -> dict[str, Any]:
    place = db.get_place(place_id, owner_id=ctx.owner_id)
    if not place:
        raise api_error(404, "not_found", "저장된 장소를 찾을 수 없습니다.")
    folder = db.folders_for_places([place_id], ctx.owner_id).get(place_id)
    # 상세를 열었을 때도 사진·메뉴가 비어 있으면 네이버에서 한 번 받아 둔다(응답 뒤 백그라운드).
    _schedule_naver_prefetch(background, [place], ctx.owner_id)
    return place_view(place, folder=folder)


@app.post("/api/places/{place_id}/source-photo")
def refresh_place_source_photo(place_id: str, ctx: Annotated[auth.AuthContext, Depends(auth_context)]) -> dict[str, str | None]:
    place = db.get_place(place_id, owner_id=ctx.owner_id)
    if not place:
        raise api_error(404, "not_found", "저장된 장소를 찾을 수 없습니다.")
    url = place.get("source_url")
    if url:
        with db.without_request_connection():
            photo = extractor.refresh_public_post_photo(url, extractor.detect_source_platform(url))
    else:
        photo = None
    if not photo or not db.save_source_photo(place_id, ctx.owner_id, url, photo):
        return {"source_photo_url": None}
    return {"source_photo_url": photo}


# --------------------------------------------------------------------------- #
# 가게 자료: 사진·메뉴는 **네이버 플레이스만**, 영업시간은 네이버 → Google Places
# --------------------------------------------------------------------------- #
# 네이버는 가게 한 곳의 사진·메뉴·영업시간을 한 응답에 주지만 요청을 반복하면 429로 막는다.
# 그래서 **가게를 처음 열 때 한 번만** 받고 구역별로 DB(venue_cache)에 담는다(사진·메뉴 14일,
# 영업시간 1일). 상세 화면은 사진·메뉴·영업시간을 동시에 부른다. 세 요청이 각자 네이버를
# 부르면 같은 가게를 3번 조회하고 429 위험만 커진다. 한 가게는 한 번만 받도록 **가게별로**
# 잠그고, 기다린 요청은 캐시를 다시 읽는다. 서로 다른 가게는 동시에 2곳까지만 받는다
# (예전에는 전역 락 하나여서 다른 가게끼리도 줄을 섰다 — 동시에 열면 10.4초).
_NAVER_RESOLVE_LOCKS: dict[str, threading.Lock] = {}
_NAVER_RESOLVE_LOCKS_GUARD = threading.Lock()
_NAVER_RESOLVE_LOCKS_MAX = 256
_NAVER_FETCH_SEMAPHORE = threading.Semaphore(2)


def _naver_resolve_lock(key: str) -> threading.Lock:
    """가게(캐시 키)별 락. 256개를 넘으면 잠기지 않은 것부터 버린다(메모리 상한)."""
    with _NAVER_RESOLVE_LOCKS_GUARD:
        lock = _NAVER_RESOLVE_LOCKS.get(key)
        if lock is not None:
            return lock
        if len(_NAVER_RESOLVE_LOCKS) >= _NAVER_RESOLVE_LOCKS_MAX:
            for name in list(_NAVER_RESOLVE_LOCKS)[:64]:
                candidate = _NAVER_RESOLVE_LOCKS.get(name)
                if candidate is not None and not candidate.locked():
                    _NAVER_RESOLVE_LOCKS.pop(name, None)
                    break
        lock = threading.Lock()
        _NAVER_RESOLVE_LOCKS[key] = lock
        return lock


def _store_venue_sections(keys: dict[str, str], venue: dict[str, Any]) -> None:
    """네이버 정규화 결과 → DB 캐시(사진·메뉴·영업시간). 한 번의 왕복으로 담는다.

    지도 이름표에서 바로 찾은 가게(2026-12-13 폴백)도 이 함수로 담아 두므로, 카드를 열거나
    나중에 저장해 상세를 열어도 네이버를 다시 부르지 않는다.
    """
    place_id = str(venue.get("place_id") or "")
    entries: list[tuple[str, str, str | None, str]] = []
    for section, key in keys.items():
        payload = venue.get(section)
        if payload is None and section == "hours":
            # 네이버에 영업시간이 없는 가게(스타벅스·편의점 등)도 "없음"을 담아 둔다.
            # 그러지 않으면 캐시가 영원히 불완전해 열 때마다 네이버를 다시 긁었다(6.2초 → 0.9초).
            payload = {"absent": True}
        if not payload:
            continue
        text = json.dumps(payload, ensure_ascii=False)
        entries.append((key, "naver", place_id, text))
        # 예전 앱이 쓰는 사진 프록시(`/venue-photos/naver-{id}/image`)가 장소 키 없이 찾도록
        # 네이버 id로도 사진 한 줄을 남긴다.
        if section == "photos" and place_id:
            alias = f"naver:{place_id}:photos"
            if alias != key:
                entries.append((alias, "naver", place_id, text))
    # 네 줄을 한 번의 왕복으로 담는다(줄마다 커밋하면 원격 DB 왕복이 4번이었다).
    db.venue_cache_put_many(entries)


def _venue_from_rows(keys: dict[str, str], rows: dict[str, dict[str, Any]]) -> dict[str, dict[str, Any]]:
    """캐시 줄(사진·메뉴·영업시간) → 구역별 payload. **네이버가 담은 줄만** 쓴다.

    예전 구글·다른 경로가 같은 키에 남아 있어도 무시한다(2026-12-13 네이버 전용 결정).
    """
    found: dict[str, dict[str, Any]] = {}
    for section, key in keys.items():
        row = rows.get(key)
        if not row or row.get("source") != "naver" or not row.get("payload"):
            continue
        try:
            found[section] = json.loads(row["payload"])
        except ValueError:
            continue
    return found


def _naver_venue(place: dict[str, Any], owner_id: str | None = None) -> dict[str, dict[str, Any]] | None:
    """저장한 가게의 네이버 플레이스 자료(사진·메뉴·영업시간). 캐시에 있으면 제공처를 부르지 않는다.

    세 구역을 **한 번의 DB 질의**(`db.venue_cache_get_many`)로 읽고, 방금 읽은 줄은 프로세스
    메모리에 잠깐 담아 다시 DB도 읽지 않는다(상세·프리페치는 세 구역을 동시에·연달아 부른다 —
    예전에는 히트인데도 0.9초). 저장된 구역은 **네이버(`source="naver"`) 자료만** 쓴다.
    """
    if not naver_place.enabled() or place.get("is_sample"):
        return None
    keys = {section: db.venue_cache_key(place, section) for section in db.VENUE_CACHE_SECTIONS}

    def fresh() -> dict[str, dict[str, Any]]:
        rows = db.venue_cache_get_many({
            key: db.VENUE_CACHE_TTL_SECONDS[section] for section, key in keys.items()
        })
        return _venue_from_rows(keys, rows)

    cached = fresh()
    if len(cached) == len(keys):
        return cached
    if db.venue_cache_cooling_down(keys["photos"]):
        return cached or None
    # 잠금을 기다리는 동안에는 요청 스코프의 DB 연결을 쥐지 않는다(다른 요청이 쓸 수 있게).
    db.release_request_connection()
    # **잠금 안에서 캐시에 담을 때까지** 끝낸다. 예전에는 잠금을 풀고 담아서, 기다리던 요청이
    # 빈 캐시를 보고 같은 가게를 한 번 더 긁었다(사진·메뉴·영업시간 동시 호출 → 네이버 2회).
    with _naver_resolve_lock(keys["photos"]):
        # 기다리는 동안 다른 요청이 받아 담았을 수 있다.
        cached = fresh()
        if len(cached) == len(keys):
            return cached
        if db.venue_cache_cooling_down(keys["photos"]):
            return cached or None
        try:
            _rate_limit("venue_naver", owner_id=owner_id)
        except HTTPException:
            # 가게 정보 한도에 걸려도 장소 저장·목록·지도는 그대로 동작해야 한다.
            return cached or None
        # 사진 캐시에 네이버 장소 id가 있으면 검색을 건너뛰고 상세만 읽는다(2요청 → 1요청).
        lookup = place
        known = str((cached.get("photos") or {}).get("place_id") or "")
        if known.isdigit() and naver_place.known_place_id(place) is None:
            lookup = {**place, "canonical_place_key": f"naver:{known}"}
        # 네이버 호출 동안 DB 연결을 돌려준다. 결과 저장(`_store_venue_sections`)은 새 짧은 트랜잭션이다.
        with db.without_request_connection():
            with _NAVER_FETCH_SEMAPHORE:
                venue = naver_place.resolve(lookup)
        if venue is None:
            reason = naver_place.last_reason()
            for key in keys.values():
                db.venue_cache_fail(key, "naver", reason)
            return cached or None
        _store_venue_sections(keys, venue)
    return {section: value for section, value in venue.items() if section in keys and value} or None


# 저장 직후 네이버 사진·메뉴·영업시간을 미리 받아 두는 백그라운드 작업.
# 상세를 처음 열 때마다 3.1~3.8초 걸리던 것이 캐시 히트(0.9초)로 바뀐다.
_NAVER_PREFETCH_PER_REQUEST = 3
_NAVER_PREFETCH_SECONDS = 8.0


def _prefetch_naver_venues(place_ids: list[str], owner_id: str | None = None) -> None:
    """저장한 가게 몇 곳의 네이버 자료를 미리 담는다. 응답이 나간 뒤에 돈다.

    네이버가 막혔거나(429·킬 스위치) 이름·좌표가 없으면 조용히 건너뛴다. 오류가 나도
    저장 응답에 영향을 주지 않는다. 가게 이름·주소는 로그에 남기지 않는다.
    """
    deadline = time.monotonic() + _NAVER_PREFETCH_SECONDS
    # 응답 뒤에 도는 작업이라 요청 스코프가 이미 끝났다. 선반입 한 번이 쓸 연결을 **하나**로 묶고
    # 끝나면 반납한다(블록마다 빌리면 원격 왕복이 늘고, 반납을 빠뜨리면 풀 연결이 샌다).
    with db.request_scope():
        for place_id in place_ids:
            if time.monotonic() >= deadline or naver_place.blocked():
                return
            try:
                place = db.get_place(place_id, owner_id=owner_id)
                if not place or not naver_place.can_lookup(place):
                    continue
                _naver_venue(place, owner_id)
            except Exception:  # noqa: BLE001 - 백그라운드 작업은 저장·응답에 영향을 주지 않는다
                LOGGER.warning("naver_prefetch_failed")


def _schedule_naver_prefetch(
    background: BackgroundTasks | None,
    places: list[dict[str, Any]],
    owner_id: str | None = None,
) -> None:
    """저장한 장소 몇 곳을 네이버 선반입 백그라운드로 넘긴다."""
    if background is None or not naver_place.enabled():
        return
    targets: list[str] = []
    for place in places:
        place_id = place.get("id")
        if not place_id or not naver_place.can_lookup(place):
            continue
        targets.append(place_id)
        if len(targets) >= _NAVER_PREFETCH_PER_REQUEST:
            break
    if targets:
        background.add_task(_prefetch_naver_venues, targets, owner_id)


# --------------------------------------------------------------------------- #
# 상세 묶음(사진·메뉴·영업시간)과 지도 선반입 (2026-12-13 초스피드)
# --------------------------------------------------------------------------- #
# 상세 화면은 사진·메뉴·영업시간을 세 요청으로 부른다. 요청마다 인증·장소 조회가 DB 왕복
# (서울)을 타서 히트인데도 0.9초 안팎이 걸렸다. 한 번에 돌려주는 `venue-bundle`을 두고,
# 지도는 핀을 누르기 전에 **한 요청**으로 여러 곳을 미리 받아 둔다(`venue-bundles`).
#
# 장소 행도 잠깐(기본 45초) 메모리에 담는다. 이름·주소를 고치면 즉시 지운다.
_PLACE_MEMO_SECONDS = 45.0
_PLACE_MEMO_MAX = 2048
_PLACE_MEMO: dict[tuple[str, str | None], tuple[float, dict[str, Any]]] = {}
_PLACE_MEMO_LOCK = threading.Lock()


def _place_memo_seconds() -> float:
    raw = os.environ.get("PINMAP_PLACE_MEMO_SECONDS")
    if raw is None or not raw.strip():
        return _PLACE_MEMO_SECONDS
    try:
        return max(0.0, float(raw))
    except ValueError:
        return _PLACE_MEMO_SECONDS


def _place_memo_get(place_id: str, owner_id: str | None) -> dict[str, Any] | None:
    if _place_memo_seconds() <= 0:
        return None
    with _PLACE_MEMO_LOCK:
        item = _PLACE_MEMO.get((place_id, owner_id))
        if item is None:
            return None
        stored_at, place = item
        if time.monotonic() - stored_at > _place_memo_seconds():
            _PLACE_MEMO.pop((place_id, owner_id), None)
            return None
        return place


def _place_memo_put(place: dict[str, Any], owner_id: str | None) -> None:
    if _place_memo_seconds() <= 0 or not place.get("id"):
        return
    with _PLACE_MEMO_LOCK:
        if len(_PLACE_MEMO) >= _PLACE_MEMO_MAX and (place["id"], owner_id) not in _PLACE_MEMO:
            for name in list(_PLACE_MEMO)[: _PLACE_MEMO_MAX // 4]:
                _PLACE_MEMO.pop(name, None)
        _PLACE_MEMO[(place["id"], owner_id)] = (time.monotonic(), place)


def forget_place_memo(place_id: str | None = None) -> None:
    """장소를 고치거나 지웠을 때 메모리에 담은 행을 버린다(다른 계정 행 포함)."""
    with _PLACE_MEMO_LOCK:
        if not place_id:
            _PLACE_MEMO.clear()
            return
        for name in [name for name in _PLACE_MEMO if name[0] == place_id]:
            _PLACE_MEMO.pop(name, None)


def _place_for(ctx_owner: str | None, place_id: str) -> dict[str, Any] | None:
    """상세·묶음용 장소 조회. 45초 메모리 캐시를 먼저 본다(수정·삭제 시 즉시 비운다)."""
    cached = _place_memo_get(place_id, ctx_owner)
    if cached is not None:
        return cached
    place = db.get_place(place_id, owner_id=ctx_owner)
    if place:
        _place_memo_put(place, ctx_owner)
    return place


def _hours_view(
    place: dict[str, Any],
    venue: dict[str, dict[str, Any]],
    owner_id: str | None,
    *,
    allow_google: bool,
) -> dict[str, Any] | None:
    """영업시간: 네이버(브레이크타임·라스트오더) → Google Places(6시간 캐시).

    `allow_google=False`(선반입·목록)면 제공처를 부르지 않고 **이미 받아 둔 값**만 준다.
    한도에 걸린 경우에는 묶음 전체를 실패시키지 않고 영업시간만 비운다.
    """
    naver_hours = naver_place.opening_hours(venue.get("hours"), fetched_at=db.timestamp())
    if naver_hours:
        return naver_hours
    key = venue_hours.lookup_key()
    if not key:
        return None
    if not allow_google:
        return venue_hours.cached(place)
    try:
        # 6시간 캐시에 있는 장소는 제공처를 부르지 않으므로 한도에 세지 않는다.
        if not venue_hours.is_cached(place):
            _rate_limit("venue_hours", default_limit=30, owner_id=owner_id)
    except HTTPException:
        return venue_hours.cached(place)
    with db.without_request_connection():
        return venue_hours.lookup_hours(place, key)


_VENUE_SECTION_ORDER = ("photos", "menus", "hours")


def _bundle_from(place: dict[str, Any], venue: dict[str, dict[str, Any]], owner_id: str | None, *, allow_google: bool) -> dict[str, Any]:
    """가게 자료 구역들 → 상세 화면이 한 번에 쓰는 묶음.

    `ready`는 세 구역을 **모두 받아 두었는지**(더 기다릴 필요가 없는지)다. 앱은 `ready=false`면
    선반입 응답을 기다리거나 한 번 더 물어본다.
    """
    photos_payload = venue.get("photos") or {}
    photo_path, provider_id = _photo_path_from(photos_payload)
    menu = _menu_view(venue.get("menus") or {}) if naver_place.can_lookup(place) else None
    bundle = {
        "place_id": place.get("id"),
        "venue_photos": _photos_view(photos_payload),
        "venue_menu": menu,
        "opening_hours": _hours_view(place, venue, owner_id, allow_google=allow_google),
        "photo_path": photo_path,
        "attribution": _venue_photo_attribution(provider_id) if photo_path else None,
    }
    bundle["ready"] = all(section in venue for section in db.VENUE_CACHE_SECTIONS)
    bundle["pending"] = [section for section in db.VENUE_CACHE_SECTIONS if section not in venue]
    return bundle


def _venue_bundle(place: dict[str, Any], owner_id: str | None) -> dict[str, Any]:
    """가게 한 곳의 사진·메뉴·영업시간을 **한 번에** 준다(캐시가 없으면 네이버 1회)."""
    venue = _naver_venue(place, owner_id) or {}
    return _bundle_from(place, venue, owner_id, allow_google=True)


# 지도 선반입: 한 요청에 담을 수 있는 곳·그 요청이 미리 데울 곳·쓸 수 있는 시간(초).
_VENUE_BUNDLE_MAX = 40
_VENUE_BUNDLE_WARM_PER_REQUEST = 6
_VENUE_BUNDLE_WARM_SECONDS = 6.0


def _warm_venue_bundles(place_ids: list[str], owner_id: str | None) -> None:
    """응답이 나간 뒤 캐시에 없는 가게 몇 곳을 미리 받아 둔다(지도 선반입).

    선반입 한 번이 쓸 연결을 **하나**로 묶고 끝나면 반납한다(직전 503 교훈 — 풀 누수 금지).
    네이버가 막혔거나 한도에 걸리면 조용히 멈춘다.
    """
    if not place_ids or not naver_place.enabled():
        return
    deadline = time.monotonic() + _VENUE_BUNDLE_WARM_SECONDS
    with db.request_scope():
        for place_id in place_ids:
            if time.monotonic() >= deadline or naver_place.blocked():
                return
            try:
                place = db.get_place(place_id, owner_id=owner_id)
                if not place or not naver_place.can_lookup(place):
                    continue
                _naver_venue(place, owner_id)
            except Exception:  # noqa: BLE001 - 백그라운드 작업은 응답에 영향을 주지 않는다
                LOGGER.warning("venue_bundle_warm_failed")
                return


def _spawn_venue_warm(target: Any, *args: Any) -> None:
    """선반입을 **별도 스레드**로 띄운다(분석 워커·저장 응답을 막지 않는다).

    테스트는 이 함수를 '그 자리에서 실행'으로 바꿔 결과를 기다릴 수 있다.
    """
    threading.Thread(target=target, args=args, name="pinmap-venue-warmup", daemon=True).start()


# 선반입 스레드는 자기 DB 연결(요청 스코프 하나)을 쓴다. 분석 작업·공유가 한꺼번에 몰릴 때
# 스레드가 제한 없이 늘면 풀(5)을 다 먹을 수 있어, 동시에 두 개만 돌린다(네이버 동시 호출도 2).
# 자리가 없으면 이번 선반입은 건너뛴다 — 앱이 상세를 열 때 그 요청이 채운다.
_VENUE_WARM_SLOTS = threading.BoundedSemaphore(2)


def _warm_analysis_place(seed: dict[str, Any], owner_id: str | None) -> None:
    """분석으로 장소가 정해졌거나 저장됐을 때 그 가게의 네이버 자료를 미리 받아 둔다.

    `place_analysis_jobs` 는 워커 스레드에서 도므로 요청 스코프가 없다. 그래서 선반입은
    **자기 연결 하나**를 여는 `db.request_scope()` 안에서 돈다 — `venue-bundles` 선반입과
    같은 방식이라 연결이 새지 않는다(직전 503 `db_busy` 교훈). 실패는 조용히 넘긴다.
    """
    if not naver_place.enabled() or not seed:
        return
    if not (seed.get("id") or seed.get("name")):
        return
    _spawn_venue_warm(_run_analysis_place_warm, dict(seed), owner_id)


def _run_analysis_place_warm(seed: dict[str, Any], owner_id: str | None) -> None:
    """선반입 본체(스레드 안에서 돈다). 저장된 행을 먼저 쓰고, 없으면 넘겨받은 초안을 쓴다."""
    # 동시에 두 개만 돈다. 자리가 없으면 이번 선반입은 건너뛴다 — 앱이 상세를 열 때 그 요청이 채운다.
    if not _VENUE_WARM_SLOTS.acquire(blocking=False):
        return
    try:
        with db.request_scope():
            try:
                place = db.get_place(str(seed["id"]), owner_id=owner_id) if seed.get("id") else None
                if place is None and seed.get("name"):
                    place = seed
                if not place:
                    return
                _naver_venue(place, owner_id)
            except Exception:  # noqa: BLE001 - 선반입은 부가 작업이다(저장·분석 결과에 영향 없음)
                LOGGER.warning("analysis_venue_warm_failed")
    finally:
        _VENUE_WARM_SLOTS.release()


# 분석 워커가 장소를 저장·확정하면 위 선반입을 부른다(순환 import 없이 등록만 한다).
place_analysis_jobs.register_venue_warmer(_warm_analysis_place)


def _cached_venue_rows(places: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    """여러 가게의 세 구역을 **한 번의 질의**로 읽는다(키: 장소 id)."""
    keys: dict[str, int] = {}
    per_place: dict[str, dict[str, str]] = {}
    for place in places:
        section_keys = {}
        for section in db.VENUE_CACHE_SECTIONS:
            key = db.venue_cache_key(place, section)
            section_keys[section] = key
            keys[key] = db.VENUE_CACHE_TTL_SECONDS[section]
        per_place[str(place.get("id"))] = section_keys
    rows = db.venue_cache_get_many(keys)
    return {place_id: _venue_from_rows(section_keys, rows) for place_id, section_keys in per_place.items()}


def _naver_photo(place: dict[str, Any], owner_id: str | None = None) -> tuple[str | None, str | None]:
    """네이버 사진 1장을 예전 `/venue-photo` 경로로. (사진 경로, `naver-{id}`). 없으면 `(None, None)`."""
    return _photo_path_from((_naver_venue(place, owner_id) or {}).get("photos") or {})


def _photo_path_from(photos: dict[str, Any]) -> tuple[str | None, str | None]:
    """사진 구역(payload) → (서명 경로, `naver-{id}`). 사진이 없으면 `(None, None)`."""
    naver_id = photos.get("place_id")
    if not photos.get("items") or not isinstance(naver_id, str) or not naver_id.isdigit():
        return None, None
    provider_id = f"naver-{naver_id}"
    return venue_photos.photo_path(provider_id), provider_id


def _naver_photo_url(naver_id: str) -> str | None:
    """네이버 장소 사진 첫 장(썸네일) 주소. DB 캐시 → 상세 1회."""
    if not naver_id.isdigit():
        return None
    key = f"naver:{naver_id}:photos"
    row = db.venue_cache_get(key, db.VENUE_CACHE_TTL_SECONDS["photos"])
    if row and row.get("payload"):
        try:
            payload = json.loads(row["payload"])
        except ValueError:
            payload = None
        items = payload.get("items") if isinstance(payload, dict) else None
        if isinstance(items, list) and items and isinstance(items[0], dict):
            return items[0].get("url")
    if not naver_place.enabled():
        return None
    with db.without_request_connection():
        venue = naver_place.detail(naver_id)
    photos = (venue or {}).get("photos") or {}
    if photos.get("items"):
        db.venue_cache_put(key, "naver", naver_id, json.dumps(photos, ensure_ascii=False))
        return photos["items"][0].get("url")
    return None


def _photos_view(photos: dict[str, Any]) -> dict[str, Any] | None:
    """사진 구역(payload) → 앱이 그리는 갤러리(최대 6장). 사진이 없으면 `None`.

    **네이버 플레이스 사진만** 쓴다(2026-12-13 서우 님 결정). 사진이 없으면 `None` — 앱은
    사진 자리를 비운다(응답 스키마는 그대로).
    """
    # 이전 캐시나 제공처 변경으로 6장을 넘겨 주더라도 응답은 6장까지만 자른다(2026-12-20).
    items = [item for item in photos.get("items") or [] if isinstance(item, dict) and item.get("url")][:6]
    if not items:
        return None
    cards: list[dict[str, Any]] = []
    for item in items:
        card = {key: item[key] for key in ("url", "width", "height") if item.get(key) is not None}
        # 카드·미리보기는 400px 썸네일로 받는다(124KB → 70KB). 갤러리는 원래 url 그대로.
        thumb = naver_place.thumbnail_sized(item["url"], 400)
        if thumb and thumb != item["url"]:
            card["thumb"] = thumb
        cards.append(card)
    return {
        "photos": cards,
        "total": photos.get("total"),
        "source": "naver_place",
        "attribution": {
            "provider": "naver",
            "display_name": "네이버 플레이스",
            "photo_uri": photos.get("source_url"),
        },
    }


def _source_photo_url(place: dict[str, Any]) -> str | None:
    """원본 게시물(인스타·유튜브) 썸네일 주소. https 주소만 쓴다.

    2026-12-17 서우 님: "사진이 안 뜨는 곳이 있으면 안 된다". 네이버 플레이스에서 찾지 못한
    가게(지점명 표기가 달라 매칭 실패, 좌표가 동네 중심으로만 찍힘 등)는 사진이 아예 비어
    기본 아이콘만 보였다. 그런 가게는 담을 때 받아 둔 **원본 게시물 썸네일**이라도 보여 준다.
    주소가 만료되면 앱은 다시 기본 아이콘으로 돌아갈 뿐이고, 저장·길찾기는 그대로 동작한다.
    """
    value = str(place.get("source_photo_url") or "").strip()
    return value if value.startswith("https://") and len(value) <= 2048 else None


def _source_photo_view(place: dict[str, Any]) -> dict[str, Any] | None:
    """원본 게시물 썸네일 한 장짜리 사진 구역. 없으면 `None`."""
    url = _source_photo_url(place)
    if not url:
        return None
    return {
        "photos": [{"url": url}],
        "total": 1,
        "source": "source_post",
        "attribution": None,
    }


def _venue_photos(place: dict[str, Any], owner_id: str | None = None) -> dict[str, Any] | None:
    """사진 여러 장(최대 6). **네이버 플레이스 사진만** 쓴다(2026-12-13 서우 님 결정).

    네이버에서 찾지 못하면(매칭 실패·사진 없음) 담을 때 받아 둔 원본 게시물 썸네일로 물러선다
    (2026-12-17). 둘 다 없으면 `None` — 앱은 카테고리 아이콘을 그린다.
    """
    return _photos_view((_naver_venue(place, owner_id) or {}).get("photos") or {}) or _source_photo_view(place)


def _venue_photo_lookup(place: dict[str, Any], owner_id: str | None = None) -> tuple[str | None, str | None]:
    """(사진 경로, `naver-{id}`). 사진이 없거나 부를 수 없으면 `(None, None)`.

    **네이버 플레이스 사진만** 서명한다(구글 Places 폴백 없음 — 2026-12-13 서우 님 결정).
    네이버에 사진이 없는 가게는 `photo_path: null`로 답하고 앱은 사진 자리를 비운다.
    """
    # 네이버는 주소가 없어도 이름 + 좌표로 찾아본다(링크로 담은 장소).
    if not naver_place.can_lookup(place):
        return _source_photo_url(place), None
    path, provider_id = _naver_photo(place, owner_id)
    if path:
        return path, provider_id
    # 네이버에서 찾지 못한 가게는 원본 게시물 썸네일로 물러선다(2026-12-17).
    return _source_photo_url(place), None


def _venue_photo_attribution(provider_id: str | None) -> dict[str, str] | None:
    """사진 출처(네이버 플레이스 장소 페이지). 키가 없으면 `None`.

    사진·메뉴는 **네이버 플레이스만** 쓰므로 출처도 하나다(2026-12-13 서우 님 결정).
    """
    if not provider_id or not provider_id.startswith("naver-"):
        return None
    naver_id = provider_id.removeprefix("naver-")
    if not naver_id.isdigit():
        return None
    return {
        "provider": "naver",
        "display_name": "네이버 플레이스",
        "photo_uri": f"https://m.place.naver.com/restaurant/{naver_id}/home",
    }


@app.get("/api/places/{place_id}/venue-photo")
def get_venue_photo(
    place_id: str,
    ctx: Annotated[auth.AuthContext, Depends(auth_context)],
    response: Response,
) -> dict[str, Any]:
    """매장 사진 주소(한 장)와 **출처 표시**.

    **네이버 플레이스 사진만** 준다(2026-12-13 서우 님 결정). 네이버에 사진이 없는 장소는
    `photo_path`·`attribution` 모두 `None` — 앱은 사진 자리를 비운다.
    """
    place = _place_for(ctx.owner_id, place_id)
    if not place:
        raise api_error(404, "not_found", "저장된 장소를 찾을 수 없습니다.")
    response.headers["Cache-Control"] = "private, no-store"
    path, provider_id = _venue_photo_lookup(place, ctx.owner_id)
    return {"photo_path": path, "attribution": _venue_photo_attribution(provider_id) if path else None}


@app.get("/api/places/{place_id}/venue-photos")
def get_venue_photos(
    place_id: str, ctx: Annotated[auth.AuthContext, Depends(auth_context)], response: Response,
) -> dict[str, Any]:
    """상세 사진 갤러리(최대 6장). **네이버 플레이스만** — 없으면 `null`(앱은 사진 자리를 비운다)."""
    place = _place_for(ctx.owner_id, place_id)
    if not place:
        raise api_error(404, "not_found", "저장된 장소를 찾을 수 없습니다.")
    response.headers["Cache-Control"] = "private, no-store"
    return {"venue_photos": _venue_photos(place, ctx.owner_id)}


def _live_venue_menu(place: dict[str, Any], owner_id: str | None = None) -> dict[str, Any] | None:
    """저장한 가게의 '살아 있는' 메뉴 — **네이버 플레이스만**(2026-12-13 서우 님 결정).

    예전에는 네이버에 메뉴가 없으면 헤이유미를 불렀다. 이제는 네이버 플레이스에 메뉴가 없으면
    `None`을 준다(앱은 메뉴 자리를 비운다). 착한가격업소(공공데이터) 메뉴는 `place_view`가
    장소 자체(`menus`)에 먼저 붙이므로 여기서는 다루지 않는다.
    """
    if not naver_place.can_lookup(place):
        return None
    return _menu_view((_naver_venue(place, owner_id) or {}).get("menus") or {})


def _menu_view(menus: dict[str, Any]) -> dict[str, Any] | None:
    """메뉴 구역(payload) → 앱이 그리는 메뉴. 가격 있는 항목이 없으면 `None`."""
    items = [item for item in menus.get("items") or [] if isinstance(item, dict) and item.get("price")]
    if not items:
        return None
    return {
        "menus": [
            {key: item[key] for key in ("name", "price", "price_text", "description", "image") if item.get(key) is not None}
            for item in items
        ],
        "menu_source": {
            "label": "네이버 플레이스",
            "url": menus.get("source_url") or "",
            "as_of": naver_place.menu_as_of(menus.get("updated_at")),
        },
    }


@app.get("/api/places/{place_id}/venue-bundle")
def get_venue_bundle(
    place_id: str, ctx: Annotated[auth.AuthContext, Depends(auth_context)], response: Response,
) -> dict[str, Any]:
    """상세 화면이 쓰는 사진·메뉴·영업시간을 **한 요청**에 준다(2026-12-13 초스피드).

    예전에는 앱이 세 요청을 동시에 보내고, 요청마다 인증·장소 조회가 원격 DB 왕복을 탔다
    (히트인데도 0.9초). 이제 한 번에 돌려주고, 캐시에 없을 때만 네이버를 한 번 부른다.
    응답 모양은 기존 세 엔드포인트의 필드 이름을 그대로 담는다(사진 `venue_photos`,
    메뉴 `venue_menu`, 영업시간 `opening_hours`, 카드 사진 `photo_path`).
    """
    place = _place_for(ctx.owner_id, place_id)
    if not place:
        raise api_error(404, "not_found", "저장된 장소를 찾을 수 없습니다.")
    response.headers["Cache-Control"] = "private, no-store"
    return _venue_bundle(place, ctx.owner_id)


class VenueBundleRequest(PlaceIdsRequest):
    """지도 선반입 요청. `PlaceIdsRequest`와 같고 최대 60곳(서버는 40곳까지만 처리)."""


@app.post("/api/places/venue-bundles")
def venue_bundles(
    payload: VenueBundleRequest,
    ctx: Annotated[auth.AuthContext, Depends(auth_context)],
    response: Response,
    background: BackgroundTasks,
) -> dict[str, Any]:
    """지도에 보이는 저장 장소들의 사진·메뉴·영업시간을 **한 요청**으로 준다.

    - 이미 받아 둔 곳은 바로 돌려준다(장소·캐시를 각각 한 번의 질의로 읽는다).
    - 아직 없는 곳은 `pending`에 넣고, 응답이 나간 뒤 백그라운드에서 몇 곳만 미리 받아 둔다
      (요청 하나가 네이버를 여럿 긁지 않게 6곳·6초 상한, `venue_naver` 한도·차단 상태를 그대로 따른다).
    - 제공처(Google)를 부르지 않는다 — 영업시간은 이미 받아 둔 값만 준다.
    """
    response.headers["Cache-Control"] = "private, no-store"
    ids = list(dict.fromkeys(place_id for place_id in payload.place_ids if place_id))[:_VENUE_BUNDLE_MAX]
    if not ids:
        return {"items": {}, "pending": []}
    places = db.get_places(ids, owner_id=ctx.owner_id)
    # 지도 목록에서 받은 장소 행을 잠깐 담아 둔다 — 앱이 곧바로 핀을 눌러도 장소 조회(DB 왕복)를
    # 다시 하지 않는다(2026-12-13: 첫 탭 0.60초 → 0.21초).
    for place in places.values():
        _place_memo_put(place, ctx.owner_id)
    rows_by_place = _cached_venue_rows(list(places.values()))
    items: dict[str, Any] = {}
    pending: list[str] = []
    for place_id in ids:
        place = places.get(place_id)
        if place is None:
            continue
        venue = rows_by_place.get(place_id) or {}
        items[place_id] = _bundle_from(place, venue, ctx.owner_id, allow_google=False)
        if not items[place_id]["ready"] and naver_place.can_lookup(place):
            pending.append(place_id)
    if pending and naver_place.enabled() and not naver_place.blocked():
        background.add_task(_warm_venue_bundles, pending[:_VENUE_BUNDLE_WARM_PER_REQUEST], ctx.owner_id)
    return {"items": items, "pending": pending}


@app.get("/api/places/{place_id}/venue-menu")
def get_venue_menu(
    place_id: str, ctx: Annotated[auth.AuthContext, Depends(auth_context)], response: Response,
) -> dict[str, Any]:
    place = _place_for(ctx.owner_id, place_id)
    if not place:
        raise api_error(404, "not_found", "저장된 장소를 찾을 수 없습니다.")
    response.headers["Cache-Control"] = "private, no-store"
    return {"venue_menu": _live_venue_menu(place, ctx.owner_id)}


@app.get("/api/places/{place_id}/opening-hours")
def get_opening_hours(
    place_id: str, ctx: Annotated[auth.AuthContext, Depends(auth_context)], response: Response,
) -> dict[str, Any]:
    """오늘 영업 중/휴무·주간 영업시간 안내.

    상호·주소가 확실히 맞는 한 지점만 Google Places에서 확인해 돌려준다. 키가 없거나
    사진과 같이 오프라인 모드면 `opening_hours: null` — 앱은 배지를 그리지 않는다.
    결과는 6시간 캐시해 상세 화면을 다시 열어도 제공처를 반복 호출하지 않는다.
    """
    place = _place_for(ctx.owner_id, place_id)
    if not place:
        raise api_error(404, "not_found", "저장된 장소를 찾을 수 없습니다.")
    response.headers["Cache-Control"] = "private, no-store"
    # 네이버가 브레이크타임·라스트오더·정기휴무까지 주므로 먼저 본다. 없으면 Google.
    naver_hours = naver_place.opening_hours(
        (_naver_venue(place, ctx.owner_id) or {}).get("hours"), fetched_at=db.timestamp(),
    )
    if naver_hours:
        return {"opening_hours": naver_hours}
    key = venue_hours.lookup_key()
    if not key:
        return {"opening_hours": None}
    # 6시간 캐시에 있는 장소는 제공처를 부르지 않으므로 한도에 세지 않는다.
    if not venue_hours.is_cached(place):
        _rate_limit("venue_hours", default_limit=30, owner_id=ctx.owner_id)
    with db.without_request_connection():
        hours = venue_hours.lookup_hours(place, key)
    return {"opening_hours": hours}


@app.post("/api/places/hours")
def batch_opening_hours(
    payload: PlaceIdsRequest, ctx: Annotated[auth.AuthContext, Depends(auth_context)], response: Response,
) -> dict[str, Any]:
    """여러 저장 장소의 영업시간을 한 번에 준다("지금 영업 중" 필터, #44).

    - 장소마다 따로 부르면 Google 한도(분당 30회)에 걸리므로 앱이 목록 단위로 묶어 부른다.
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
        with db.without_request_connection():
            items[place["id"]] = venue_hours.lookup_hours(place, key)
    return {"available": True, "items": items}


@app.get("/venue-photos/{token}", response_class=HTMLResponse, include_in_schema=False)
def render_venue_photo(token: str) -> HTMLResponse:
    provider_id = venue_photos.verified_photo_place_id(token)
    if not provider_id:
        raise api_error(404, "not_found", "매장 사진을 찾을 수 없습니다.")
    if provider_id.startswith("naver-"):
        # 네이버 사진은 웹뷰 위젯이 없으므로 이미지 주소로 바로 보낸다(앱·브라우저 공통).
        return RedirectResponse(url=f"/venue-photos/{token}/image?w=800", status_code=307)
    headers = {
        "Cache-Control": "no-store",
        "Referrer-Policy": "strict-origin-when-cross-origin",
    }
    key = venue_photos.browser_key()
    if not key:
        raise api_error(404, "not_found", "매장 사진을 찾을 수 없습니다.")
    script_query = urlencode({"key": key, "v": "weekly", "language": "ko", "loading": "async", "callback": "loadPhotos"})
    template = (STATIC_DIR / "venue-photos.html").read_text(encoding="utf-8")
    return HTMLResponse(template.replace("__PLACE_ID__", provider_id).replace("__SCRIPT_QUERY__", escape(script_query)), headers=headers)


@app.get("/venue-photos/{token}/image", include_in_schema=False)
def render_venue_photo_image(token: str, w: str | None = Query(default=None, max_length=8)) -> Response:
    """매장 사진을 이미지 바이트로 바로 준다(웹뷰 위젯 대신 일반 이미지).

    - 주소의 서명 토큰이 있어야만 열린다(앱이 `/api/places/{id}/venue-photo`로 먼저 받는다).
    - 같은 사진은 24시간 메모리에 담아 두어 상세를 다시 열어도 제공처를 부르지 않는다.
    - 실패하면 404 — 앱은 기존 웹뷰 표시로 한 번 더 시도한다.
    """
    provider_id = venue_photos.verified_photo_place_id(token)
    width = photo_thumbs.parse_width(w) or 800
    if provider_id and provider_id.startswith("naver-"):
        # 네이버 사진은 640px 썸네일을 그대로 프록시한다(원본 2.3MB → 70KB).
        with db.without_request_connection():
            url = _naver_photo_url(provider_id.removeprefix("naver-"))
            image = naver_place.thumbnail_image(url, width) if url else None
    elif provider_id and venue_photos.lookup_key():
        with db.without_request_connection():
            image = venue_photos.photo_image(provider_id, venue_photos.lookup_key(), width)
    else:
        image = None
    if image is None:
        raise api_error(404, "not_found", "매장 사진을 찾을 수 없습니다.")
    data, mime = image
    return Response(
        content=data,
        media_type=mime,
        # 사진 주소 토큰이 10분이면 만료되므로, 그보다 길게 브라우저에 붙들지 않는다.
        headers={"Cache-Control": "private, max-age=600"},
    )


@app.patch("/api/places/{place_id}")
def patch_place(
    place_id: str, payload: PlaceUpdate, ctx: Annotated[auth.AuthContext, Depends(auth_context)]
) -> dict[str, Any]:
    changes = payload.model_dump(exclude_unset=True)
    if not changes:
        raise api_error(400, "empty_body", "수정할 항목이 없습니다.")
    if changes.get("lat") is not None and changes.get("lng") is not None:
        changes.setdefault("coord_accuracy", "manual")
    if "lat" in changes and "lng" in changes and (changes["lat"] is None or changes["lng"] is None):
        changes["coord_accuracy"] = None
    updated = db.update_place(place_id, changes, owner_id=ctx.owner_id)
    if not updated:
        raise api_error(404, "not_found", "저장된 장소를 찾을 수 없습니다.")
    # 이름·주소·좌표가 바뀌면 네이버 조회 결과도 달라진다. 메모리에 담은 행을 바로 버린다.
    forget_place_memo(place_id)
    return place_view(updated)


# --------------------------------------------------------------------------- #
# 동선 짜기 (핀맵 보완): 저장한 2곳 이상으로 최적 방문 순서·거리·시간
# --------------------------------------------------------------------------- #
@app.post("/api/route", tags=["route"])
def plan_route(payload: RoutePlanRequest, ctx: Annotated[auth.AuthContext, Depends(auth_context)]) -> dict[str, Any]:
    """고른 장소들의 방문 순서를 최근접 이웃 + 2-opt로 정리해 준다.

    - 내 지도(소유자 범위)의 장소만 쓸 수 있다.
    - 좌표가 없는 장소가 있으면 `no_coords`로 알린다(지도에 그릴 수 없다).
    - 거리·시간은 직선 거리와 평균 속도로 계산한 어림값이다.
    """
    places: list[dict[str, Any]] = []
    missing: list[str] = []
    no_coords: list[str] = []
    for place_id in payload.place_ids:
        place = db.get_place(place_id, owner_id=ctx.owner_id)
        if place is None:
            missing.append(place_id)
            continue
        if place.get("lat") is None or place.get("lng") is None:
            no_coords.append(place.get("name") or place_id)
            continue
        places.append(place)
    if missing:
        raise api_error(404, "place_not_found", "고른 장소 중 내 지도에서 찾을 수 없는 곳이 있어요.")
    if no_coords:
        raise api_error(
            400,
            "no_coords",
            f"좌표가 없는 장소는 동선에 넣을 수 없어요: {', '.join(no_coords[:3])}. 위치를 먼저 고쳐 주세요.",
        )
    if len(places) < 2:
        raise api_error(400, "not_enough_places", "동선을 짜려면 장소를 2곳 이상 골라 주세요.")

    start = payload.start.model_dump() if payload.start else None
    plan = route_planner.plan_route(
        places, start=start, mode=payload.mode, return_to_start=payload.return_to_start
    )
    for stop in plan["stops"]:
        stop["route_links"] = map_links.route_links(stop["name"], stop["lat"], stop["lng"])
    plan["generated_at"] = db.timestamp()
    return plan


@app.post("/api/routes/directions", tags=["route"])
def plan_route_directions(
    payload: RouteDirectionsRequest, ctx: Annotated[auth.AuthContext, Depends(auth_context)]
) -> dict[str, Any]:
    """동선의 인접 구간마다 카카오 실제 길찾기(도보·대중교통·차)를 불러온다.

    - 게스트·로그인 토큰 모두 같은 `auth_context` 패턴을 쓴다(장소를 읽지 않으므로 소유자 범위는 없다).
    - `KAKAO_REST_API_KEY`가 없으면 `503 directions_unavailable` — 화면은 직선 거리 추정으로 폴백한다.
    - 한 구간이 실패하면 `status: "partial"`과 `failed_legs`를 남기고 성공 구간만 돌려준다.
      한도가 아닌 실패로 모든 구간이 실패하면 `502 directions_failed`.
    - 호출 한도: 계정(owner_id)·IP별 분당 20회, 수단별 전체 일일 예산 도보 800·대중교통 800·
      자동차 5,000회(KST 자정 초기화, DB `route_directions_daily_quota`에서 원자 차감 — 재시작·
      다중 프로세스·동시 요청에도 합산 유지). 캐시에 답한 구간은 세지 않고 실제 호출 시도(재시도 포함)만
      센다. 한도에 닿은 구간은 `failed_legs`에 `rate_limited`/`daily_budget_exceeded`를 남기고,
      모든 구간이 한도면 `200` with `status: "limited"`, `legs: []` — 화면은 직선 거리 추정을 유지한다.
    - 응답의 `path`는 `[[위도, 경도], …]`이고, 대중교통·차 `summary`에 환승·요금·택시비를 담는다.
    """
    stops = [stop.model_dump() for stop in payload.stops]
    try:
        result = route_directions.directions_for_stops(
            payload.mode,
            stops,
            owner_id=ctx.owner_id,
            client_ip=_request_ip.get() or None,
        )
    except route_directions.DirectionsUnavailable:
        raise api_error(
            503,
            "directions_unavailable",
            "실시간 길찾기를 지금은 쓸 수 없어요. 직선 거리로 안내할게요.",
        ) from None
    except route_directions.DirectionsFailed:
        raise api_error(
            502,
            "directions_failed",
            "실시간 길찾기를 불러오지 못했어요. 직선 거리로 안내할게요.",
        ) from None
    result["generated_at"] = db.timestamp()
    return result


@app.post("/api/courses/recommend", tags=["route"])
def recommend_courses(
    payload: CourseRecommendRequest, ctx: Annotated[auth.AuthContext, Depends(auth_context)]
) -> dict[str, Any]:
    """자연어 한 줄("오늘 대전 둔산동 데이트 코스 짜줘")로 코스 2~3개를 만든다.

    - 문장에서 동네·테마·분위기를 읽고, 내 저장한 곳 + 카카오 장소 검색을 조합한다.
    - 검색 키가 없거나 실패하면 저장한 곳만으로 코스를 만든다(오프라인에서도 동작).
    - 방문 순서는 `POST /api/route`와 같은 최근접 이웃 + 2-opt다.
    - 거리·시간은 직선 거리와 평균 속도로 계산한 어림값이다.
    """
    if (payload.lat is None) != (payload.lng is None):
        raise api_error(400, "no_location", "현재 위치를 쓰려면 위도와 경도를 함께 보내 주세요.")
    places = db.list_places(limit=300, owner_id=ctx.owner_id, include_samples=False)
    with db.without_request_connection():
        result = course_recommender.recommend_courses(
            payload.prompt,
            places=places,
            theme=payload.theme,
            lat=payload.lat,
            lng=payload.lng,
            mode=payload.mode,
            limit=payload.limit,
        )
    result["generated_at"] = db.timestamp()
    return result


# --------------------------------------------------------------------------- #
# 장소 사진 (핀맵 보완): 음식·분위기 사진 + 한줄 메모
# --------------------------------------------------------------------------- #
def _sniff_image_mime(raw: bytes) -> str | None:
    """파일 앞부분으로 실제 이미지 형식을 확인한다(선언한 mime을 그대로 믿지 않는다)."""
    if raw.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if raw.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if raw[:4] == b"RIFF" and raw[8:12] == b"WEBP":
        return "image/webp"
    if raw[4:8] == b"ftyp" and raw[8:12] in (b"heic", b"heix", b"hevc", b"hevx", b"mif1", b"msf1"):
        return "image/heic"
    return None


def _with_particle(word: str, with_final: str, without_final: str) -> str:
    """받침 여부에 맞는 조사를 붙인다("사진은"·"캡처는", "사진을"·"캡처를")."""
    last = word[-1:] or ""
    if "가" <= last <= "힣":
        has_final = (ord(last) - ord("가")) % 28 != 0
        return word + (with_final if has_final else without_final)
    return word + without_final


def _photo_max_mb() -> int:
    """사진 한 장 한도를 사람이 읽는 MB 로. (2_000_000B → 2MB, 1MB 로 내림하지 않는다)"""
    return max(1, round(db.PHOTO_MAX_BYTES / 1_000_000))


def _decode_image(data_base64: str, *, label: str = "사진") -> tuple[bytes, str]:
    """base64 → (원본 바이트, 실제 mime). 선언한 mime은 믿지 않고 앞부분으로 확인한다."""
    try:
        raw = base64.b64decode(data_base64, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise api_error(400, "invalid_photo", f"{label} 데이터를 읽지 못했어요. 다시 골라 주세요.") from exc
    if not raw:
        raise api_error(400, "invalid_photo", f"{label} 데이터가 비었어요.")
    if len(raw) > db.PHOTO_MAX_BYTES:
        raise api_error(
            413,
            "photo_too_large",
            f"{_with_particle(label, '은', '는')} 한 장에 {_photo_max_mb()}MB까지 올릴 수 있어요. "
            f"더 작은 {_with_particle(label, '을', '를')} 골라 주세요.",
        )
    mime = _sniff_image_mime(raw)
    if mime is None:
        raise api_error(400, "unsupported_photo", f"JPEG·PNG·WEBP·HEIC {label}만 올릴 수 있어요.")
    dimensions = photo_thumbs.image_dimensions(raw)
    if dimensions is not None and photo_thumbs.exceeds_pixel_limit(*dimensions):
        raise api_error(
            413,
            "photo_too_large",
            f"{_with_particle(label, '은', '는')} 픽셀이 너무 많아요. "
            f"가로×세로 {photo_thumbs.MAX_IMAGE_PIXELS // 1_000_000}MP 이하의 "
            f"{_with_particle(label, '을', '를')} 골라 주세요.",
        )
    return raw, mime


def _decode_photo(payload: PlacePhotoCreate) -> tuple[bytes, str]:
    return _decode_image(payload.data_base64)


def _prepare_photo_storage(payload: PlacePhotoCreate, *, label: str = "사진") -> tuple[bytes, str, str, int | None, int | None]:
    """업로드 사진을 검증하고 저장용으로 줄인다 → (바이트, mime, base64, 가로, 세로).

    큰 사진(긴 변 1200px 초과 또는 200KB 초과)은 `photo_thumbs.shrink_for_storage`로 다시
    인코딩해 Postgres에 원본이 그대로 쌓이지 않게 한다. 이미 작은 사진·줄이지 못하는
    형식(HEIC 등)은 원본과 클라이언트가 보낸 가로·세로를 그대로 쓴다.
    """
    raw, mime = _decode_image(payload.data_base64, label=label)
    shrunk = photo_thumbs.shrink_for_storage(raw, mime)
    if shrunk is None:
        return raw, mime, payload.data_base64, payload.width, payload.height
    data_base64 = base64.b64encode(shrunk.data).decode("ascii")
    return shrunk.data, shrunk.mime, data_base64, shrunk.width, shrunk.height


@app.post("/api/places/{place_id}/photos", status_code=201, tags=["photos"])
def add_place_photo(
    place_id: str, payload: PlacePhotoCreate, ctx: Annotated[auth.AuthContext, Depends(auth_context)]
) -> dict[str, Any]:
    """장소에 사진 한 장을 붙인다. 일반 사진·방문 사진 각각 장소당 5장까지."""
    if not db.get_place(place_id, owner_id=ctx.owner_id):
        raise api_error(404, "not_found", "저장된 장소를 찾을 수 없습니다.")
    raw, mime, data_base64, width, height = _prepare_photo_storage(payload)
    try:
        photo = db.add_place_photo(
            place_id,
            owner_id=ctx.owner_id,
            mime=mime,
            data_base64=data_base64,
            caption=(payload.caption or "").strip()[: db.PHOTO_CAPTION_MAX] or None,
            width=width,
            height=height,
            byte_size=len(raw),
            kind=payload.kind,
        )
    except ValueError as exc:
        label = "방문 사진" if payload.kind == "visit" else "사진"
        raise api_error(
            400, "photo_limit", f"{label}은 장소당 {db.PHOTO_MAX_PER_PLACE}장까지 붙일 수 있어요."
        ) from exc
    if photo is None:
        raise api_error(404, "not_found", "저장된 장소를 찾을 수 없습니다.")
    photos = db.photos_for_places([place_id]).get(place_id, [])
    visits = db.visit_photos_for_places([place_id]).get(place_id, [])
    return {
        "photo": photo, "photos": photos, "photo_count": len(photos),
        "visit_photos": visits, "visit_photo_count": len(visits),
    }


# 개인 사진(직접 올린 사진·방문 사진)은 남의 기기에 남지 않게 캐시를 금지한다.
# 사진 주소에는 서명이 붙지만, 공유 기기·계정 전환 뒤 이전 사진이 디스크 캐시에서 보이면 안 된다.
_PRIVATE_PHOTO_CACHE = "private, no-store"


@app.get("/api/photos/{photo_id}", tags=["photos"])
def get_place_photo(
    photo_id: str,
    ctx: Annotated[auth.AuthContext, Depends(optional_auth_context)],
    w: str | None = Query(default=None, max_length=8),
    s: str | None = Query(default=None, max_length=64, description="우리 API가 사진 주소에 붙여 준 서명"),
    e: int | None = Query(default=None, ge=0, description="그 서명의 만료 시각(유닉스 초)"),
) -> Response:
    """사진. **볼 수 있는 사람만, 유효한 동안만** 연다(2차 보안 점검 H4).

    - 올린 사람·장소 주인
    - 지금 공개 링크(장소 1곳 공유·공유 지도·공유 폴더)로 나간 장소의 사진
    - 그 장소가 후보로 올라간 파티의 멤버

    사진 id(24자 hex)만 아는 것으로는 열리지 않는다. `?w=200` 처럼 폭을 주면 카드용
    썸네일을 돌려준다(원본은 상세 화면에서 폭 없이). 잘못된 폭은 422 대신 원본으로 답한다.
    """
    photo = db.get_place_photo(photo_id)
    if photo is None:
        raise api_error(404, "not_found", "사진을 찾을 수 없습니다.")
    # 서명이 유효(만료 전)하거나, 지금 이 사진을 볼 수 있는 사람만 연다.
    if not auth.photo_signature_valid(photo_id, s, e) and not db.can_view_place_photo(
        photo, ctx.owner_id if ctx else None
    ):
        # 있는지 없는지도 알려 주지 않는다(남의 사진 탐색 방지).
        raise api_error(404, "not_found", "사진을 찾을 수 없습니다.")
    try:
        raw = base64.b64decode(photo["data_base64"])
    except (binascii.Error, ValueError) as exc:
        raise api_error(500, "invalid_photo", "저장된 사진을 읽지 못했어요.") from exc
    width = photo_thumbs.parse_width(w)
    thumb = photo_thumbs.thumbnail(photo_id, raw, photo["mime"], width) if width else None
    if thumb is not None:
        return Response(
            content=thumb.data,
            media_type=thumb.mime,
            headers={"Cache-Control": _PRIVATE_PHOTO_CACHE},
        )
    return Response(
        content=raw,
        media_type=photo["mime"],
        headers={"Cache-Control": _PRIVATE_PHOTO_CACHE},
    )


@app.delete("/api/places/{place_id}/photos/{photo_id}", tags=["photos"])
def delete_place_photo(
    place_id: str, photo_id: str, ctx: Annotated[auth.AuthContext, Depends(auth_context)]
) -> dict[str, Any]:
    if not db.delete_place_photo(photo_id, place_id, owner_id=ctx.owner_id):
        raise api_error(404, "not_found", "사진을 찾을 수 없습니다.")
    photos = db.photos_for_places([place_id]).get(place_id, [])
    visits = db.visit_photos_for_places([place_id]).get(place_id, [])
    return {
        "deleted": True, "id": photo_id, "photos": photos, "photo_count": len(photos),
        "visit_photos": visits, "visit_photo_count": len(visits),
    }


@app.delete("/api/places/{place_id}")
def delete_place(place_id: str, ctx: Annotated[auth.AuthContext, Depends(auth_context)]) -> dict[str, Any]:
    if not db.delete_place(place_id, owner_id=ctx.owner_id):
        raise api_error(404, "not_found", "저장된 장소를 찾을 수 없습니다.")
    forget_place_memo(place_id)
    return {"deleted": True, "id": place_id}


@app.post("/api/places/batch-delete")
def batch_delete_places(
    payload: PlaceIdsBulkRequest, ctx: Annotated[auth.AuthContext, Depends(auth_context)],
) -> dict[str, Any]:
    """여러 장소를 한 번에 지운다(#11 다중 선택). 내 장소만 지우고, 없는 id 는 `missing` 으로 돌려준다."""
    deleted: list[str] = []
    missing: list[str] = []
    for place_id in dict.fromkeys(payload.place_ids):
        if db.delete_place(place_id, owner_id=ctx.owner_id):
            deleted.append(place_id)
        else:
            missing.append(place_id)
    for place_id in deleted:
        forget_place_memo(place_id)
    return {"deleted": deleted, "missing": missing, "count": len(deleted)}



# --------------------------------------------------------------------------- #
# Durable analysis jobs (local single-worker development mode)
# --------------------------------------------------------------------------- #
_SHARE_EXTENSION_ISSUER = "pinmap-ios-share"


def _resolve_share_folder_id(owner: str | None, folder_id: str | None, new_folder_name: str | None) -> str | None:
    """공유 시트에서 고른 폴더 id. 새 폴더 이름을 적어 보냈으면 그 이름의 폴더를 만들거나 재사용한다.

    - 폴더 생성은 확장이 아니라 서버가 계정에 한다(공유 확장 자격증명에는 폴더 생성 권한을 넣지 않는다).
    - 같은 이름의 내 폴더가 이미 있으면 새로 만들지 않고 그 폴더에 담는다(재전송·재공유로 폴더가 쌓이지 않게).
    - 만들지 못해도 공유 자체는 폴더 없이 접수한다(장소를 잃지 않는다).
    """
    if folder_id:
        return folder_id
    name = (new_folder_name or "").strip()
    if not owner or not name:
        return folder_id
    name = name[:40]
    try:
        return db.create_collection(owner, name, reuse_owned_title=True)["id"]
    except Exception:
        LOGGER.debug("share new folder create failed", exc_info=True)
        return None


@app.post("/api/place-analysis-jobs/ios-share/registration")
def register_ios_share(payload: ShareExtensionRegistration, ctx: Annotated[auth.AuthContext, Depends(auth_context)]) -> dict[str, str]:
    user = require_user(ctx)
    now = int(time.time())
    return {"credential": auth.encode_jwt({
        "iss": _SHARE_EXTENSION_ISSUER, "sub": user["id"], "iat": now,
        "exp": now + 30 * 86400, "push": payload.push_token,
    })}


@app.get("/api/place-analysis-jobs/ios-share/folders")
def ios_share_folders(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)],
) -> dict[str, Any]:
    """iOS 공유 확장이 공유 시트 안에서 고를 폴더 목록. 공유 전용 토큰으로 받는다."""
    if not credentials:
        raise api_error(401, "unauthorized", "땅콩 앱에서 공유를 먼저 준비해 주세요.")
    claims = auth.decode_hs256_jwt(credentials.credentials, issuer=_SHARE_EXTENSION_ISSUER)
    owner = claims.get("sub")
    if not isinstance(owner, str) or not db.get_user(owner):
        raise api_error(401, "unauthorized", "땅콩 앱에서 공유를 먼저 준비해 주세요.")
    items = [
        {
            "id": folder["id"], "title": folder["title"], "emoji": folder["emoji"], "color": folder["color"],
            # 시트의 폴더 줄에 'N개 장소'와 '최근' 순서를 그리기 위해 함께 준다(2026-12-21).
            "place_count": len(db.collection_place_ids(folder["id"])),
            "updated_at": folder.get("updated_at"),
            "is_owner": folder.get("user_id") == owner,
        }
        for folder in db.list_collections(owner)
    ]
    return {"items": items, "total": len(items)}


@app.post("/api/place-analysis-jobs/ios-share")
def create_ios_share(payload: PlaceAnalysisJobCreate, credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)]) -> JSONResponse:
    if not credentials:
        raise api_error(401, "unauthorized", "땅콩 앱에서 공유를 먼저 준비해 주세요.")
    claims = auth.decode_hs256_jwt(credentials.credentials, issuer=_SHARE_EXTENSION_ISSUER)
    owner = claims.get("sub")
    if not isinstance(owner, str) or not db.get_user(owner):
        raise api_error(401, "unauthorized", "땅콩 앱에서 공유를 먼저 준비해 주세요.")
    if not runnable_input(payload.url, payload.text):
        raise api_error(400, "empty_input", "공유할 링크나 문구를 찾지 못했어요.")
    _require_safe_url(payload.url)
    prefix = 'iospush' if claims.get('push') else 'iosshare'
    key = f"{prefix}_{payload.idempotency_key}"
    # iOS 공유는 서버가 장소를 확실히 찾으면(엄격한 자동 저장 게이트 통과) 곧바로 내 지도에
    # 저장한다. 불확실하거나 여러 곳·비장소·해외이면 저장하지 않고 '확인 필요'로 남긴다.
    folder_id = _resolve_share_folder_id(owner, payload.folder_id, payload.new_folder_name)
    job, duplicate = place_analysis_jobs.create(
        owner, payload.url, payload.text, key, manual_save=False, folder_id=folder_id, ios_share=True,
    )
    if push_token := claims.get("push"):
        # 이미 저장된 링크를 다시 공유한 것이면 알림도 '저장 완료'가 아닌 확인 안내로 보낸다.
        # 앱이 같은 공유를 먼저 재전송해 새 핀을 만들었으면 지연 도착한 확장도 같은 접수다.
        # 별도 공유(새 접수번호), 기존 장소와 수동 저장은 확인 화면을 유지한다.
        same_delivery = (
            job.get("idempotency_key") in {payload.idempotency_key, key, f"iosshare_{payload.idempotency_key}"}
            and (job.get("result") or {}).get("auto_save") == "created"
        )
        analysis_push.enqueue(
            job["id"], key, push_token,
            duplicate=bool(duplicate and job.get("saved_place_id") and not same_delivery),
        )
        # 유휴 워커는 몇 초 쉬었다 깨므로, 푸시 알림 예약이 들어오면 바로 깨워 보낸다.
        place_analysis_jobs.wake_worker()
    return JSONResponse({"job_id": job["id"]}, status_code=200 if duplicate else 202)


@app.post("/api/place-analysis-jobs")
def create_place_analysis_job(payload: PlaceAnalysisJobCreate, ctx: Annotated[auth.AuthContext, Depends(auth_context)]) -> JSONResponse:
    url = (payload.url or "").strip() or None
    text = (payload.text or "").strip() or None
    if not runnable_input(url, text):
        raise api_error(400, "empty_input", "링크나 캡션을 붙여넣어 주세요.")
    _require_safe_url(url)
    _rate_limit("analysis_job", owner_id=ctx.owner_id)
    ios_share = payload.source == "ios_share"
    folder_id = _resolve_share_folder_id(ctx.owner_id, payload.folder_id, payload.new_folder_name)
    job, duplicate = place_analysis_jobs.create(
        ctx.owner_id, url, text, payload.idempotency_key,
        manual_save=payload.manual_save and not ios_share, folder_id=folder_id, ios_share=ios_share,
    )
    return JSONResponse({"job": job, "duplicate": duplicate}, status_code=200 if duplicate else 202)

@app.get("/api/place-analysis-jobs")
def list_place_analysis_jobs(ctx: Annotated[auth.AuthContext, Depends(auth_context)]) -> dict[str, Any]:
    items = place_analysis_jobs.list_for_owner(ctx.owner_id)
    return {"items": items, "total": len(items)}

@app.get("/api/place-analysis-jobs/{job_id}")
def get_place_analysis_job(job_id: str, ctx: Annotated[auth.AuthContext, Depends(auth_context)]) -> dict[str, Any]:
    job = place_analysis_jobs.get(job_id, ctx.owner_id)
    if not job:
        raise api_error(404, "not_found", "분석 작업을 찾을 수 없습니다.")
    return {"job": job}

@app.post("/api/place-analysis-jobs/{job_id}/retry")
def retry_place_analysis_job(job_id: str, payload: PlaceAnalysisJobRetry, ctx: Annotated[auth.AuthContext, Depends(auth_context)]) -> dict[str, Any]:
    job = place_analysis_jobs.retry(job_id, ctx.owner_id, payload.text)
    if not job:
        raise api_error(404, "not_found", "분석 작업을 찾을 수 없습니다.")
    return {"job": job}

@app.post("/api/place-analysis-jobs/{job_id}/cancel")
def cancel_place_analysis_job(job_id: str, ctx: Annotated[auth.AuthContext, Depends(auth_context)]) -> dict[str, Any]:
    job = place_analysis_jobs.cancel(job_id, ctx.owner_id)
    if not job:
        raise api_error(404, "not_found", "분석 작업을 찾을 수 없습니다.")
    return {"job": job}

@app.post("/api/place-analysis-jobs/{job_id}/save")
def save_place_analysis_job(job_id: str, payload: PlaceCreate, ctx: Annotated[auth.AuthContext, Depends(auth_context)]) -> dict[str, Any]:
    saved = place_analysis_jobs.save(job_id, ctx.owner_id, payload.model_dump())
    if not saved:
        raise api_error(404, "not_found", "분석 작업을 찾을 수 없습니다.")
    place, created, job_row = saved
    # 공유 시트에서 고른 폴더가 있으면 저장 직후 그 폴더에 담는다(권한이 없으면 조용히 건너뛴다).
    # 저장할 때 받은 작업 행(`job_row`)을 쓰므로 작업을 다시 조회하지 않는다(원격 왕복 1회 절약).
    folder = None
    folder_id = job_row.get("folder_id")
    if folder_id:
        if db.collection_add_places(folder_id, [place["id"]], ctx.owner_id):
            folder = db.get_collection(folder_id, ctx.owner_id)
    return {
        "place": place_view(place), "created": created,
        **({"folder": {"id": folder["id"], "title": folder["title"], "color": folder["color"]}} if folder else {}),
    }

# --------------------------------------------------------------------------- #
# 인스타 추출
# --------------------------------------------------------------------------- #
@app.post("/api/places/extract")
def extract_place(payload: ExtractRequest, ctx: Annotated[auth.AuthContext, Depends(auth_context)]) -> dict[str, Any]:
    url = (payload.url or "").strip() or None
    text = (payload.text or "").strip() or None
    if not runnable_input(url, text):
        raise api_error(400, "empty_input", "링크나 캡션을 붙여넣어 주세요.")
    _require_safe_url(url)
    _rate_limit("place_extract", owner_id=ctx.owner_id)

    # 수익화: OpenAI 분석을 실제로 부를 때만 하루 무료 횟수를 센다(규칙만으로 끝나면 무제한).
    # 3차 C: 같은 호출의 usage(토큰) 숫자를 계정·하루 칸에 더한다(본문은 저장하지 않는다).
    gate = billing.ai_gate(ctx.user)

    def before_ai() -> None:
        # 한도 차감은 DB를 쓰지만, 그 직후의 OpenAI 호출 동안 연결을 쥐지 않게 바로 돌려준다.
        if gate is not None:
            with db.without_request_connection():
                gate()

    # 긴 분석(외부 크롤링·OpenAI) 동안 요청 스코프 DB 연결을 쥐지 않는다.
    with ai_usage.collect((ctx.user or {}).get("id"), endpoint="places/extract"):
        with db.without_request_connection():
            result = extractor.extract_place(url=url, text=text, before_ai=before_ai)
    draft = result["draft"]

    # 좌표가 없고 지역을 알면 한 번 더 시도(오프라인 사전)
    # 11차 A: 비장소 게시물 가드가 좌표를 비운 경우에는 되살리지 않는다.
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

    # 해외 오배치 안전장치(3차 A): 위 재시도가 국내 좌표를 다시 붙였을 수 있으므로 한 번 더 본다.
    overseas.guard_result(result, text, url)
    result["draft"] = draft
    result["saved"] = None

    if payload.save:
        data = {**draft}
        # 추출 초안은 세부 업종을 `category_detail`로 두고, 저장 컬럼은 `sub_category`다(5차 점검 F3).
        data["sub_category"] = data.get("sub_category") or data.get("category_detail")
        if data.get("source_platform") not in extractor.SOURCE_LABELS or data.get("source_platform") == "none":
            data["source_platform"] = None
        # 자유 태그(Central Save): 사전 밖의 말도 살린다(길이·개수만 정리).
        data["tags"] = normalize_tags(data.get("tags"))
        data["menus"] = [{"name": item["name"], "price": item.get("price")} for item in data.get("menus", [])]
        # 같은 가게를 이미 저장했으면 새로 쌓지 않는다.
        existing = db.find_duplicate_place(data, owner_id=ctx.owner_id)
        saved = existing if existing is not None else db.create_place(data, owner_id=ctx.owner_id)
        result["saved"] = place_view(saved)
        result["duplicate"] = existing is not None

    return result


@app.post("/api/places/extract-many", tags=["captures"])
def extract_many_places(
    payload: MultiExtractRequest, ctx: Annotated[auth.AuthContext, Depends(auth_context)],
) -> dict[str, Any]:
    """한 게시물에서 여러 장소 후보를 찾는다(앱에서 체크해 한 번에 담기)."""
    url = (payload.url or "").strip() or None
    text = (payload.text or "").strip() or None
    if not runnable_input(url, text):
        raise api_error(400, "empty_input", "링크나 캡션을 붙여넣어 주세요.")
    _require_safe_url(url)
    _rate_limit("multi_extract", owner_id=ctx.owner_id)
    with db.without_request_connection():
        return multi_place.extract_many(url, text, payload.limit)


# --------------------------------------------------------------------------- #
# 캡처로 담기 (Central Save + 피드맵): 스크린샷 최대 10장 → 후보 → 한 번에 저장
# --------------------------------------------------------------------------- #
@app.post("/api/places/extract-captures", tags=["captures"])
def extract_captures(
    payload: CaptureExtractRequest, ctx: Annotated[auth.AuthContext, Depends(auth_context)]
) -> dict[str, Any]:
    """캡처 1~10장에서 장소 후보를 만든다.

    AI 일일 한도는 **사진 2장당 1회(올림)**로 센다(1~2장=1회, 3~4장=2회 … 10장=5회).

    - `text_hint`가 없고 `OPENAI_API_KEY`가 있으면 캡처 이미지를 비전으로 읽고,
      읽은 이름+지역을 카카오 로컬 검색으로 맞춘다(`provider: openai_vision`).
    - 키가 없으면 OCR 엔진, 그것도 없으면 `text_hint`·
ame_hint`만 쓴다(오프라인 폴백).
      그것도 없으면 "상호명을 넣어 주세요" 후보를 준다(앱의 일괄 확인 카드가 채운다).
    - 이미지는 검증(형식·2MB)만 하고 응답에 되돌려주지 않는다. 앱이 들고 있다가 저장할 때 사진으로 붙인다.
    """
    # 라우트 분당 한도(3차 B). ad_free 계정의 '무제한'은 AI를 실제로 부르는 양을 막지
    # 않으므로, 하루 차감 방식은 그대로 두고 요청 빈도만 다른 AI 엔드포인트와 같게 막는다.
    _rate_limit("extract_captures", owner_id=ctx.owner_id)
    engine = capture.ocr_engine()
    # 캡처 여러 장은 한 번의 분석으로 본다. 다만 요청 1번을 1회로 세면 10장을 1회에 읽는 악용이
    # 생기므로 사진 2장당 1회(올림)로 차감한다: 1~2장=1회, 3~4장=2회 … 10장=5회.
    # 장당 8초까지 걸리는 비전 읽기를 한 장씩 줄 세우면 앱 타임아웃을 넘기므로 병렬로 읽는다(F2).
    ai_gate = billing.ai_gate(ctx.user, units=billing.capture_quota_units(len(payload.captures)))

    def before_ai() -> None:
        if ai_gate is not None:
            with db.without_request_connection():
                ai_gate()

    jobs: list[dict[str, Any]] = []
    mimes: list[str] = []
    for index, image in enumerate(payload.captures):
        raw, mime = _decode_image(image.data_base64, label="캡처")
        mimes.append(mime)
        jobs.append({
            "index": index,
            "raw": raw,
            "mime": mime,
            "text_hint": image.text_hint,
            "name_hint": image.name_hint,
        })
    with ai_usage.collect((ctx.user or {}).get("id"), endpoint="places/extract-captures") as usage:
        with db.without_request_connection():
            items = capture.extract_capture_batch(jobs, engine=engine, before_ai=before_ai, usage=usage)
    for item, image, mime in zip(items, payload.captures, mimes, strict=True):
        item["photo"] = {"mime": mime, "width": image.width, "height": image.height}

    warnings: list[str] = []
    vision_used = any(item["text_source"] == "vision" for item in items)
    if engine is None and not vision_used:
        warnings.append(capture.OCR_UNAVAILABLE_HINT)
    found = sum(1 for item in items if item["has_name"])
    body: dict[str, Any] = {
        "provider": "openai_vision" if vision_used else (engine or "offline_rules"),
        "ocr_available": engine is not None,
        "count": len(items),
        "named_count": found,
        "items": items,
        "warnings": list(dict.fromkeys(warnings)),
    }
    # AI 일일 한도에 막힌 캡처가 있으면 빈 카드로 덮지 않고 한도 신호를 함께 돌려준다.
    # (앱은 이 신호로 AiQuotaSheet를 띄우고, AI 없이 읽은 카드는 그대로 보여 준다.)
    ai_limit = getattr(items, "ai_limit", None)
    if ai_limit:
        body["ai_limit"] = ai_limit
    return body


@app.post("/api/places/batch", status_code=201, tags=["captures"])
def create_places_batch(
    payload: BatchCreateRequest, background: BackgroundTasks,
    ctx: Annotated[auth.AuthContext, Depends(auth_context)],
) -> dict[str, Any]:
    """후보 여러 곳을 한 번에 내 지도에 담는다(최대 10곳).

    - 항목마다 실패를 따로 기록하고 나머지는 계속 저장한다(부분 성공).
    - `skip_existing`이면 같은 가게(정규화 키)가 이미 있을 때 새로 만들지 않고 `skipped`로 알린다.
    - `photo`가 있으면 그 장소의 사진(첫 장)으로 붙인다 — 캡처 원본이 "왜 저장했는지"를 남긴다.
    """
    created: list[dict[str, Any]] = []
    skipped: list[dict[str, Any]] = []
    failed: list[dict[str, Any]] = []

    for index, item in enumerate(payload.items):
        try:
            data = item.place.model_dump()
            if data.get("lat") is None or data.get("lng") is None:
                lat, lng, accuracy = geocode.geocode(data["name"], data.get("region"), data.get("address"))
                if lat is not None and lng is not None:
                    data.update({"lat": lat, "lng": lng, "coord_accuracy": data.get("coord_accuracy") or accuracy})
            if data.get("coord_accuracy") is None and data.get("lat") is not None:
                data["coord_accuracy"] = "approx"
            overseas.guard_draft(data, data.get("name"), data.get("region"), data.get("address"))

            if payload.skip_existing:
                place, duplicate = _create_place_once(data, owner_id=ctx.owner_id)
                if duplicate:
                    skipped.append({"index": index, "place_id": place["id"], "name": place["name"]})
                    continue
            else:
                place = db.create_place(data, owner_id=ctx.owner_id)
            if item.photo is not None:
                raw, mime, data_base64, width, height = _prepare_photo_storage(item.photo, label="캡처")
                db.add_place_photo(
                    place["id"],
                    owner_id=ctx.owner_id,
                    mime=mime,
                    data_base64=data_base64,
                    caption=(item.photo.caption or "캡처로 저장")[: db.PHOTO_CAPTION_MAX],
                    width=width,
                    height=height,
                    byte_size=len(raw),
                )
                place = db.get_place(place["id"], owner_id=ctx.owner_id) or place
            created.append(place_view(place))
        except HTTPException as exc:
            detail = exc.detail if isinstance(exc.detail, dict) else {}
            error = detail.get("error") if isinstance(detail, dict) else {}
            failed.append(
                {
                    "index": index,
                    "code": (error or {}).get("code", "invalid_item"),
                    "message": (error or {}).get("message", "이 항목은 저장하지 못했어요."),
                }
            )
        except ValueError as exc:
            failed.append({"index": index, "code": "photo_limit", "message": str(exc)})

    # 저장한 곳의 사진·메뉴·영업시간을 응답 뒤 백그라운드로 미리 받아 둔다.
    _schedule_naver_prefetch(background, created, ctx.owner_id)
    return {
        "created": created,
        "skipped": skipped,
        "failed": failed,
        "count": len(created),
        "skipped_count": len(skipped),
        "failed_count": len(failed),
        "total": len(payload.items),
    }


# --------------------------------------------------------------------------- #
# 기분별 추천 (소유자 범위)
# --------------------------------------------------------------------------- #
@app.get("/api/recommendations")
def recommendations(
    ctx: Annotated[auth.AuthContext, Depends(auth_context)],
    mood: str | None = Query(default=None),
    limit: int = Query(default=3, ge=1, le=10),
) -> dict[str, Any]:
    places = db.list_places(limit=500, owner_id=ctx.owner_id)
    if not places:
        return {"mood": recommender.normalize_mood(mood), "mood_label": "저장한 곳이 없어요", "items": []}
    result = recommender.recommend(places, mood=mood, limit=limit)
    result["items"] = [{**item, "place": place_view(item["place"])} for item in result["items"]]
    return result


# --------------------------------------------------------------------------- #
# 나의 기록(3단계 #19) · 계절 테마(#29) · 발견 추천(#48) · 또 갈래요 취향(#57)
# --------------------------------------------------------------------------- #
def _month_now() -> int:
    return date.today().month


def _public_discovery_places(limit: int = 60) -> list[dict[str, Any]]:
    """발견에 쓸 **공개** 장소. 여러 사람(2명 이상)이 담은 곳만, 없으면 에디터 후보."""
    places: list[dict[str, Any]] = []
    seen: set[str] = set()
    items = db.rankings(limit=limit * 2, period="all", min_users=discovery.DISCOVERY_MIN_SAVERS)
    for item in items:
        place = db.representative_place(item["key"])
        if place is None or place["id"] in seen:
            continue
        seen.add(place["id"])
        places.append({**place, "save_count": int(item.get("save_count") or 0), "key": item["key"]})
        if len(places) >= limit:
            return places
    if ranking_seed.enabled():
        for candidate in ranking_seed.build(limit):
            if candidate["key"] in seen:
                continue
            seen.add(candidate["key"])
            places.append(
                {
                    **candidate,
                    "id": candidate["key"],
                    "is_sample": False,
                    "visited": False,
                    "status": "before",
                    "created_at": db.timestamp(),
                }
            )
            if len(places) >= limit:
                break
    return places


def _discovery_item(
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
    view = place_view(place) if own else public_place_view(place)
    view.update(
        {
            "id": view.get("id") or key,
            "reason": reason,
            "source": source,
            "key": key,
            "save_count": int(place.get("save_count") or 0),
            "already_saved": bool(key and key in saved_keys),
            "my_place_id": saved_keys.get(key) if key else None,
        }
    )
    return view


def _saved_keys(owner_id: str | None, places: list[dict[str, Any]]) -> dict[str, str]:
    keys = [str(place.get("canonical_place_key") or place.get("key")) for place in places]
    keys = [key for key in keys if key]
    return db.saved_place_ids(keys, owner_id=owner_id)


@app.get("/api/records", tags=["records"])
def my_records(ctx: Annotated[auth.AuthContext, Depends(auth_context)]) -> dict[str, Any]:
    """나의 기록(#19): 저장·방문·또 갈래요 + 동네/카테고리/월별 분포 + 최근 방문."""
    data = db.records(ctx.owner_id)
    totals = data["totals"]
    visits = [
        {
            "place": place_view(item, visit_photos=[]),
            "visited_at": item.get("visited_at"),
            "visit_verdict": item.get("visit_verdict"),
            "visit_note": item.get("visit_note"),
        }
        for item in data["recent_visits"]
    ]
    return {
        **data,
        "totals": {**totals, "again": totals.get("love", 0)},
        "recent_visits": visits,
        "share_text": (
            f"땅콩 기록 · 저장 {totals.get('saved', 0)}곳 · 방문 {totals.get('visited', 0)}곳"
            f" · 또 갈래요 {totals.get('love', 0)}곳"
        ),
    }


@app.get("/api/themes", tags=["discover"])
def list_themes(month: int | None = Query(default=None, ge=1, le=12)) -> dict[str, Any]:
    """계절·큐레이션 테마(#29). 이번 달 테마가 앞에 온다."""
    picked = month or _month_now()
    return {"month": picked, "themes": discovery.themes_for_month(picked)}


@app.get("/api/themes/{theme_id}", tags=["discover"])
def get_theme(
    theme_id: str,
    ctx: Annotated[auth.AuthContext, Depends(auth_context)],
    limit: int = Query(default=12, ge=1, le=30),
) -> dict[str, Any]:
    """테마 하나에 맞는 장소. 내 저장 장소를 먼저, 모자라면 공개 장소(여러 명이 담은 곳)로 채운다."""
    theme = discovery.THEME_BY_ID.get(theme_id)
    if theme is None:
        raise api_error(404, "theme_not_found", "없는 테마예요.")
    saved = db.list_places(limit=400, owner_id=ctx.owner_id, include_samples=False)
    picked = discovery.theme_places(theme, saved, limit=limit)
    saved_keys = _saved_keys(ctx.owner_id, picked)
    items = [
        {**_discovery_item(place, reason=f"{theme['title']} · 내 지도", source="saved", saved_keys=saved_keys, own=True),
         "already_saved": True, "my_place_id": place["id"]}
        for place in picked
    ]
    if len(items) < limit:
        public = _public_discovery_places(80)
        extra = discovery.theme_places(
            theme, public, limit=limit - len(items), exclude_ids=[place["id"] for place in picked]
        )
        public_keys = _saved_keys(ctx.owner_id, extra)
        items.extend(
            _discovery_item(
                place,
                reason=f"{theme['title']} · {place.get('region') or '공개'}",
                source="public",
                saved_keys=public_keys,
            )
            for place in extra
        )
    return {
        **discovery.theme_view(theme, seasonal=_month_now() in theme.get("months", ())),
        "items": items,
        "total": len(items),
    }


@app.get("/api/recommendations/taste", tags=["discover"])
def taste_recommendations(
    ctx: Annotated[auth.AuthContext, Depends(auth_context)],
    limit: int = Query(default=6, ge=1, le=20),
) -> dict[str, Any]:
    """'또 갈래요' 취향으로 아직 안 가 본 곳을 다시 추천한다(#57)."""
    places = db.list_places(limit=500, owner_id=ctx.owner_id, include_samples=False)
    profile = discovery.taste_profile(places)
    picked = discovery.recommend_by_taste(places, profile, limit=limit)
    items = [
        {**entry, "place": place_view(entry["place"])} for entry in picked
    ]
    if profile.get("loved_count") and len(items) < limit:
        saved_keys = _saved_keys(ctx.owner_id, places)
        public = [
            {**place, "visited": False, "status": "before"}
            for place in _public_discovery_places(80)
            if place["id"] not in {item["place"]["id"] for item in items}
            and not (place.get("canonical_place_key") and place["canonical_place_key"] in saved_keys)
        ]
        extra = discovery.recommend_by_taste(public, profile, limit=limit - len(items))
        # 공개 풀에서 고른 곳은 다른 사람의 기록이므로 공개 뷰로만 내보낸다.
        items.extend({**entry, "place": public_place_view(entry["place"])} for entry in extra)
    return {
        "profile": profile,
        "items": items[:limit],
        "total": len(items[:limit]),
        "message": (
            None
            if profile.get("loved_count")
            else "다녀온 곳에 '또 갈래요'를 남기면 취향에 맞는 새 곳을 골라 드려요."
        ),
    }


@app.get("/api/discover", tags=["discover"])
def discover_feed(
    request: Request,
    ctx: Annotated[auth.AuthContext, Depends(auth_context)],
    lat: float | None = Query(default=None, ge=-90, le=90),
    lng: float | None = Query(default=None, ge=-180, le=180),
    limit: int = Query(default=6, ge=1, le=20),
) -> dict[str, Any]:
    """둘러보기 피드(#48·#50). 테마·핫플·새 곳·내 주변·또 갈래요·친구 지도를 한 번에 준다."""
    if (lat is None) != (lng is None):
        raise api_error(400, "no_location", "가까운 곳을 보려면 위도와 경도를 함께 보내 주세요.")
    public = _public_discovery_places(80)
    saved = db.list_places(limit=500, owner_id=ctx.owner_id, include_samples=False)
    profile = discovery.taste_profile(saved)
    saved_keys = _saved_keys(ctx.owner_id, public)

    hot = [
        _discovery_item(place, reason=discovery.discovery_reason("hot", place), source="public", saved_keys=saved_keys)
        for place in public[:limit]
    ]
    fresh = sorted(public, key=lambda place: str(place.get("created_at") or ""), reverse=True)[:limit]
    new_items = [
        _discovery_item(place, reason=discovery.discovery_reason("new", place), source="public", saved_keys=saved_keys)
        for place in fresh
    ]
    nearby: list[dict[str, Any]] = []
    if lat is not None and lng is not None:
        measured = [
            (geo.distance_meters(lat, lng, place["lat"], place["lng"]), place)
            for place in public
            if place.get("lat") is not None and place.get("lng") is not None
        ]
        measured = [pair for pair in measured if pair[0] is not None and pair[0] <= 5000]
        measured.sort(key=lambda pair: pair[0])
        nearby_keys = _saved_keys(ctx.owner_id, [place for _, place in measured[:limit]])
        for distance, place in measured[:limit]:
            item = _discovery_item(
                place, reason=discovery.discovery_reason("nearby", place), source="public", saved_keys=nearby_keys
            )
            item["distance_m"] = int(round(distance))
            item["distance_label"] = geo.distance_label(distance)
            nearby.append(item)

    taste = discovery.recommend_by_taste(saved, profile, limit=limit)
    taste_items = [{**entry, "place": place_view(entry["place"])} for entry in taste]

    base_url = str(request.base_url)
    friends = []
    for collection in db.friend_collections(ctx.owner_id, limit=4):
        friends.append(
            {
                "title": collection["title"],
                "slug": collection["slug"],
                "owner_name": collection.get("owner_name"),
                "region": collection.get("region"),
                "place_count": collection.get("place_count"),
                "share_url": share_page.share_url(base_url, collection["slug"]),
                "created_at": collection.get("created_at"),
            }
        )
    return {
        "themes": discovery.themes_for_month(_month_now())[:6],
        "hot": hot,
        "new": new_items,
        "nearby": nearby,
        "taste": taste_items,
        "taste_profile": profile,
        "friends": friends,
        "friend_count": len(db.list_friends(ctx.owner_id)),
        "generated_at": db.timestamp(),
    }


@app.get("/api/friends", tags=["friends"])
def list_friends(ctx: Annotated[auth.AuthContext, Depends(auth_context)]) -> dict[str, Any]:
    """따라가는 사람들(#25). 이름·공개 지도 수·최신 공유 링크만."""
    friends = db.list_friends(ctx.owner_id)
    return {"items": friends, "total": len(friends)}


@app.get("/api/friends/feed", tags=["friends"])
def friends_feed(
    ctx: Annotated[auth.AuthContext, Depends(auth_context)],
    limit: int = Query(default=10, ge=1, le=30),
) -> dict[str, Any]:
    """친구들이 공개한 공유 지도(최신 순). 개인 장소·계정 정보는 담지 않는다."""
    items = db.friend_collections(ctx.owner_id, limit=limit)
    return {
        "items": [
            {
                "title": item["title"],
                "slug": item["slug"],
                "owner_name": item.get("owner_name"),
                "region": item.get("region"),
                "place_count": item.get("place_count"),
                "created_at": item.get("created_at"),
            }
            for item in items
        ],
        "total": len(items),
    }


# --------------------------------------------------------------------------- #
# 랭킹 (여러 사용자의 저장 수 집계)
# --------------------------------------------------------------------------- #
RANKING_MIN_USERS_DEFAULT = 3
EMPTY_RANKING_MESSAGE = "아직 순위를 만들 만큼 데이터가 없어요. 장소를 더 저장하면 인기 순위가 채워져요."
# 순위 대신 에디터 후보를 보여 줄 때의 한 줄. "비어 있다"가 아니라 "쌓이는 중"으로 읽히게.
SEED_RANKING_MESSAGE = "아직 순위가 쌓이는 중이에요. 지금은 땅콩이 고른 후보를 보여 드려요."


def ranking_min_users() -> int:
    """노출 최소 표본(`PINMAP_RANKING_MIN_USERS`, 기본 3명). 0이면 가드를 끈다."""
    try:
        return max(0, int(os.environ.get("PINMAP_RANKING_MIN_USERS", RANKING_MIN_USERS_DEFAULT)))
    except ValueError:
        return RANKING_MIN_USERS_DEFAULT


def ranking_item_view(item: dict[str, Any], saved_ids: dict[str, str]) -> dict[str, Any]:
    """랭킹 카드 한 건: 집계 수치 + 대표 장소 정보 + 현재 사용자의 저장 여부.

    `sponsored`는 수익화 자리(이번 이슈에서는 항상 False). 개인 식별자는 절대 넣지 않는다.
    """
    my_place_id = saved_ids.get(item["key"])
    return {
        **item,
        "has_coords": item.get("lat") is not None and item.get("lng") is not None,
        "coord_label": geocode.format_coord(item.get("lat"), item.get("lng")),
        "already_saved": my_place_id is not None,
        "my_place_id": my_place_id,
        "sponsored": False,
    }


@app.get("/api/rankings")
def rankings(
    ctx: Annotated[auth.AuthContext, Depends(auth_context)],
    limit: int = Query(default=20, ge=1, le=50),
    period: str = Query(default="all", pattern="^(all|week|month)$"),
    region: str | None = Query(default=None, max_length=40),
    category: str | None = Query(default=None),
) -> dict[str, Any]:
    """사람들이 많이 저장한 장소 TOP. 여러 사용자 데이터의 집계만 노출한다(개인 식별자 없음)."""
    if category and category not in db.CATEGORIES:
        raise api_error(400, "invalid_category", f"카테고리는 {', '.join(db.CATEGORIES)} 중 하나여야 합니다.")
    min_users = ranking_min_users()
    items = db.rankings(limit=limit, period=period, region=region, category=category, min_users=min_users)
    saved_ids = db.saved_place_ids([item["key"] for item in items], owner_id=ctx.owner_id)
    views = [ranking_item_view(item, saved_ids) for item in items]
    seeded = False
    if not views and ranking_seed.enabled():
        # 출시 초기: 표본이 모자라 순위가 비면 에디터 후보로 첫 화면을 채운다.
        # 후보의 이름·주소·좌표는 공공데이터에서 확인된 것만 쓴다(`ranking_seed`).
        candidates = ranking_seed.build(limit, region=region, category=category)
        if candidates:
            seed_saved = db.saved_place_ids([item["key"] for item in candidates], owner_id=ctx.owner_id)
            views = [ranking_item_view(item, seed_saved) for item in candidates]
            seeded = True
    return {
        "items": views,
        "total": len(views),
        "limit": limit,
        "period": period,
        "filters": {"region": region, "category": category},
        "min_users": min_users,
        "empty": len(views) == 0,
        "seeded": seeded,
        "message": (SEED_RANKING_MESSAGE if seeded else None) if views else EMPTY_RANKING_MESSAGE,
        "generated_at": db.timestamp(),
    }


@app.post("/api/rankings/save")
def save_ranking_item_body(
    payload: RankingSaveRequest, ctx: Annotated[auth.AuthContext, Depends(auth_context)]
) -> JSONResponse:
    """1탭 담기(본문형). `{"key": "kakao:1234567"}`"""
    return _save_ranking_item(payload.key, ctx)


@app.post("/api/rankings/{key}/save")
def save_ranking_item(key: str, ctx: Annotated[auth.AuthContext, Depends(auth_context)]) -> JSONResponse:
    """랭킹 항목을 내 지도에 1탭으로 담는다(멱등).

    - 처음 담으면 `201 {"created": true, "place": …}`
    - 이미 내 지도에 같은 `canonical_place_key`가 있으면 `200 {"created": false, "place": …}`
    """
    return _save_ranking_item(key, ctx)


def _save_ranking_item(canonical_key: str, ctx: auth.AuthContext) -> JSONResponse:
    key = (canonical_key or "").strip()
    if not key or len(key) > 200:
        raise api_error(400, "invalid_key", "랭킹 항목 키가 올바르지 않아요.")
    result = db.save_from_ranking(key, owner_id=ctx.owner_id, min_users=ranking_min_users())
    if result is None and ranking_seed.enabled():
        # 순위가 빈 동안 보여 준 에디터 후보(`seed:…`)도 같은 1탭으로 담긴다.
        seed = ranking_seed.by_key(key)
        if seed is not None:
            result = db.save_seed_place(key, seed, owner_id=ctx.owner_id)
    if result is None:
        raise api_error(404, "not_found", "랭킹에서 찾을 수 없는 장소예요.")
    place = place_view(result["place"])
    return JSONResponse(
        status_code=201 if result["created"] else 200,
        content={"created": result["created"], "place": place, "place_id": place["id"], "key": key},
    )


# --------------------------------------------------------------------------- #
# 수익화 (issue #13): 익명 클릭 카운터 · 광고 제거 1회 결제
# --------------------------------------------------------------------------- #
@app.post("/api/places/{place_id}/outbound", tags=["monetization"])
def record_place_outbound(
    place_id: str, payload: OutboundEventRequest, ctx: Annotated[auth.AuthContext, Depends(auth_context)]
) -> dict[str, Any]:
    """길찾기·제휴 링크 클릭을 익명으로 센다.

    - 저장하는 것은 `(장소, 유형, 누적 수)`뿐이다. 누가 눌렀는지는 남기지 않는다.
    - 내 범위(소유자)의 장소만 셀 수 있어 다른 사람 장소의 존재 여부가 드러나지 않는다.
    """
    if not db.get_place(place_id, owner_id=ctx.owner_id):
        raise api_error(404, "not_found", "저장된 장소를 찾을 수 없습니다.")
    count = db.record_outbound(place_id, payload.type)
    return {"recorded": True, "type": payload.type, "count": count}


# --------------------------------------------------------------------------- #
# 공유·초대 웹 관심 클릭 (D-1, 2026-12-18): 이메일을 받지 않고 클릭만 센다
# --------------------------------------------------------------------------- #
@app.post("/api/share/interest", tags=["growth"])
def record_share_interest(payload: ShareInterestEventRequest) -> dict[str, Any]:
    """공유·초대 웹의 '출시 알림 신청'·설치 클릭을 익명으로 센다.

    - 받는 것은 `kind`·`target`·`ref`뿐이다. 이메일·전화번호·기기 id를 받지 않으므로
      개인정보 처리방침의 수집 항목이 늘지 않는다.
    - 로그인 없이 부를 수 있다(공유 링크를 받은 사람). IP별 분당 한도만 둔다.
    - 응답의 `count`는 그 날·그 공유물의 누적 클릭 수다(누가 눌렀는지는 저장하지 않는다).
    """
    _rate_limit("share_interest", default_limit=60)
    target = share_interest.normalize_target(payload.target)
    ref = share_interest.normalize_ref(payload.ref) or share_interest.ref_for(target)
    count = db.record_share_interest(payload.kind, target, ref, channel="web")
    return {"recorded": True, "kind": payload.kind, "target": target, "ref": ref, "count": count}


@app.post("/api/attribution/first-open", tags=["growth"])
def record_app_first_open(payload: AppOpenEventRequest) -> dict[str, Any]:
    """앱 첫 실행 때 공유 링크의 `ref`를 한 번 보낸다(다음 빌드에서 앱이 부를 자리).

    오늘은 **서버 뼈대만** 둔다 — 앱이 아직 부르지 않아 `app_open`은 0으로 남는다.
    기기 id·계정을 받지 않고 `ref`·플랫폼만 세므로 웹 유입과 같은 카운터에 쌓인다.
    """
    _rate_limit("share_interest", default_limit=60)
    ref = share_interest.normalize_ref(payload.ref)
    if not ref:
        raise api_error(400, "invalid_ref", "ref 형식이 맞지 않아요.")
    count = db.record_share_interest("app_open", "app", ref, channel=payload.platform)
    return {"recorded": True, "kind": "app_open", "ref": ref, "count": count}


@app.get("/api/share/interest/summary", tags=["growth"])
def share_interest_summary(days: int = 7) -> dict[str, Any]:
    """최근 `days`일 관심 클릭 합계(1~90일). 공유물·방문자 단위 값은 돌려주지 않는다."""
    window = max(1, min(90, days))
    return {
        "summary": db.share_interest_totals(window),
        "app_store_url": share_interest.app_store_url() or None,
    }


@app.get("/api/billing/quota", tags=["monetization"])
def get_ai_quota(ctx: Annotated[auth.AuthContext, Depends(auth_context)]) -> dict[str, Any]:
    """오늘의 AI 분석 한도 상태(무료 횟수·남은 횟수·리셋 시각·광고 보상 횟수).

    앱은 이 값으로 "오늘 3/5회" 같은 안내와 "광고 보고 3번 더 저장하기" 버튼을 그린다.
    일반 지도 링크·직접 검색은 이 횟수와 상관없이 무제한이다.
    """
    user = require_user(ctx)
    return {"quota": billing.ai_quota(user)}


@app.post("/api/billing/rewarded-quota", tags=["monetization"])
def claim_rewarded_ai_quota(ctx: Annotated[auth.AuthContext, Depends(auth_context)]) -> dict[str, Any]:
    """보상형 광고를 끝까지 본 뒤 오늘 AI 분석 한도에 보너스(+3회)를 더한다.

    - 어뷰징 완화: 하루 상한(기본 2번)과 쿨다운(기본 45초)을 서버가 지킨다.
    - `ad_free`·7일 패스 계정은 광고가 없어 보상을 받을 필요가 없다(409).
    """
    user = require_user(ctx)
    quota = billing.grant_rewarded_quota(user)
    return {
        "granted": True,
        "quota": quota,
        "message": f"광고 보상으로 오늘 AI 분석 {billing.reward_bonus()}회를 더 쓸 수 있어요.",
    }


@app.get("/api/billing/app-account-token", tags=["monetization"])
def get_app_account_token(ctx: Annotated[auth.AuthContext, Depends(auth_context)]) -> dict[str, Any]:
    """이 계정의 StoreKit appAccountToken(UUID)을 준다. 없으면 만들어 저장한다.

    앱은 광고 제거를 살 때 이 값을 StoreKit 구매 요청에 넣어(App Store 결제를 이 계정에 묶는다).
    그래야 같은 기기에서 계정을 바꿔도 다른 계정이 이 결제의 혜택을 받지 않는다.
    """
    user = require_user(ctx)
    token = db.ensure_app_account_token(user["id"])
    if not token:
        raise api_error(401, "unauthorized", "계정을 찾을 수 없어요. 다시 로그인해 주세요.")
    return {"app_account_token": token}


@app.post("/api/billing/ad-free/verify", tags=["monetization"])
def verify_ad_free_purchase(
    payload: AdFreeVerifyRequest, ctx: Annotated[auth.AuthContext, Depends(auth_context)]
) -> dict[str, Any]:
    """광고 제거(1회 결제) 영수증을 검증하고 계정에 적용한다.

    - 검증 전에는 `ad_free`가 바뀌지 않는다. 실패는 400/503으로 돌려준다.
    - 검증 성공 뒤 같은 요청을 다시 보내도 결과는 같다(멱등).
    - 영수증에 `appAccountToken`이 있으면(Apple) 이 계정의 값과 같은지 본다. 다르면 결제를
      시작한 계정의 결제이므로 409 `account_token_mismatch`로 거절한다(다른 계정에 혜택이 붙지 않는다).
    - Google Play 결제는 구매 토큰에 계정 값이 없으므로, Play가 돌려준 `obfuscatedExternalAccountId`
      가 이 계정의 값과 같을 때만 적용한다(앱이 결제를 시작할 때 그 값을 넣는다).
    - 계정 식별값이 없는 예전 결제는 자동 적용하지 않는다. 사용자가 직접 '구매 복원'을 누른
      요청(`restore=true`)에서만 적용한다.
    - 적용한 **뒤에** Google Play 거래를 승인(acknowledge)한다. 적용하지 못한 결제는 승인하지 않아
      그 계정으로 로그인했을 때 다시 받을 수 있다.
    """
    user = require_user(ctx)
    try:
        verified = billing.verify_receipt(payload.provider, payload.receipt, payload.product_id)
    except billing.BillingError as exc:
        if exc.code == "purchase_revoked":
            # 이 계정의 결제가 환불·회수되었으면 광고 제거도 함께 끈다(5차 점검 F7).
            transaction_id = (exc.extra or {}).get("transaction_id")
            if transaction_id:
                db.revoke_ad_free(user["id"], str(transaction_id))
        raise
    # 결제를 시작한 계정과 지금 요청한 계정이 다르면 혜택을 주지 않는다(계정 전환 뒤 늦게 끝난 결제).
    account_token = verified.get("app_account_token")
    if account_token and db.app_account_token(user["id"]) != account_token:
        raise api_error(
            409,
            "account_token_mismatch",
            "다른 계정에서 시작한 결제예요. 결제를 시작한 계정으로 로그인하면 그 계정에 적용할 수 있어요.",
        )
    # Google Play: 구매 토큰에는 계정 값이 없어 Play가 돌려준 obfuscatedExternalAccountId 로 대조한다.
    if payload.provider == "google":
        purchase_account = verified.get("external_account_id")
        if purchase_account:
            if db.app_account_token(user["id"]) != purchase_account:
                raise api_error(
                    409,
                    "account_token_mismatch",
                    "다른 계정에서 시작한 결제예요. 결제를 시작한 계정으로 로그인하면 그 계정에 적용할 수 있어요.",
                )
        elif not payload.restore:
            # 계정을 알 수 없는 예전 결제: 자동으로 붙이지 않고 직접 '구매 복원'만 받는다.
            raise api_error(
                409,
                "account_id_missing",
                "이 결제는 어느 계정의 것인지 확인할 수 없어요. '구매 복원'을 눌러 적용해 주세요.",
            )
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
    updated = db.set_ad_free(user["id"], True)
    if updated is None:
        raise api_error(401, "unauthorized", "계정을 찾을 수 없어요. 다시 로그인해 주세요.")
    # 광고 제거 상태를 바꿨으니 계정 메모도 바로 비운다(15초 동안 옛 상태로 보이지 않게).
    auth.invalidate_user_cache(user["id"])
    # 계정에 적용한 **뒤**에 스토어 거래를 승인한다(Google Play). 적용하지 못한 결제는 위에서
    # 거절되어 승인되지 않으므로, 그 계정으로 로그인하면 같은 결제를 다시 받을 수 있다.
    acknowledged = (
        billing.acknowledge_purchase(payload.provider, payload.receipt, verified.get("product_id"))
        if verified.get("acknowledge_required")
        else None
    )
    return {
        "ad_free": updated["ad_free"],
        "verified": True,
        "mode": verified["mode"],
        "provider": verified["provider"],
        "product_id": verified["product_id"],
        "acknowledged": acknowledged,
        "user": updated,
        "message": "광고 제거를 적용했어요. 이제 광고 없이 써요.",
    }


# --------------------------------------------------------------------------- #
# 공유 지도·코스 (issue #11): 링크 한 줄로 보내고, 받은 사람이 통째로 담는다
# --------------------------------------------------------------------------- #
SHARE_NOT_FOUND_MESSAGE = "공유 링크를 찾을 수 없어요. 폐기되었거나 주소가 잘못됐어요."


def _collection_source_places(payload: SharedCollectionCreate, owner_id: str | None) -> list[dict[str, Any]]:
    """공유할 장소를 고른다: 손으로 고른 `place_ids`가 있으면 그 목록, 없으면 필터 결과 전체.

    어느 쪽이든 요청자(소유자) 범위 안의 장소만 고를 수 있다.
    """
    if payload.place_ids:
        places = []
        for place_id in payload.place_ids:
            place = db.get_place(place_id, owner_id=owner_id)
            if place and not place.get("is_sample"):
                places.append(place)
        return places
    return db.list_places(
        tag=payload.tag,
        category=payload.category,
        region=payload.region,
        sort="recent",
        limit=500,
        owner_id=owner_id,
        include_samples=False,
    )


def _collection_region(requested: str | None, places: list[dict[str, Any]]) -> str | None:
    """지역을 안 줬는데 장소가 모두 한 동네면 그 동네를 대표 지역으로 삼는다."""
    if requested:
        return requested
    regions = {place["region"] for place in places if place.get("region")}
    return regions.pop() if len(regions) == 1 else None


def shared_place_view(
    place: dict[str, Any],
    *,
    my_place_id: str | None = None,
    include_notes: bool = False,
    photos: list[dict[str, Any]] | None = None,
    like: dict[str, Any] | None = None,
    comments: list[dict[str, Any]] | None = None,
    include_visits: bool = False,
) -> dict[str, Any]:
    """공유 페이지에 나가는 장소 정보. 메모·별점은 공유자가 허용했을 때만 담는다.

    사진과 핀별 좋아요·코멘트(핀맵 보완)는 링크를 받은 사람이 같이 보는 내용이라 항상 담는다.
    다만 사진 설명(caption)은 주인만 보는 개인 메모라 공유 응답에서는 빼고 담는다.
    """
    view = {
        "id": place["id"],
        "name": place["name"],
        "region": place["region"],
        "address": place["address"],
        "category": place["category"],
        "menus": place["menus"],
        # 캡션 요약·자유 태그·원문 링크는 공유자가 메모 공개를 켰을 때만 담는다(C4).
        "summary": place["summary"] if include_notes else None,
        "tags": (place["tags"] or []) if include_notes else [],
        "lat": place["lat"],
        "lng": place["lng"],
        "coord_accuracy": place["coord_accuracy"],
        "station": place["station"],
        "source_url": place["source_url"] if include_notes else None,
        "source_platform": place["source_platform"],
        "has_coords": place.get("lat") is not None and place.get("lng") is not None,
        "coord_label": geocode.format_coord(place.get("lat"), place.get("lng")),
        "already_saved": bool(my_place_id),
        "my_place_id": my_place_id or None,
        "note": place["note"] if include_notes else None,
        "rating": place["rating"] if include_notes else None,
        "visited": bool(place.get("visited")) if include_visits else None,
        "visit_verdict": place.get("visit_verdict") if include_visits else None,
        "photos": photos or [],
        "photo_count": len(photos or []),
        "like_count": int((like or {}).get("like_count") or 0),
        "liked_by_me": bool((like or {}).get("liked_by_me")),
        "comments": comments or [],
    }
    return view


def _share_links(collection: dict[str, Any], base_url: str) -> dict[str, Any]:
    """공유 코드 + 상대/절대 주소. 응답 어디에도 소유자 식별자는 넣지 않는다."""
    slug = collection["slug"]
    ref = share_interest.ref_for(share_interest.target_for("m", str(slug)))
    return {
        "slug": slug,
        "url": f"/m/{slug}",
        "share_url": share_page.share_url(base_url, slug),
        # 다음 빌드용(추가 필드): 공유 링크에 붙일 ref id. 지금 `share_url`은 그대로 둔다.
        "share_url_ref": share_interest.with_ref(share_page.share_url(base_url, slug), ref),
        "ref": ref,
        "deep_link": f"pinmap://m/{slug}",
        "deep_link_ref": f"pinmap://m/{slug}{share_interest.query_ref(ref)}",
    }


def _collection_summary(collection: dict[str, Any], base_url: str) -> dict[str, Any]:
    return {
        "title": collection["title"],
        "description": collection["description"],
        "region": collection["region"],
        "place_count": collection["place_count"],
        "include_notes": collection["include_notes"],
        "include_visits": bool(collection.get("include_visits")),
        "view_count": collection["view_count"],
        "clone_count": collection["clone_count"],
        "created_at": collection["created_at"],
        **_share_links(collection, base_url),
    }


def _collection_items(
    collection: dict[str, Any],
    places: list[dict[str, Any]],
    owner_id: str | None,
    viewer_key: str | None = None,
) -> list[dict[str, Any]]:
    keys = [place["canonical_place_key"] for place in places if place.get("canonical_place_key")]
    saved = db.saved_place_ids(keys, owner_id=owner_id)
    place_ids = [place["id"] for place in places]
    # 공유 지도에도 사진 설명(caption)은 내보내지 않는다(프라이버시 감사 2026-12-06).
    photos = {
        place_id: [db.public_photo_view(photo) for photo in items]
        for place_id, items in db.photos_for_places(place_ids).items()
    }
    likes = db.pin_like_summary(
        collection["slug"], liker=db.liker_key(owner_id, viewer_key), place_ids=place_ids
    )
    comments = db.pin_comments_for(collection["slug"], place_ids, owner_id=owner_id)
    return [
        shared_place_view(
            place,
            my_place_id=saved.get(place["canonical_place_key"]) if place.get("canonical_place_key") else None,
            include_notes=collection["include_notes"],
            include_visits=bool(collection.get("include_visits")),
            photos=photos.get(place["id"], []),
            like=likes.get(place["id"]),
            comments=comments.get(place["id"], []),
        )
        for place in places
    ]


@app.post("/api/collections", status_code=201, tags=["share"])
def create_collection(
    payload: SharedCollectionCreate,
    request: Request,
    ctx: Annotated[auth.AuthContext, Depends(auth_context)],
) -> dict[str, Any]:
    """내 저장 장소(전체 또는 고른 코스)로 공유 지도/코스를 만들고 공유 코드를 준다."""
    places = _collection_source_places(payload, ctx.owner_id)
    if not places:
        raise api_error(
            400,
            "empty_collection",
            "공유할 장소가 없어요. 먼저 장소를 저장하거나 다른 지역·태그를 골라 주세요.",
        )
    collection = db.create_shared_collection(
        owner_id=ctx.owner_id,
        title=payload.title,
        place_ids=[place["id"] for place in places],
        description=payload.description,
        region=_collection_region(payload.region, places),
        include_notes=payload.include_notes,
        include_visits=payload.include_visits,
    )
    base_url = str(request.base_url)
    return {
        **_collection_summary(collection, base_url),
        "items": _collection_items(collection, db.collection_places(collection), ctx.owner_id),
    }


@app.get("/api/collections", tags=["share"])
def list_collections(
    request: Request,
    ctx: Annotated[auth.AuthContext, Depends(auth_context)],
) -> dict[str, Any]:
    """내가 만든 공유 링크 목록(최신 순)."""
    base_url = str(request.base_url)
    items = [_collection_summary(item, base_url) for item in db.list_shared_collections(ctx.owner_id)]
    return {"items": items, "total": len(items)}


def _viewer_count_key(viewer_key: str | None) -> str:
    """열람 수를 사람 단위로 하루 한 번만 세기 위한 키.

    앱이 보낸 기기 키(viewer_key)를 그대로 쓰고, 없으면(웹 브라우저) IP를 해시해 쓴다.
    IP 원문은 저장하지 않는다.
    """
    text = (viewer_key or "").strip()
    if text:
        return f"k:{text}"
    digest = hashlib.sha256((_request_ip.get() or "unknown").encode()).hexdigest()[:24]
    return f"ip:{digest}"


@app.get("/api/collections/{slug}", tags=["share"])
def get_collection(
    slug: str,
    request: Request,
    ctx: Annotated[auth.AuthContext, Depends(optional_auth_context)],
    viewer_key: str | None = Query(default=None, max_length=80, description="비로그인 열람자의 기기 키"),
) -> dict[str, Any]:
    """공유된 지도 열람(비로그인 가능). 공유자가 허용한 장소 정보만 나간다.

    '열람' 수는 같은 사람이 하루에 한 번만 오른다(앱이 켜 둔 동안의 폴링 제외).
    """
    collection = db.get_shared_collection(slug)
    if collection is None:
        raise api_error(404, "share_not_found", SHARE_NOT_FOUND_MESSAGE)
    places = db.collection_places(collection)
    # 소유자가 자기 링크를 미리 볼 때는 열람 수를 올리지 않는다.
    if ctx.owner_id != collection.get("owner_id"):
        # 같은 사람이 같은 날 다시 열어도(앱의 30초 폴링 포함) 한 번만 센다.
        counted = db.count_shared_view(f"c:{slug}", _viewer_count_key(viewer_key))
        if counted is not None:
            collection["view_count"] = counted
    return {
        **_collection_summary(collection, str(request.base_url)),
        "items": _collection_items(collection, places, ctx.owner_id, viewer_key),
        # '이 사람 지도 따라가기'(#25). 내 지도면 따라갈 수 없다.
        "following": db.is_following(ctx.owner_id, collection.get("owner_id")),
        "mine": bool(ctx.owner_id) and ctx.owner_id == collection.get("owner_id"),
    }


@app.delete("/api/collections/{slug}", tags=["share"])
def delete_collection(slug: str, ctx: Annotated[auth.AuthContext, Depends(auth_context)]) -> dict[str, Any]:
    """공유 폐기. 소유자만 지울 수 있고, 지운 링크는 곧바로 404가 된다."""
    if not db.delete_shared_collection(slug, owner_id=ctx.owner_id):
        raise api_error(404, "share_not_found", SHARE_NOT_FOUND_MESSAGE)
    return {"deleted": True, "slug": slug}


@app.post("/api/collections/{slug}/clone", tags=["share"])
def clone_collection(
    slug: str,
    ctx: Annotated[auth.AuthContext, Depends(auth_context)],
) -> dict[str, Any]:
    """공유된 코스를 내 지도에 통째로 담는다(멱등: 이미 있는 장소는 건너뛴다)."""
    result = db.clone_shared_collection(slug, owner_id=ctx.owner_id)
    if result is None:
        raise api_error(404, "share_not_found", SHARE_NOT_FOUND_MESSAGE)
    created = result["created_count"]
    skipped = result["skipped_count"]
    if created:
        message = f"{created}곳을 내 지도에 담았어요" + (f" ({skipped}곳은 이미 있어요)" if skipped else "")
    elif skipped:
        message = f"이미 내 지도에 모두 있어요 ({skipped}곳)"
    else:
        message = "공유된 장소가 없어 담을 내용이 없어요."
    return {
        "slug": slug,
        "created_count": created,
        "skipped_count": skipped,
        "total": created + skipped,
        "message": message,
        "places": [place_view(place) for place in result["places"]],
    }


@app.post("/api/collections/{slug}/web-clone", tags=["share"])
def web_clone_collection(slug: str) -> dict[str, Any]:
    """앱을 설치하지 않은 사람이 웹에서 공유 지도를 통째로 담는다(#13).

    - 로그인 없이 그 방문자만의 게스트 계정을 만들어 그 지도에 담는다(운영은 토큰 필수라
      기존 `/clone` 은 웹에서 401 이 된다).
    - 돌려준 `access_token` 은 그 브라우저(localStorage)에만 보관하고, 다음부터는 `/clone`
      을 그 토큰으로 부른다. 계정을 매번 새로 만들지 않는다.
    - 한 IP에서 분당 6회까지만 새 게스트를 만든다(자동 생성 남용 방지).
    """
    if not auth.guest_login_allowed():
        raise api_error(403, "guest_login_disabled", "웹에서 바로 담기가 꺼져 있어요. 앱에서 로그인해 주세요.")
    if db.get_shared_collection(slug) is None:
        raise api_error(404, "share_not_found", SHARE_NOT_FOUND_MESSAGE)
    _rate_limit("web_clone", default_limit=6, owner_id=None)
    user = db.upsert_user("guest", f"g_{uuid.uuid4().hex}", display_name="웹 방문자")
    db.ensure_referral_code(user["id"])
    result = db.clone_shared_collection(slug, owner_id=user["id"])
    if result is None:  # 그 사이 링크가 폐기된 경우
        raise api_error(404, "share_not_found", SHARE_NOT_FOUND_MESSAGE)
    created = result["created_count"]
    skipped = result["skipped_count"]
    if created:
        message = f"{created}곳을 내 지도에 담았어요" + (f" ({skipped}곳은 이미 있어요)" if skipped else "")
    elif skipped:
        message = f"이미 내 지도에 모두 있어요 ({skipped}곳)"
    else:
        message = "공유된 장소가 없어 담을 내용이 없어요."
    return {
        **_login_result(user),
        "slug": slug,
        "created_count": created,
        "skipped_count": skipped,
        "total": created + skipped,
        "message": message,
    }


# --------------------------------------------------------------------------- #
# 장소 1곳 공유(3단계 #20) · 동적 OG 카드(#22) · 스토리 카드(#21)
# --------------------------------------------------------------------------- #
def _place_share_view(share: dict[str, Any], base_url: str) -> dict[str, Any]:
    """공유 장소 하나. 계정 id·다른 장소·방문 기록(허용 전)은 나가지 않는다."""
    slug = str(share["slug"])
    photos = db.photos_for_places([share["place_id"]]).get(share["place_id"], []) if share.get("place_id") else []
    ref = share_interest.ref_for(share_interest.target_for("p", slug))
    return {
        "slug": slug,
        "url": f"/p/{slug}",
        "share_url": share_page.place_url(base_url, slug),
        # 다음 빌드용(추가 필드): 공유 링크에 붙일 ref id. 지금 `share_url`은 그대로 둔다.
        "share_url_ref": share_interest.with_ref(share_page.place_url(base_url, slug), ref),
        "ref": ref,
        "deep_link": f"pinmap://p/{slug}",
        "deep_link_ref": f"pinmap://p/{slug}{share_interest.query_ref(ref)}",
        "card_url": share_page.place_card_url(base_url, slug),
        "story_url": share_page.place_story_url(base_url, slug),
        "name": share["name"],
        "region": share.get("region"),
        "address": share.get("address"),
        "category": share.get("category"),
        # 공유 링크라도 캡션 요약·자유 태그는 '메모 포함'을 켠 경우에만 보여 준다(C4).
        "summary": share.get("summary") if share.get("include_notes") else None,
        "tags": (share.get("tags") or []) if share.get("include_notes") else [],
        "menus": share.get("menus") or [],
        "lat": share.get("lat"),
        "lng": share.get("lng"),
        "has_coords": bool(share.get("has_coords")),
        "coord_label": geocode.format_coord(share.get("lat"), share.get("lng")),
        "note": share.get("note") if share.get("include_notes") else None,
        "rating": share.get("rating") if share.get("include_notes") else 0,
        "visited": bool(share.get("visited")) if share.get("include_visits") else None,
        "visit_verdict": share.get("visit_verdict") if share.get("include_visits") else None,
        "include_notes": bool(share.get("include_notes")),
        "include_visits": bool(share.get("include_visits")),
        "place_count": 1,
        "view_count": int(share.get("view_count") or 0),
        "created_at": share.get("created_at"),
        "photo_ids": [photo["id"] for photo in photos[:3]],
        "photo_count": len(photos),
    }


def _naver_share_photo_bytes(place_id: str) -> bytes | None:
    """네이버 플레이스 사진 첫 장의 바이트. 카톡 미리보기 카드 배경으로 쓴다(2026-12-17).

    예전에는 **내가 올린 사진**만 카드 배경으로 썼다. 그래서 사진을 올린 적 없는 가게의 카톡
    미리보기는 늘 기본 땅콩 동그라미였다(IMG_9840). 상세 화면이 쓰는 것과 같은 네이버 사진을
    한 장 받아 온다. 호스트는 네이버 이미지 서버만 허용하고, 2.5초 안에 오지 않으면 기본 카드로
    물러선다(크롤러가 기다리게 하지 않는다).
    """
    place = db.get_place_any_owner(place_id)
    if not place:
        return None
    photos = _venue_photos(place) or {}
    items = photos.get("photos") or []
    url = str((items[0] or {}).get("url") or "") if items else ""
    if not url.startswith("https://"):
        return None
    host = (urlsplit(url).hostname or "").lower()
    if host not in naver_place._PHOTO_HOSTS:  # noqa: SLF001 - 같은 모듈의 허용 목록을 그대로 쓴다
        return None
    try:
        with db.without_request_connection():
            response = get_with_retry(url, headers={"User-Agent": naver_place.MOBILE_UA}, timeout=2.5, attempts=1)
    except Exception:
        return None
    if response.status_code != 200:
        return None
    content_type = response.headers.get("content-type", "")
    if not content_type.startswith("image/") or len(response.content) > 4 * 1024 * 1024:
        return None
    return response.content


def _share_photo_bytes(place_id: str | None) -> bytes | None:
    """OG 카드 배경으로 쓸 대표 사진(첫 장). 없으면 None → 기본 카드.

    내가 올린 사진 → 네이버 플레이스 사진 → 원본 게시물 썸네일 순으로 물러선다.
    """
    if not place_id:
        return None
    try:
        photos = db.photos_for_places([place_id]).get(place_id) or []
        if photos:
            photo = db.get_place_photo(photos[0]["id"])
            if photo:
                return base64.b64decode(photo["data_base64"])
    except Exception:
        pass
    try:
        return _naver_share_photo_bytes(place_id)
    except Exception:
        return None


def _og_response(data: bytes | None) -> Response:
    """카드 PNG. 그리지 못하면 정적 브랜드 카드로 물러선다(미리보기가 비지 않게)."""
    if not data:
        return RedirectResponse("/static/og-share.png", status_code=307)
    return Response(
        content=data,
        media_type="image/png",
        headers={"Cache-Control": "public, max-age=3600", "X-Content-Type-Options": "nosniff"},
    )


@app.post("/api/places/{place_id}/share", status_code=201, tags=["share"])
def share_place(
    place_id: str,
    request: Request,
    ctx: Annotated[auth.AuthContext, Depends(auth_context)],
    payload: PlaceShareCreate | None = None,
) -> dict[str, Any]:
    """장소 1곳 공유 링크를 만든다(#20). 같은 공개 범위로 다시 부르면 같은 링크."""
    place = db.get_place(place_id, owner_id=ctx.owner_id)
    if place is None:
        raise api_error(404, "not_found", "공유할 장소를 찾지 못했어요.")
    options = payload or PlaceShareCreate()
    share = db.create_place_share(
        owner_id=ctx.owner_id or "",
        place=place,
        include_notes=options.include_notes,
        include_visits=options.include_visits,
    )
    return _place_share_view(share, str(request.base_url))


@app.get("/api/shared-places/{slug}", tags=["share"])
def get_shared_place(
    slug: str,
    request: Request,
    ctx: Annotated[auth.AuthContext, Depends(optional_auth_context)],
    viewer_key: str | None = Query(default=None, max_length=80, description="비로그인 열람자의 기기 키"),
) -> dict[str, Any]:
    """공유 장소 열람(로그인 없이). 남의 링크를 열면 열람 수만 올린다(사람당 하루 한 번)."""
    share = db.get_place_share(slug)
    if share is None:
        raise api_error(404, "share_not_found", SHARE_NOT_FOUND_MESSAGE)
    if ctx.owner_id != share.get("owner_id"):
        counted = db.count_shared_view(f"p:{slug}", _viewer_count_key(viewer_key))
        if counted is not None:
            share["view_count"] = counted
    return _place_share_view(share, str(request.base_url))


@app.delete("/api/shared-places/{slug}", tags=["share"])
def delete_shared_place(slug: str, ctx: Annotated[auth.AuthContext, Depends(auth_context)]) -> dict[str, Any]:
    """공유 폐기(소유자만). 지운 링크는 곧바로 404가 된다."""
    if not db.delete_place_share(slug, ctx.owner_id):
        raise api_error(404, "share_not_found", SHARE_NOT_FOUND_MESSAGE)
    return {"deleted": True, "slug": slug}


def _share_page_photo_url(share: dict[str, Any], base_url: str, user_photo_id: str | None) -> str | None:
    """공유 웹페이지(아이폰 히어로)에 쓸 가게 사진 한 장.

    내가 올린 사진 → **캐시에 담긴** 네이버 플레이스 사진 → 원본 게시물 썸네일 순서다.
    링크를 여는 사람마다 네이버를 새로 부르지는 않는다(캐시만 읽는다 — 페이지가 늦어지지 않게).
    사진이 하나도 없으면 `None`이고 페이지는 땅콩 그림 자리로 그린다.
    """
    if user_photo_id:
        return share_page.absolute_url(base_url, f"/api/photos/{user_photo_id}?w=800")
    place_id = share.get("place_id")
    place = db.get_place_any_owner(place_id) if place_id else None
    if not place:
        return None
    try:
        # 캐시에 이미 담긴 줄은 제공처 설정과 무관하게 쓴다(앱이 상세를 열 때 받아 둔 사진).
        if not place.get("is_sample"):
            key = db.venue_cache_key(place, "photos")
            rows = db.venue_cache_get_many({key: db.VENUE_CACHE_TTL_SECONDS["photos"]})
            cached = _photos_view(_venue_from_rows({"photos": key}, rows).get("photos") or {})
            if cached:
                first = cached["photos"][0] if cached.get("photos") else None
                if first:
                    return str(first.get("thumb") or first.get("url") or "") or None
    except Exception:
        pass
    return _source_photo_url(place)


@app.get("/p/{slug}", include_in_schema=False, response_class=HTMLResponse)
def shared_place_page(slug: str, request: Request, ref: str | None = None):
    """장소 1곳 공유 웹 페이지. 카톡·인스타 미리보기에 그 장소 카드가 뜬다.

    2026-12-17: 앱이 없는 친구도 판단할 수 있게 사진·카테고리·주소·지도 버튼을 흰 카드로 정리했다.
    2026-12-18: 상단에 이름+한 줄 가치를 고정하고, 출시 전에는 '출시 알림 신청' 클릭만 센다(D-1·D-7).
    """
    share = db.get_place_share(slug)
    if share is None:
        return HTMLResponse(share_page.render_missing_page(str(request.base_url)), status_code=404)
    db.increment_place_share(slug)
    photos = db.photos_for_places([share["place_id"]]).get(share["place_id"], []) if share.get("place_id") else []
    base_url = str(request.base_url)
    return HTMLResponse(
        share_page.render_place_page(
            share,
            base_url=base_url,
            photo_url=_share_page_photo_url(share, base_url, photos[0]["id"] if photos else None),
            ref=ref or "",
        )
    )


@app.get("/og/place/{slug}/card.png", include_in_schema=False)
def place_og_card(slug: str, request: Request) -> Response:
    """장소 공유용 동적 OG 카드(1200×630)."""
    share = db.get_place_share(slug)
    if share is None:
        return RedirectResponse("/static/og-share.png", status_code=307)
    data = share_cards.render_og_card(
        title=share["name"],
        subtitle=" · ".join(str(value) for value in (share.get("region"), share.get("category")) if value),
        place_names=[menu.get("name") for menu in (share.get("menus") or [])[:3] if isinstance(menu, dict)],
        photo=_share_photo_bytes(share.get("place_id")),
    )
    return _og_response(data)


@app.get("/og/place/{slug}/story.png", include_in_schema=False)
def place_story_card(slug: str, request: Request) -> Response:
    """인스타 스토리용 카드(1080×1920, #21). 앱은 이 주소를 그대로 공유한다."""
    share = db.get_place_share(slug)
    if share is None:
        return RedirectResponse("/static/og-share.png", status_code=307)
    data = share_cards.render_story_card(
        title=share["name"],
        subtitle=" · ".join(str(value) for value in (share.get("region"), share.get("category")) if value),
        place_names=[menu.get("name") for menu in (share.get("menus") or [])[:4] if isinstance(menu, dict)],
        photo=_share_photo_bytes(share.get("place_id")),
    )
    return _og_response(data)


@app.get("/og/collection/{slug}/card.png", include_in_schema=False)
def collection_og_card(slug: str, request: Request) -> Response:
    """공유 코스용 동적 OG 카드(대표 사진 + 제목 + N곳, #22)."""
    collection = db.get_shared_collection(slug)
    if collection is None:
        return RedirectResponse("/static/og-share.png", status_code=307)
    places = db.collection_places(collection)
    first_photo = _share_photo_bytes(places[0]["id"]) if places else None
    data = share_cards.render_og_card(
        title=collection["title"],
        subtitle=" · ".join(str(value) for value in (collection.get("region"), f"{len(places)}곳") if value),
        count=len(places),
        place_names=[place["name"] for place in places[:3]],
        photo=first_photo,
    )
    return _og_response(data)


# --------------------------------------------------------------------------- #
# 가벼운 친구(3단계 #25) — 공유 링크에서 '이 사람 지도 따라가기'
# --------------------------------------------------------------------------- #
@app.post("/api/collections/{slug}/follow", tags=["friends"])
def follow_shared_map(slug: str, ctx: Annotated[auth.AuthContext, Depends(auth_context)]) -> dict[str, Any]:
    """공유 지도를 만든 사람을 따라간다(그 사람의 공개 공유만 새 소식으로 보인다)."""
    collection = db.get_shared_collection(slug)
    if collection is None:
        raise api_error(404, "share_not_found", SHARE_NOT_FOUND_MESSAGE)
    user = require_user(ctx)
    owner = collection.get("owner_id")
    if not owner:
        raise api_error(400, "no_owner", "따라갈 수 있는 지도가 아니에요.")
    if owner == user["id"]:
        raise api_error(400, "self_follow", "내 지도는 이미 내 것이에요.")
    followed = db.follow_user(user["id"], owner)
    if not followed:
        raise api_error(400, "follow_failed", "지금은 따라갈 수 없어요. 잠시 뒤 다시 시도해 주세요.")
    return {
        "following": True,
        "name": db.collection_owner_name(owner),
        "message": f"{db.collection_owner_name(owner) or '이 사람'}의 새 지도를 둘러보기에서 볼 수 있어요.",
    }


@app.delete("/api/collections/{slug}/follow", tags=["friends"])
def unfollow_shared_map(slug: str, ctx: Annotated[auth.AuthContext, Depends(auth_context)]) -> dict[str, Any]:
    """따라가기를 그만둔다(상대의 지도는 그대로 남는다)."""
    collection = db.get_shared_collection(slug)
    if collection is None:
        raise api_error(404, "share_not_found", SHARE_NOT_FOUND_MESSAGE)
    user = require_user(ctx)
    removed = db.unfollow_user(user["id"], collection.get("owner_id") or "")
    return {"following": False, "removed": removed}


# --------------------------------------------------------------------------- #
# 약속을 캘린더로(3단계 #24)
# --------------------------------------------------------------------------- #
@app.get("/api/parties/{code}/calendar.ics", tags=["party"])
def party_calendar_file(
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
        raise api_error(403, "not_member", "파티에 참여한 뒤에 캘린더에 추가할 수 있어요.")
    body = calendar_ics.party_calendar(party, base_url=str(request.base_url))
    if body is None:
        raise api_error(
            400,
            "no_meet_date",
            "만나는 날을 먼저 정해 주세요. 날짜를 고르면 캘린더에 추가할 수 있어요.",
        )
    return Response(
        content=body,
        media_type="text/calendar; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="{calendar_ics.calendar_filename(party)}"',
            "Cache-Control": "no-store",
        },
    )


# 사용자 폴더와 공개 공유
def _require_folder(folder: dict[str, Any] | None) -> dict[str, Any]:
    if folder is None:
        raise api_error(404, "folder_not_found", "공유 폴더를 찾을 수 없어요.")
    return folder


def _folder_links(folder: dict[str, Any], request: Request) -> dict[str, Any]:
    code = folder["share_code"]
    ref = share_interest.ref_for(share_interest.target_for("f", str(code))) if code else ""
    base = str(request.base_url).rstrip('/')
    return {
        "share_code": code,
        "share_url": f"{base}/f/{code}" if code else None,
        "share_url_ref": share_interest.with_ref(f"{base}/f/{code}", ref) if code else None,
        "ref": ref or None,
        "deep_link": f"pinmap://f/{code}" if code else None,
    }


def _folder_place_view(
    place: dict[str, Any], photos: list[dict[str, Any]], visits: list[dict[str, Any]],
    folder: dict[str, Any], viewer_id: str | None,
) -> dict[str, Any]:
    """폴더 안 장소. 남이 담은 장소는 메모·방문 기록·원문·사진 설명을 빼고 보낸다."""
    editable = bool(viewer_id) and place.get("owner_id") == viewer_id
    shown_photos = photos if editable else [db.public_photo_view(photo) for photo in photos]
    view = place_view(
        place, shown_photos, visit_photos=visits if editable else [],
        folder={"id": folder["id"], "title": folder["title"], "color": folder["color"]},
    )
    view["editable"] = editable
    if not editable:
        # 남의 장소: 개인 기록(메모·별점·방문·붙여넣은 원문·원문 사진)은 내보내지 않는다.
        view.update({
            "note": None, "rating": 0, "visit_note": None, "visit_verdict": None,
            "visited": None, "visited_at": None, "status": None,
            "source_text": None, "source_photo_url": None, "source_url": None,
            # 남의 캡션 문장·AI 요약 불릿·자유 태그는 공유 폴더에서도 빼고 보낸다(2차 점검 C4·P3).
            "summary": public_summary(place), "ai_summary": None,
            "tags": public_tags(place.get("tags")),
            "visit_photos": [], "visit_photo_count": 0,
        })
    return view


def _folder_view(
    folder: dict[str, Any], request: Request, *, preview: bool = False, viewer_id: str | None = None,
    batch: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """폴더 하나의 응답 모양.

    `batch`(`db.collections_overview` 결과)를 넘기면 역할·장소·사진·멤버 수를 다시 묻지 않는다
    — `GET /api/folders` 가 폴더마다 원격 DB 를 되풀이하던 것을 없애기 위해서다.
    """
    viewer_id = folder.get("user_id") if viewer_id is None else viewer_id
    if batch is not None:
        role = ("owner" if folder.get("user_id") == viewer_id
                else batch.get("roles", {}).get(folder["id"]))
        places = batch.get("places", {}).get(folder["id"], [])
        photos_all = batch.get("photos", {})
        member_count = batch.get("member_counts", {}).get(folder["id"], 0)
    else:
        # 내가 만든 폴더는 이미 내 것이다 — 역할 확인 질의를 건너뛴다(왕복 1회).
        role = ("owner" if folder.get("user_id") == viewer_id
                else db.folder_role(folder["id"], viewer_id))
        places = db.collection_place_rows(folder["id"])
        photos_all = None
        member_count = None
    shown = places[:3] if preview else places
    # 목록 카드(preview)는 일반 사진만 필요하다. 펼친 폴더는 아래에서 사진·방문 사진을 한 번에 읽는다.
    if preview or photos_all is not None:
        photos = (
            {place["id"]: photos_all.get(place["id"], []) for place in shown}
            if photos_all is not None
            else db.photos_for_places(place["id"] for place in shown)
        )
    else:
        photos = {}
    if preview:
        items = [
            {**{key: place[key] for key in ("id", "name", "category", "region", "lat", "lng")},
             "photos": [db.public_photo_view(photo) for photo in photos.get(place["id"], [])]
                       if place.get("owner_id") != viewer_id else photos.get(place["id"], [])}
            for place in shown
        ]
    else:
        # 폴더를 펼질 때는 사진·방문 사진을 한 번에 읽는다(원격 DB 왕복 2 → 1).
        if photos_all is None:
            photos, visits = db.photos_for_places_both(place["id"] for place in shown)
        else:
            visits = db.visit_photos_for_places(place["id"] for place in shown)
        items = [
            _folder_place_view(place, photos.get(place["id"], []), visits.get(place["id"], []), folder, viewer_id)
            for place in shown
        ]
    # 폴더 카드 콜라주용 대표 사진(장소마다 첫 사진을 먼저, 모자라면 같은 장소의 다음 사진으로).
    # 응답에 키를 덧붙이기만 해 기존 앱과 호환된다. 남의 장소 사진은 설명 없이 보낸다.
    def _folder_photo_public(place: dict[str, Any], photo: dict[str, Any]) -> dict[str, Any]:
        return photo if place.get("owner_id") == viewer_id else db.public_photo_view(photo)

    first_photos = [
        _folder_photo_public(place, photos[place["id"]][0]) for place in shown if photos.get(place["id"])
    ]
    rest_photos = [
        _folder_photo_public(place, photo) for place in shown for photo in photos.get(place["id"], [])[1:]
    ]
    preview_photos = (first_photos + rest_photos)[:3]
    return {
        **{key: folder[key] for key in ("id", "title", "emoji", "color", "created_at", "updated_at")},
        **_folder_links(folder, request),
        "preview_photos": preview_photos,
        "place_count": len(places),
        "place_ids": [place["id"] for place in places],
        "role": role,
        "is_owner": role == "owner",
        "member_count": member_count if member_count is not None else db.collection_member_count(folder["id"]),
        "items": items,
    }


def _folder_preview_view(
    folder: dict[str, Any], request: Request, *, viewer_id: str | None, batch: dict[str, Any],
) -> dict[str, Any]:
    """목록용 폴더 카드 하나(`GET /api/folders`) — 묶어 읽은 `batch` 만 쓴다."""
    role = ("owner" if folder.get("user_id") == viewer_id
            else batch.get("roles", {}).get(folder["id"]))
    places = batch.get("places", {}).get(folder["id"], [])
    shown = places[:3]
    photos_all = batch.get("photos", {})
    photos = {place["id"]: photos_all.get(place["id"], []) for place in shown}
    items = [
        {**{key: place[key] for key in ("id", "name", "category", "region", "lat", "lng")},
         "photos": [db.public_photo_view(photo) for photo in photos.get(place["id"], [])]
                   if place.get("owner_id") != viewer_id else photos.get(place["id"], [])}
        for place in shown
    ]
    # 폴더 카드 콜라주용 대표 사진(장소마다 첫 사진을 먼저, 모자라면 같은 장소의 다음 사진으로).
    def _folder_photo_public(place: dict[str, Any], photo: dict[str, Any]) -> dict[str, Any]:
        return photo if place.get("owner_id") == viewer_id else db.public_photo_view(photo)

    first_photos = [
        _folder_photo_public(place, photos[place["id"]][0]) for place in shown if photos.get(place["id"])
    ]
    rest_photos = [
        _folder_photo_public(place, photo) for place in shown for photo in photos.get(place["id"], [])[1:]
    ]
    preview_photos = (first_photos + rest_photos)[:3]
    return {
        **{key: folder[key] for key in ("id", "title", "emoji", "color", "created_at", "updated_at")},
        **_folder_links(folder, request),
        "preview_photos": preview_photos,
        "place_count": len(places),
        "place_ids": [place["id"] for place in places],
        "role": role,
        "is_owner": role == "owner",
        "member_count": batch.get("member_counts", {}).get(folder["id"], 0),
        "items": items,
    }


@app.get("/api/folders", tags=["folders"])
def list_folders(request: Request, ctx: Annotated[auth.AuthContext, Depends(auth_context)]) -> dict[str, Any]:
    """내 폴더 목록. 폴더마다 DB 를 되풀이하지 않고 한 번씩만 묻는다(`db.collections_overview`)."""
    folders = db.list_collections(ctx.owner_id)
    batch = db.collections_overview([folder["id"] for folder in folders], ctx.owner_id)
    items = [
        _folder_preview_view(folder, request, viewer_id=ctx.owner_id, batch=batch)
        for folder in folders
    ]
    return {"items": items, "total": len(items)}


@app.post("/api/folders", status_code=201, tags=["folders"])
def create_folder(
    payload: FolderCreate, request: Request, ctx: Annotated[auth.AuthContext, Depends(auth_context)],
) -> dict[str, Any]:
    if not payload.title:
        raise api_error(400, "empty_title", "폴더 이름을 입력해 주세요.")
    folder = db.create_collection(
        ctx.owner_id, payload.title, payload.emoji, place_ids=payload.place_ids, color=payload.color,
    )
    return _folder_view(folder, request, viewer_id=ctx.owner_id)


@app.get("/api/folders/{folder_id}", tags=["folders"])
def get_folder(
    folder_id: str, request: Request, ctx: Annotated[auth.AuthContext, Depends(auth_context)],
) -> dict[str, Any]:
    return _folder_view(_require_folder(db.get_collection(folder_id, ctx.owner_id)), request, viewer_id=ctx.owner_id)


@app.patch("/api/folders/{folder_id}", tags=["folders"])
def update_folder(
    folder_id: str, payload: FolderUpdate, request: Request, ctx: Annotated[auth.AuthContext, Depends(auth_context)],
) -> dict[str, Any]:
    _require_folder(db.get_collection(folder_id, ctx.owner_id))
    changes = payload.model_dump(exclude_unset=True)
    if "title" in changes and not changes["title"]:
        raise api_error(400, "empty_title", "폴더 이름을 입력해 주세요.")
    return _folder_view(
        _require_folder(db.update_collection(folder_id, changes, ctx.owner_id)), request, viewer_id=ctx.owner_id,
    )


@app.delete("/api/folders/{folder_id}", tags=["folders"])
def delete_folder(folder_id: str, ctx: Annotated[auth.AuthContext, Depends(auth_context)]) -> dict[str, Any]:
    if not db.delete_collection(folder_id, ctx.owner_id):
        _require_folder(None)
    return {"deleted": True, "id": folder_id}


@app.post("/api/folders/{folder_id}/places", tags=["folders"])
def add_folder_places(
    folder_id: str, payload: FolderPlaces, request: Request, ctx: Annotated[auth.AuthContext, Depends(auth_context)],
) -> dict[str, Any]:
    place_ids = [*payload.place_ids, *([payload.place_id] if payload.place_id else [])]
    valid = db.collection_add_places(folder_id, place_ids, ctx.owner_id)
    if valid is None:
        _require_folder(None)
    if not valid:
        raise api_error(400, "no_places", "내 지도에 저장된 장소를 골라 주세요.")
    return get_folder(folder_id, request, ctx)


@app.delete("/api/folders/{folder_id}/places/{place_id}", tags=["folders"])
def remove_folder_place(
    folder_id: str, place_id: str, request: Request, ctx: Annotated[auth.AuthContext, Depends(auth_context)],
) -> dict[str, Any]:
    if not db.collection_remove_place(folder_id, place_id, ctx.owner_id):
        _require_folder(None)
    return get_folder(folder_id, request, ctx)


@app.post("/api/folders/{folder_id}/share", tags=["folders"])
def share_folder(
    folder_id: str, request: Request, ctx: Annotated[auth.AuthContext, Depends(auth_context)],
) -> dict[str, Any]:
    folder = _require_folder(db.ensure_collection_share_code(folder_id, ctx.owner_id))
    links = _folder_links(folder, request)
    count = len(db.collection_place_ids(folder_id))
    title, emoji = folder["title"], folder["emoji"]
    share_title = title if title.endswith("폴더") else f"{title} 폴더"
    return {
        **links, "place_count": count, "title": title, "emoji": emoji, "color": folder["color"],
        "share_text": f"땅콩 · {emoji or ''}{share_title} ({count}곳)\n{links['share_url']}",
        # 같은 링크로 친구·연인이 함께 담을 수 있다는 안내(공유 문구는 기존 계약을 유지).
        "join_text": f"땅콩 · {emoji or ''}{share_title} 함께 담기 ({count}곳)\n{links['share_url']}",
    }


@app.delete("/api/folders/{folder_id}/share", tags=["folders"])
def unshare_folder(
    folder_id: str, request: Request, ctx: Annotated[auth.AuthContext, Depends(auth_context)],
) -> dict[str, Any]:
    """폴더 공유를 끈다. **기존 공동 편집자 권한도 함께 회수한다**(2차 보안 점검 H3)."""
    folder = _require_folder(db.update_collection(folder_id, {"share_code": None}, ctx.owner_id))
    db.clear_collection_members(folder["id"])
    return _folder_view(folder, request, viewer_id=ctx.owner_id)


@app.delete("/api/folders/{folder_id}/leave", tags=["folders"])
def leave_folder(
    folder_id: str, ctx: Annotated[auth.AuthContext, Depends(auth_context)],
) -> dict[str, Any]:
    """공동 편집 폴더에서 나간다. 공유가 꺼져 코드가 없어도 폴더 id 로 나갈 수 있다(F8)."""
    user = require_user(ctx)
    result = db.leave_collection(folder_id, user["id"])
    if result is None:
        raise api_error(404, "folder_not_found", "폴더를 찾을 수 없어요.")
    if result == "owner":
        raise api_error(400, "owner_cannot_leave", "내가 만든 폴더는 삭제로 정리해 주세요.")
    return {"left": result == "left", "folder_id": folder_id}


def _shared_folder_items(folder_id: str, viewer_id: str | None = None) -> list[dict[str, Any]]:
    places = db.collection_place_rows(folder_id)
    photos = db.photos_for_places(place["id"] for place in places)
    keys = list({place["canonical_place_key"] for place in places if place["canonical_place_key"]})
    saved = db.saved_place_ids(keys, viewer_id) if viewer_id else {}
    items = []
    for place in places:
        # 사진 메모도 공개 폴더에서 제외한다.
        public_photos = [{key: photo[key] for key in ("id", "url", "width", "height", "created_at")}
                         for photo in photos.get(place["id"], [])]
        items.append({
            **{key: place[key] for key in ("name", "region", "address", "category", "lat", "lng")},
            # 공유 폴더에 들어온 남의 캡션·AI 요약·자유 태그는 보내지 않는다(C4).
            "summary": public_summary(place), "ai_summary": None,
            "tags": public_tags(place.get("tags")),
            "menu": place["menus"],
            "coord": place["coord_accuracy"],
            "photos": public_photos,
            "route_links": map_links.route_links(place["name"], place["lat"], place["lng"]),
            "affiliate": affiliate.place_affiliate(place),
            **({"already_saved": place["canonical_place_key"] in saved} if viewer_id else {}),
        })
    return items


@app.get("/api/shared-folders/{code}", tags=["folders"])
def get_shared_folder(
    code: str, ctx: Annotated[auth.AuthContext, Depends(optional_auth_context)],
) -> dict[str, Any]:
    folder = _require_folder(db.get_collection_by_share_code(code))
    items = _shared_folder_items(folder["id"], ctx.owner_id)
    role = db.folder_role(folder["id"], ctx.owner_id) if ctx.owner_id else None
    return {
        "title": folder["title"], "emoji": folder["emoji"], "color": folder["color"],
        "place_count": len(items), "items": items, "shared_by": None,
        "role": role, "joined": role is not None, "can_edit": role in ("owner", "editor"),
        "member_count": db.collection_member_count(folder["id"]),
    }


@app.post("/api/shared-folders/{code}/join", tags=["folders"])
def join_shared_folder(
    code: str, request: Request, ctx: Annotated[auth.AuthContext, Depends(auth_context)],
) -> dict[str, Any]:
    """초대 코드로 같은 폴더를 함께 담는다(공동 편집). 주인·이미 참여한 사람은 멱등이다."""
    user = require_user(ctx)
    result = db.join_shared_folder(code, user["id"])
    if result is None:
        raise api_error(404, "folder_not_found", "공유 폴더를 찾을 수 없어요.")
    folder, role = result
    view = _folder_view(folder, request, viewer_id=user["id"])
    return {
        **view, "joined": True, "role": role,
        "message": "이 폴더를 함께 담을 수 있어요." if role == "editor" else "내가 만든 폴더예요.",
    }


@app.delete("/api/shared-folders/{code}/join", tags=["folders"])
def leave_shared_folder(
    code: str, ctx: Annotated[auth.AuthContext, Depends(auth_context)],
) -> dict[str, Any]:
    """공동 편집에서 나간다. 폴더와 장소는 그대로 남는다."""
    user = require_user(ctx)
    result = db.leave_shared_folder(code, user["id"])
    if result is None:
        raise api_error(404, "folder_not_found", "공유 폴더를 찾을 수 없어요.")
    if result == "owner":
        raise api_error(400, "owner_cannot_leave", "폴더 주인은 나갈 수 없어요. 폴더를 삭제하거나 공유를 끄면 돼요.")
    return {"left": True, "removed": result == "left"}


@app.post("/api/shared-folders/{code}/import", tags=["folders"])
def import_shared_folder(
    code: str, ctx: Annotated[auth.AuthContext, Depends(auth_context)],
) -> dict[str, Any]:
    user = require_user(ctx)
    result = db.import_shared_folder(code, user["id"])
    if result is None:
        raise api_error(404, "folder_not_found", "공유 폴더를 찾을 수 없어요.")
    created, skipped = result["created_count"], result["skipped_count"]
    return {**result, "total": created + skipped, "message": f"{created}곳을 담았어요 ({skipped}곳은 이미 있어요)",
            "places": [place_view(place, []) for place in result["places"]]}


@app.get("/f/{code}", response_class=HTMLResponse, include_in_schema=False)
def folder_landing(code: str, request: Request, ref: str | None = None) -> HTMLResponse:
    folder = db.get_collection_by_share_code(code)
    base_url = str(request.base_url)
    if folder is None:
        return HTMLResponse(share_page.render_missing_page(base_url), status_code=404)
    return HTMLResponse(
        folder_page.render_folder_page(
            folder, _shared_folder_items(folder["id"]), base_url, ref=ref or ""
        )
    )


# --------------------------------------------------------------------------- #
# 공유 핀별 좋아요·한줄 코멘트 (핀맵 보완)
# --------------------------------------------------------------------------- #
def _shared_collection_for_pin(slug: str, place_id: str) -> dict[str, Any]:
    """링크와 핀이 실제로 그 지도에 있는지 확인한다(없으면 404)."""
    collection = db.get_shared_collection(slug)
    if collection is None:
        raise api_error(404, "share_not_found", SHARE_NOT_FOUND_MESSAGE)
    if place_id not in (collection.get("place_ids") or []):
        raise api_error(404, "place_not_in_share", "이 공유 지도에 없는 장소예요.")
    return collection


@app.post("/api/collections/{slug}/places/{place_id}/like", tags=["share"])
def like_shared_place(
    slug: str,
    place_id: str,
    payload: PinLikeRequest,
    ctx: Annotated[auth.AuthContext, Depends(optional_auth_context)],
) -> dict[str, Any]:
    """핀에 하트를 누른다(본문이 없으면 토글). 같은 사람이 여러 번 눌러도 하나로 센다."""
    _rate_limit("pin_like", owner_id=ctx.owner_id)
    _shared_collection_for_pin(slug, place_id)
    liker = db.liker_key(ctx.owner_id, payload.viewer_key)
    if liker is None:
        raise api_error(400, "viewer_key_required", "좋아요를 남기려면 앱에서 공유 지도를 다시 열어 주세요.")
    return db.toggle_pin_like(slug, place_id, liker=liker, liked=payload.liked)


@app.post("/api/collections/{slug}/places/{place_id}/comments", status_code=201, tags=["share"])
def comment_shared_place(
    slug: str,
    place_id: str,
    payload: PinCommentCreate,
    ctx: Annotated[auth.AuthContext, Depends(optional_auth_context)],
) -> dict[str, Any]:
    """핀에 한줄 코멘트를 남긴다(로그인 없이도 가능). 작성자의 계정 이름은 쓰지 않는다.

    욕설·광고·스팸으로 보이는 글은 받지 않는다(App Store 1.2). 남의 글은 신고로 가린다.
    """
    _rate_limit("pin_comment", owner_id=ctx.owner_id)
    _shared_collection_for_pin(slug, place_id)
    allowed, reason = content_filter.review_comment(payload.body)
    if not allowed:
        raise api_error(400, "comment_blocked", content_filter.message_for(reason))
    comment = db.add_pin_comment(
        slug, place_id, payload.body, owner_id=ctx.owner_id, author_name=payload.author_name
    )
    comments = db.pin_comments_for(slug, [place_id], owner_id=ctx.owner_id).get(place_id, [])
    return {"comment": comment, "comments": comments, "comment_count": len(comments)}


@app.delete("/api/collections/{slug}/comments/{comment_id}", tags=["share"])
def delete_shared_place_comment(
    slug: str,
    comment_id: str,
    ctx: Annotated[auth.AuthContext, Depends(auth_context)],
) -> dict[str, Any]:
    """코멘트를 지운다. 쓴 사람 또는 공유 지도 주인만 지울 수 있다."""
    collection = db.get_shared_collection(slug)
    if collection is None:
        raise api_error(404, "share_not_found", SHARE_NOT_FOUND_MESSAGE)
    user = require_user(ctx)
    if not db.delete_pin_comment(
        comment_id, owner_id=user["id"], collection_owner_id=collection.get("owner_id"), slug=slug,
    ):
        raise api_error(404, "not_found", "지울 수 있는 코멘트가 아니에요.")
    return {"deleted": True, "id": comment_id}


REPORT_HIDE_THRESHOLD = 3


def _report_comment(
    slug: str, comment_id: str, payload: PinCommentReport | None, ctx: auth.AuthContext
) -> dict[str, Any]:
    collection = db.get_shared_collection(slug)
    if collection is None:
        raise api_error(404, "share_not_found", SHARE_NOT_FOUND_MESSAGE)
    comment = db.get_pin_comment(comment_id)
    if comment is None or comment["collection_slug"] != collection["slug"]:
        raise api_error(404, "not_found", "신고할 코멘트를 찾지 못했어요.")
    reporter = db.liker_key(ctx.owner_id, payload.viewer_key if payload else None)
    if reporter is None:
        raise api_error(400, "viewer_key_required", "신고를 남기려면 앱에서 공유 지도를 다시 열어 주세요.")
    if comment.get("owner_id") and comment["owner_id"] == ctx.owner_id:
        raise api_error(400, "own_comment", "내 코멘트는 신고할 수 없어요. 직접 지워 주세요.")
    try:
        threshold = int(os.environ.get("PIN_COMMENT_REPORT_HIDE_THRESHOLD", REPORT_HIDE_THRESHOLD))
    except ValueError:
        threshold = REPORT_HIDE_THRESHOLD
    result = db.report_pin_comment(comment_id, reporter_key=reporter, hide_threshold=threshold)
    if result is None:
        raise api_error(404, "not_found", "신고할 코멘트를 찾지 못했어요.")
    return {"reported": True, **result}


@app.post("/api/collections/{slug}/comments/{comment_id}/report", tags=["share"])
def report_shared_place_comment(
    slug: str,
    comment_id: str,
    ctx: Annotated[auth.AuthContext, Depends(optional_auth_context)],
    payload: PinCommentReport | None = None,
) -> dict[str, Any]:
    """공유 지도의 남의 코멘트를 신고한다. 같은 사람은 여러 번 눌러도 한 번만 센다.

    신고가 3회(환경변수 `PIN_COMMENT_REPORT_HIDE_THRESHOLD`) 쌓이면 그 코멘트를 자동으로 가린다.
    """
    return _report_comment(slug, comment_id, payload, ctx)


@app.post("/api/shared-maps/{share_token}/comments/{comment_id}/report", tags=["share"])
def report_shared_map_comment(
    share_token: str,
    comment_id: str,
    ctx: Annotated[auth.AuthContext, Depends(optional_auth_context)],
    payload: PinCommentReport | None = None,
) -> dict[str, Any]:
    """`share_token`(공유 코드)으로도 같은 신고를 받는다(저장소의 옛 이름 호환)."""
    return _report_comment(share_token, comment_id, payload, ctx)


# --------------------------------------------------------------------------- #
# 파티(모임) 공동 지도 · 투표 · 취향 매칭
# --------------------------------------------------------------------------- #
PARTY_NOT_FOUND_MESSAGE = "초대 코드에 맞는 파티가 없어요. 코드를 다시 확인해 주세요."
PARTY_SHARE_HEADLINE = "같이 갈 곳, 투표로 정해요"


def _party_code_or_404(code: str) -> dict[str, Any]:
    party = db.get_party_by_code(code)
    if party is None:
        raise api_error(404, "party_not_found", PARTY_NOT_FOUND_MESSAGE)
    return party


def _party_share_text(party: dict[str, Any], member_count: int, base_url: str | None = None) -> str:
    """카톡·문자로 붙일 한 덩이. 웹 초대 페이지 주소가 있으면 함께 넣는다(미리보기 카드)."""
    head = f"{party['title']}"
    if party.get("meet_date"):
        head += f" · {party['meet_date']}"
    base = (base_url or "").rstrip("/")
    lines = [
        head,
        f"초대 코드: {party['invite_code']} ({member_count}명)",
        f"{PARTY_SHARE_HEADLINE} 🥜 땅콩 앱에서 코드를 넣으면 같이 핀 올리고 투표할 수 있어요.",
    ]
    if base:
        lines.append(f"{base}/party/{party['invite_code']}")
    return "\n".join(lines)


def _party_range_error(meet_date: str | None, end_date: str | None) -> str | None:
    """만나는 날·끝나는 날 규칙. 문제가 있으면 사용자 문구를 돌려준다.

    - 끝나는 날이 있으면 시작일도 있어야 한다(시작 없이 끝만 있을 수 없다).
    - 둘 다 `YYYY-MM-DD`면 끝 ≥ 시작. 예년 무료 입력(예: `12/5 오후 3시`)은 버린다.
    """
    if not end_date:
        return None
    if not meet_date:
        return "끝나는 날은 만나는 날을 먼저 정해야 해요."
    try:
        start = date.fromisoformat(meet_date[:10])
        end = date.fromisoformat(end_date[:10])
    except ValueError:
        return None
    if end < start:
        return "끝나는 날은 만나는 날과 같거나 그 뒤여야 해요."
    return None


def _party_summary(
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
        party_ref = share_interest.ref_for(share_interest.target_for("party", str(party["invite_code"])))
        summary["ref"] = party_ref
        summary["share_url_ref"] = share_interest.with_ref(summary["share_url"], party_ref)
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
    }


def _party_detail(
    party: dict[str, Any],
    ctx: auth.AuthContext,
    viewer_key: str | None = None,
    base_url: str | None = None,
) -> dict[str, Any]:
    """파티 상세: 멤버·후보·득표·취향 매칭. 계정 id·다른 사람 장소 id 는 내보내지 않는다.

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

    raw_members = db.party_members(party["id"], owner_id=party.get("owner_id"))

    my_places = (
        db.list_places(limit=1000, owner_id=ctx.owner_id, include_samples=False) if ctx.owner_id else []
    )
    member_places = db.party_member_places(party["id"]) if ctx.owner_id else {}
    members: list[dict[str, Any]] = []
    for member in raw_members:
        mine = bool(ctx.owner_id) and member["user_id"] == ctx.owner_id
        member_match = None
        if ctx.owner_id and not mine and member["user_id"] in member_places:
            member_match = party_match.match_places(my_places, member_places[member["user_id"]])
        members.append(
            {
                # 계정 id 대신 파티 안에서만 쓰는 불투명 id(강퇴 API용, 계정 id 비노출).
                "member_id": _party_member_id(party["id"], member["user_id"]),
                "name": member["name"],
                "joined_at": member["joined_at"],
                "is_owner": member["is_owner"],
                "is_me": mine,
                "match": member_match,
            }
        )

    others: list[dict[str, Any]] = []
    for user_id, places in member_places.items():
        if ctx.owner_id and user_id == ctx.owner_id:
            continue
        others.extend(places)
    match = party_match.match_places(my_places, others) if ctx.owner_id else None

    photos = db.party_photos([party["id"]]).get(party["id"], [])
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
    )
    return {
        **summary,
        # 실시간 갱신(#23): 후보·투표·멤버·날짜가 바뀌면 값이 달라진다. 앱은 30초마다 비교만 한다.
        "revision": ":".join([
            db.party_revision(party["id"]),
            str(party.get("meet_date") or ""),
            str(party.get("end_date") or ""),
            str(party.get("title") or ""),
        ]),
        "photos": photos,
        "viewer": {
            "authenticated": bool(ctx.owner_id),
            "is_member": is_member,
            "can_vote": bool(voter) and is_member,
        },
        "members": members,
        "items": items,
        "match": match,
        "preview": False,
    }


def _party_member_id(party_id: str, user_id: str) -> str:
    """파티 안에서만 통하는 멤버 id(강퇴 버튼용). 계정 id 를 그대로 내보내지 않는다."""
    return "pm_" + hashlib.sha256(f"{party_id}:{user_id}".encode()).hexdigest()[:16]


def _party_member_by_public_id(party_id: str, member_id: str) -> str | None:
    for member in db.party_members(party_id):
        if _party_member_id(party_id, member["user_id"]) == member_id:
            return member["user_id"]
    return None


def _require_party_member(party: dict[str, Any], ctx: auth.AuthContext) -> dict[str, Any]:
    user = require_user(ctx)
    if db.party_member(party["id"], user["id"]) is None:
        raise api_error(403, "not_member", "파티에 참여한 뒤에 할 수 있어요. 초대 코드로 1초 만에 참여해 보세요.")
    return user


@app.post("/api/parties", status_code=201, tags=["party"])
def create_party(
    payload: PartyCreate,
    request: Request,
    ctx: Annotated[auth.AuthContext, Depends(auth_context)],
) -> dict[str, Any]:
    """파티(모임)를 만들고 초대 코드를 발급한다. 만든 사람은 바로 첫 멤버가 된다.

    테마 칩 하나로 바로 만들 수 있게 이름·날짜·메모는 모두 선택이다. 이름이 없으면
    `데이트 파티` / `12월 2일 파티`처럼 서버가 채운다.
    """
    user = require_user(ctx)
    title = payload.title or db.default_party_title(payload.theme)
    range_error = _party_range_error(payload.meet_date, payload.end_date)
    if range_error:
        raise api_error(400, "invalid_date_range", range_error)
    party = db.create_party(
        owner_id=user["id"],
        title=title,
        theme=payload.theme,
        memo=payload.memo,
        meet_date=payload.meet_date,
        end_date=payload.end_date,
        display_name=user.get("display_name"),
    )
    return _party_detail(party, ctx, base_url=str(request.base_url))


@app.patch("/api/parties/{code}", tags=["party"])
def update_party(
    code: str,
    payload: PartyUpdate,
    request: Request,
    ctx: Annotated[auth.AuthContext, Depends(auth_context)],
) -> dict[str, Any]:
    """파티 이름·테마·메모·만나는 날을 고伽다. 만든 사람만 바꿀 수 있다."""
    party = _party_code_or_404(code)
    user = require_user(ctx)
    if party.get("owner_id") != user["id"]:
        raise api_error(403, "not_owner", "파티를 만든 사람만 이름·날짜를 바꿀 수 있어요.")
    sent = payload.model_dump(exclude_unset=True)
    if "title" in sent and not sent["title"]:
        raise api_error(400, "empty_title", "파티 이름을 비울 수는 없어요.")
    changes: dict[str, Any] = {}
    if "title" in sent:
        changes["title"] = sent["title"][:60]
    if "theme" in sent:
        changes["theme"] = sent["theme"]
    if "memo" in sent:
        changes["memo"] = sent["memo"]
    if "meet_date" in sent:
        changes["meet_date"] = sent["meet_date"]
    if "end_date" in sent:
        changes["end_date"] = sent["end_date"]
    range_error = _party_range_error(
        changes.get("meet_date", party.get("meet_date")),
        changes.get("end_date", party.get("end_date")),
    )
    if range_error:
        raise api_error(400, "invalid_date_range", range_error)
    refreshed = db.update_party(party["id"], changes) or party
    return {**_party_detail(refreshed, ctx, base_url=str(request.base_url)), "updated": True}


@app.get("/api/parties", tags=["party"])
def list_parties(
    request: Request,
    ctx: Annotated[auth.AuthContext, Depends(auth_context)],
    theme: str | None = Query(default=None, max_length=20, description="테마 필터(데이트·친구·가족·회사·여행·기타)"),
) -> dict[str, Any]:
    """내가 만들었거나 참여한 파티 목록(최신 순). `theme`으로 테마만 걸러 볼 수 있다."""
    user = require_user(ctx)
    base_url = str(request.base_url)
    if theme and theme not in PARTY_THEMES:
        raise api_error(400, "invalid_theme", "테마는 데이트·친구·가족·회사·여행·기타 중 하나여야 해요.")
    rows = db.list_parties(user["id"], theme=theme)
    photo_map = db.party_photos([party["id"] for party in rows])
    top_map = db.party_top_places([party["id"] for party in rows])
    items = [
        _party_summary(
            {**party, "is_member": True},
            base_url,
            photos=photo_map.get(party["id"], []),
            top_place=top_map.get(party["id"]),
        )
        for party in rows
    ]
    return {"items": items, "total": len(items)}


@app.get("/api/parties/{code}", tags=["party"])
def get_party(
    code: str,
    request: Request,
    ctx: Annotated[auth.AuthContext, Depends(optional_auth_context)],
    viewer_key: str | None = Query(default=None, max_length=80, description="초대 없이 미리 보는 기기 키"),
) -> dict[str, Any]:
    """초대 코드로 파티를 연다. 로그인 전에도 후보와 득표를 **미리 구경**할 수 있다."""
    party = _party_code_or_404(code)
    return _party_detail(party, ctx, viewer_key, base_url=str(request.base_url))


@app.post("/api/parties/{code}/join", tags=["party"])
def join_party(
    code: str,
    request: Request,
    ctx: Annotated[auth.AuthContext, Depends(auth_context)],
    payload: PartyJoinRequest | None = None,
) -> dict[str, Any]:
    """초대 코드로 파티에 합류한다(게스트 계정도 1초 만에 참여)."""
    user = require_user(ctx)
    party = _party_code_or_404(code)
    db.join_party(party["id"], user["id"], (payload.display_name if payload else None) or user.get("display_name"))
    refreshed = db.get_party(party["id"]) or party
    return {
        "joined": True,
        "message": f"'{refreshed['title']}' 파티에 참여했어요!",
        **_party_detail(refreshed, ctx, base_url=str(request.base_url)),
    }


@app.post("/api/parties/{code}/places", status_code=201, tags=["party"])
def add_party_place(
    code: str,
    payload: PartyPlaceCreate,
    request: Request,
    ctx: Annotated[auth.AuthContext, Depends(auth_context)],
) -> JSONResponse:
    """파티원이 내 저장 장소(또는 새 장소)를 후보로 올린다. 같은 가게는 한 번만 올라간다."""
    party = _party_code_or_404(code)
    user = _require_party_member(party, ctx)
    if payload.place_id:
        place = db.get_place(payload.place_id, owner_id=user["id"])
        if place is None:
            raise api_error(404, "place_not_found", "내 땅콩에서 그 장소를 찾을 수 없어요.")
        if place.get("is_sample"):
            raise api_error(400, "sample_place", "예시 장소는 파티에 올릴 수 없어요. 내가 담은 곳을 골라 주세요.")
        data = {
            "place_id": place["id"],
            "canonical_place_key": place.get("canonical_place_key"),
            "name": place["name"],
            "region": place.get("region"),
            "address": place.get("address"),
            "category": place.get("category"),
            "lat": place.get("lat"),
            "lng": place.get("lng"),
            # 캡션 요약(summary)을 파티 후보 메모로 대신 쓰지 않는다(2차 점검 C4).
            "note": place.get("note"),
            "source_url": place.get("source_url"),
        }
    else:
        if not payload.name:
            raise api_error(400, "empty_place", "파티에 올릴 장소 이름을 입력해 주세요.")
        lat, lng = payload.lat, payload.lng
        if lat is None or lng is None:
            found_lat, found_lng, _accuracy = geocode.geocode(payload.name, payload.region, payload.address)
            if found_lat is not None and found_lng is not None:
                lat, lng = found_lat, found_lng
        data = {
            "place_id": None,
            "name": payload.name,
            "region": payload.region,
            "address": payload.address,
            "category": payload.category,
            "lat": lat,
            "lng": lng,
            "note": payload.note,
        }
    result = db.add_party_place(
        party["id"],
        user_id=user["id"],
        display_name=user.get("display_name"),
        data=data,
    )
    refreshed = db.get_party(party["id"]) or party
    message = "파티에 올렸어요!" if result["created"] else "이미 파티에 있는 곳이에요."
    return JSONResponse(
        status_code=201 if result["created"] else 200,
        content={
            **_party_detail(refreshed, ctx, base_url=str(request.base_url)),
            "created": result["created"],
            "message": message,
        },
    )


@app.post("/api/parties/{code}/places/{item_id}/vote", tags=["party"])
def vote_party_place(
    code: str,
    item_id: str,
    payload: PartyVoteRequest,
    ctx: Annotated[auth.AuthContext, Depends(auth_context)],
) -> dict[str, Any]:
    """`여기 가고 싶어! ❤️` 투표 토글. 파티원만 누를 수 있고, 득표순 목록을 함께 돌려준다."""
    party = _party_code_or_404(code)
    user = _require_party_member(party, ctx)
    voter = db.liker_key(user["id"], payload.viewer_key)
    assert voter is not None
    result = db.toggle_party_vote(party["id"], item_id, voter_key=voter, liked=payload.liked)
    if result is None:
        raise api_error(404, "item_not_found", "이 파티에 없는 후보예요.")
    items = db.party_items(party["id"], voter, owner_id=user["id"])
    message = "여기 가고 싶어! ❤️" if result["voted_by_me"] else "투표를 취소했어요."
    return {**result, "items": items, "message": message}


@app.post("/api/parties/{code}/route", tags=["party"])
def party_route(
    code: str,
    ctx: Annotated[auth.AuthContext, Depends(auth_context)],
    limit: int = Query(default=4, ge=2, le=8, description="동선에 넣을 득표 상위 후보 수"),
    mode: str = Query(default="walk", pattern="^(walk|car)$"),
) -> dict[str, Any]:
    """득표 상위 장소로 바로 동선을 짠다(직선 거리·평균 속도 어림값)."""
    party = _party_code_or_404(code)
    _require_party_member(party, ctx)
    places = db.party_places_for_route(party["id"], limit)
    if len(places) < 2:
        raise api_error(400, "not_enough_places", "투표한 곳이 2곳 이상이어야 동선을 짤 수 있어요.")
    plan = route_planner.plan_route(places, start=None, mode=mode, return_to_start=False)
    for stop in plan["stops"]:
        stop["route_links"] = map_links.route_links(stop["name"], stop["lat"], stop["lng"])
    plan["generated_at"] = db.timestamp()
    plan["party_invite_code"] = party["invite_code"]
    return plan


@app.post("/api/parties/{code}/leave", tags=["party"])
def leave_party(code: str, ctx: Annotated[auth.AuthContext, Depends(auth_context)]) -> dict[str, Any]:
    """파티에서 나간다(초대 코드로 잘못 들어온 사람도 나갈 수 있게, 2차 점검 F1)."""
    party = _party_code_or_404(code)
    user = require_user(ctx)
    result = db.leave_party(party["id"], user["id"])
    if result == "owner":
        raise api_error(400, "owner_cannot_leave", "만든 사람은 파티를 삭제해 주세요.")
    return {"left": result == "left", "party_id": party["id"]}


@app.delete("/api/parties/{code}", tags=["party"])
def delete_party(code: str, ctx: Annotated[auth.AuthContext, Depends(auth_context)]) -> dict[str, Any]:
    """파티를 지운다(만든 사람만). 후보·투표·멤버도 함께 지운다(F1)."""
    party = _party_code_or_404(code)
    user = require_user(ctx)
    if party.get("owner_id") != user["id"]:
        raise api_error(403, "not_owner", "만든 사람만 파티를 지울 수 있어요.")
    if not db.delete_party(party["id"], user["id"]):
        raise api_error(404, "not_found", "파티를 찾을 수 없어요.")
    return {"deleted": True, "id": party["id"]}


@app.delete("/api/parties/{code}/items/{item_id}", tags=["party"])
def delete_party_item(
    code: str, item_id: str, ctx: Annotated[auth.AuthContext, Depends(auth_context)]
) -> dict[str, Any]:
    """후보를 뺀다(올린 사람 또는 파티 만든 사람). 투표도 함께 지운다(F1)."""
    party = _party_code_or_404(code)
    user = _require_party_member(party, ctx)
    if not db.delete_party_item(
        party["id"], item_id, user_id=user["id"], party_owner_id=party.get("owner_id")
    ):
        raise api_error(404, "not_found", "후보를 찾을 수 없어요.")
    return {"deleted": True, "id": item_id}


@app.delete("/api/parties/{code}/members/{member_id}", tags=["party"])
def kick_party_member(
    code: str, member_id: str, ctx: Annotated[auth.AuthContext, Depends(auth_context)]
) -> dict[str, Any]:
    """멤버를 내보낸다(파티 만든 사람만). 그 사람의 투표도 함께 지운다(F1)."""
    party = _party_code_or_404(code)
    user = require_user(ctx)
    if party.get("owner_id") != user["id"]:
        raise api_error(403, "not_owner", "만든 사람만 멤버를 내보낼 수 있어요.")
    target = _party_member_by_public_id(party["id"], member_id)
    if target is None:
        raise api_error(404, "not_found", "파티 멤버를 찾을 수 없어요.")
    if target == user["id"]:
        raise api_error(400, "cannot_kick_self", "나가기는 '파티 나가기'로 해 주세요.")
    db.remove_party_member(party["id"], target)
    return {"kicked": True, "member_id": member_id}


# --------------------------------------------------------------------------- #
# 추천코드(레퍼럴): 내 코드·초대한 친구 수·7일 패스
# --------------------------------------------------------------------------- #
@app.get("/api/referrals/me", tags=["referrals"])
def my_referral(request: Request, ctx: Annotated[auth.AuthContext, Depends(auth_context)]) -> dict[str, Any]:
    """내 추천코드와 초대 현황. 코드는 처음 요청할 때 만들어 계정에 붙는다."""
    user = require_user(ctx)
    summary = db.referral_summary(user["id"], str(request.base_url))
    if summary is None:
        raise api_error(401, "unauthorized", "계정을 찾을 수 없어요. 다시 로그인해 주세요.")
    return summary


@app.post("/api/referrals/apply", tags=["referrals"])
def apply_referral(
    payload: ReferralApplyRequest,
    request: Request,
    ctx: Annotated[auth.AuthContext, Depends(auth_context)],
) -> dict[str, Any]:
    """친구의 추천코드를 적용한다. 자기 자신 금지·1회 제한, 둘 다 7일 패스를 받는다."""
    user = require_user(ctx)
    try:
        result = db.apply_referral(user["id"], payload.code)
    except db.ReferralError as exc:
        status = 409 if exc.code == "already_applied" else 400
        raise api_error(status, exc.code, exc.message) from exc
    refreshed = db.get_user(user["id"])
    return {"user": refreshed or user, **result}


# --------------------------------------------------------------------------- #
# 앱 '의견 보내기' (2026-12-17)
# - 별도 구글폼 없이 앱 안에서 버그 제보·기능 제안·기타를 한 줄로 받아 DB에 쌓는다.
# - 로그인 전(게스트·만료 토큰)에도 보낼 수 있어야 해서 `optional_auth_context`를 쓴다.
# --------------------------------------------------------------------------- #
@app.post("/api/feedback", status_code=201, tags=["feedback"])
def send_feedback(
    payload: FeedbackCreate,
    ctx: Annotated[auth.AuthContext, Depends(optional_auth_context)],
) -> dict[str, Any]:
    """앱이 보낸 한 줄 피드백을 저장한다(응답에는 저장 id만 돌려준다)."""
    _rate_limit("feedback", 10, owner_id=ctx.owner_id)
    item = db.create_feedback(
        category=payload.category,
        message=payload.message,
        user_id=ctx.owner_id,
        app_version=payload.app_version,
        build=payload.build,
        platform=payload.platform,
    )
    return {"ok": True, "id": item["id"], "created_at": item["created_at"]}


# --------------------------------------------------------------------------- #
# 화면 (웹 UI + iOS Share Extension 딥링크)
# --------------------------------------------------------------------------- #
def _public_base_url(request: Request) -> str:
    """배포 도메인 기준 절대 주소(끝 슬래시 없음). canonical·OG·sitemap 에 쓴다."""
    return (
        os.environ.get("PINMAP_PUBLIC_BASE_URL")
        or os.environ.get("RENDER_EXTERNAL_URL")
        or str(request.base_url)
    ).rstrip("/")


def _index_response(request: Request) -> HTMLResponse:
    if not INDEX_FILE.exists():
        raise api_error(500, "ui_missing", "UI 파일이 없습니다.")
    # canonical·og:image 는 절대 URL 이어야 해서 요청 도메인으로 치환해 내려준다.
    body = INDEX_FILE.read_text(encoding="utf-8").replace(
        "__PUBLIC_BASE_URL__", escape(_public_base_url(request))
    )
    return HTMLResponse(body, headers={"Cache-Control": "no-store"})


# AdMob app-ads.txt (개발자 웹사이트 도메인이 이 서버일 때 광고 수익화 검증용).
APP_ADS_TXT = "google.com, pub-3979420208130919, DIRECT, f08c47fec0942fa0\n"


@app.get("/app-ads.txt", include_in_schema=False)
def app_ads_txt() -> Response:
    return Response(content=APP_ADS_TXT, media_type="text/plain; charset=utf-8")


@app.get("/robots.txt", include_in_schema=False)
def robots_txt(request: Request) -> Response:
    """검색 크롤러: 공개 정책 페이지와 홈만 허용하고 API·공유 개인 페이지는 막는다."""
    base = _public_base_url(request)
    body = (
        "User-agent: *\n"
        "Allow: /$\n"
        "Allow: /privacy\n"
        "Allow: /terms\n"
        "Allow: /support\n"
        "Disallow: /api/\n"
        "Disallow: /m/\n"
        "Disallow: /p/\n"
        "Disallow: /f/\n"
        "Disallow: /party/\n"
        "\n"
        f"Sitemap: {base}/sitemap.xml\n"
    )
    return Response(
        content=body,
        media_type="text/plain; charset=utf-8",
        headers={"Cache-Control": "public, max-age=3600"},
    )


@app.get("/sitemap.xml", include_in_schema=False)
def sitemap_xml(request: Request) -> Response:
    """검색에 노출할 공개 URL 4개(`/`, `/privacy`, `/terms`, `/support`)."""
    urls = legal.page_urls(_public_base_url(request))
    entries = "".join(
        f"  <url><loc>{escape(urls[key])}</loc></url>\n"
        for key in ("home", "privacy", "terms", "support")
    )
    body = (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
        f"{entries}"
        "</urlset>\n"
    )
    return Response(
        content=body,
        media_type="application/xml; charset=utf-8",
        headers={"Cache-Control": "public, max-age=3600"},
    )


@app.get("/", include_in_schema=False)
def index(request: Request) -> HTMLResponse:
    return _index_response(request)


@app.get("/share", include_in_schema=False)
def share(
    request: Request, url: str | None = None, text: str | None = None, title: str | None = None
) -> HTMLResponse:
    """iOS Share Extension이 여는 딥링크. 쿼리는 프론트에서 읽어 자동 추출한다."""
    return _index_response(request)


@app.get("/m/{slug}", include_in_schema=False, response_class=HTMLResponse)
def shared_map_page(slug: str, request: Request, ref: str | None = None):
    """카카오톡·인스타 미리보기용 공유 페이지. 서버가 OG 메타 태그를 채워 내려준다."""
    collection = db.get_shared_collection(slug)
    if collection is None:
        return HTMLResponse(
            share_page.render_missing_page(str(request.base_url)), status_code=404
        )
    places = db.collection_places(collection)
    db.increment_shared_collection(slug, "view_count")
    base_url = str(request.base_url)
    html_body = share_page.render_share_page(
        collection,
        places,
        base_url=base_url,
        include_notes=collection["include_notes"],
        # 코스마다 다른 미리보기 카드(#22). 그리지 못하면 정적 카드로 물러선다.
        image_url=share_page.collection_card_url(base_url, slug),
        ref=ref or "",
    )
    return HTMLResponse(html_body)


@app.get("/party/{code}", include_in_schema=False, response_class=HTMLResponse)
def party_invite_page(code: str, request: Request, ref: str | None = None):
    """파티 초대 웹 페이지. 카톡 미리보기에 파티 이름·초대 코드가 뜨고, 앱 딥링크로 이어진다."""
    party = db.get_party_by_code(code)
    if party is None:
        return HTMLResponse(
            invite_page.render_invite_missing_page(
                str(request.base_url), "초대 코드가 만료됐거나 주소가 잘못됐어요."
            ),
            status_code=404,
        )
    items = db.party_items(party["id"])
    return HTMLResponse(
        invite_page.render_party_page(party, items, str(request.base_url), ref=ref or "")
    )


@app.get("/join", include_in_schema=False, response_class=HTMLResponse)
def referral_invite_page(request: Request, ref: str | None = None):
    """추천코드 초대 웹 페이지. 앱이 없어도 코드가 보이고, 앱이 있으면 바로 연다."""
    code = db.normalize_referral_code(ref)
    if code is None:
        return HTMLResponse(
            invite_page.render_invite_missing_page(
                str(request.base_url), "추천코드가 비었거나 형식이 맞지 않아요."
            ),
            status_code=404,
        )
    return HTMLResponse(invite_page.render_referral_page(code, str(request.base_url)))


@app.get("/party", include_in_schema=False)
def party_invite_redirect() -> JSONResponse:
    """`/party`만 열면 코드가 없다는 걸 JSON이 아니라 안내로 알린다."""
    return JSONResponse(
        status_code=400,
        content={"error": {"code": "party_code_required", "message": "초대 코드가 필요해요. 예: /party/k7m2q9"}},
    )


app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")


# --------------------------------------------------------------------------- #
# 정책·지원 페이지 (App Store·Google Play 심사 필수 URL, issue #4)
# --------------------------------------------------------------------------- #
def _legal_response(body: str) -> HTMLResponse:
    """정책 페이지: 로그인 없이 열리는 공개 문서라 짧게 캐시하고 심사 봇이 그대로 읽게 둔다."""
    return HTMLResponse(body, headers={"Cache-Control": "public, max-age=600"})


@app.get("/privacy", include_in_schema=False, response_class=HTMLResponse)
def privacy_page(request: Request) -> HTMLResponse:
    """개인정보 처리방침. App Store Connect·Play Console의 개인정보 처리방침 URL로 쓴다."""
    return _legal_response(legal.render_privacy_page(_public_base_url(request)))


@app.get("/terms", include_in_schema=False, response_class=HTMLResponse)
def terms_page(request: Request) -> HTMLResponse:
    """서비스 이용약관. 앱과 스토어 심사 자료에서 링크한다."""
    return _legal_response(legal.render_terms_page(_public_base_url(request)))


@app.get("/support", include_in_schema=False, response_class=HTMLResponse)
def support_page(request: Request) -> HTMLResponse:
    """고객 지원(App Store 필수 Support URL): 이용 방법·FAQ·계정 삭제·문의처."""
    return _legal_response(legal.render_support_page(_public_base_url(request)))
