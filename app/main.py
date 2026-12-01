"""FastAPI 앱: 장소 저장·조회·수정·삭제, 인스타 추출, 기분별 추천, 인증, 랭킹, 정적 UI."""

from __future__ import annotations

import os
import time
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated, Any

from fastapi import Depends, FastAPI, HTTPException, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from fastapi.staticfiles import StaticFiles

from . import __version__, auth, db
from .models import (
    AppleLoginRequest,
    ExtractRequest,
    GoogleLoginRequest,
    GuestLoginRequest,
    PlaceCreate,
    PlaceUpdate,
    RankingSaveRequest,
    runnable_input,
)
from .services import extractor, geocode, recommender

STATIC_DIR = Path(__file__).resolve().parent / "static"
INDEX_FILE = STATIC_DIR / "index.html"

_bearer = HTTPBearer(
    auto_error=False,
    description="`POST /api/auth/apple|google|guest` 에서 받은 access_token",
)


@asynccontextmanager
async def lifespan(_: FastAPI):
    auth.validate_config()
    db.init_db()
    yield


app = FastAPI(
    lifespan=lifespan,
    title="핀맵 API",
    version=__version__,
    description="인스타그램에서 본 맛집·카페를 저장하고, 기분에 맞춰 다시 꺼내 보는 개인 지도 API",
)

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


def place_view(place: dict[str, Any]) -> dict[str, Any]:
    """응답에 UI가 바로 쓰는 파생 필드를 붙인다. `owner_id`는 절대 내보내지 않는다."""
    view = {key: value for key, value in place.items() if key != "owner_id"}
    view["has_coords"] = place.get("lat") is not None and place.get("lng") is not None
    view["coord_label"] = geocode.format_coord(place.get("lat"), place.get("lng"))
    return view


# --------------------------------------------------------------------------- #
# 상태/메타
# --------------------------------------------------------------------------- #
@app.get("/api/health")
def health() -> dict[str, Any]:
    return {"status": "ok", "version": __version__, "places": db.total_places(), "db": db.backend_label()}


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
        "version": __version__,
    }


# --------------------------------------------------------------------------- #
# 인증
# --------------------------------------------------------------------------- #
def _login_result(user: dict[str, Any]) -> dict[str, Any]:
    return {**auth.create_access_token(user["id"], provider=user["provider"]), "user": user}


@app.post("/api/auth/apple", tags=["auth"])
def login_apple(payload: AppleLoginRequest) -> dict[str, Any]:
    """Sign in with Apple. identity_token을 검증하고 자체 액세스 토큰을 준다."""
    claims = auth.verify_apple_identity_token(payload.identity_token)
    user = db.upsert_user(
        "apple",
        str(claims["sub"]),
        email=payload.email or claims.get("email"),
        display_name=payload.display_name or claims.get("name"),
    )
    return _login_result(user)


@app.post("/api/auth/google", tags=["auth"])
def login_google(payload: GoogleLoginRequest) -> dict[str, Any]:
    """Google 로그인(안드로이드/갤럭시). id_token 검증 후 자체 액세스 토큰 발급."""
    claims = auth.verify_google_identity_token(payload.id_token)
    user = db.upsert_user(
        "google",
        str(claims["sub"]),
        email=payload.email or claims.get("email"),
        display_name=payload.display_name or claims.get("name"),
    )
    return _login_result(user)


@app.post("/api/auth/guest", tags=["auth"])
def login_guest(payload: GuestLoginRequest | None = None) -> dict[str, Any]:
    """로그인 없이 앱을 둘러보는 게스트 계정. 기기당 한 번만 만들면 토큰을 보관해 쓴다."""
    if not auth.guest_login_allowed():
        raise api_error(403, "guest_login_disabled", "게스트 로그인이 꺼져 있어요. 로그인해 주세요.")
    display_name = (payload.display_name if payload else None) or "게스트"
    user = db.upsert_user("guest", f"g_{uuid.uuid4().hex}", display_name=display_name)
    return _login_result(user)


@app.get("/api/auth/me", tags=["auth"])
def get_me(ctx: Annotated[auth.AuthContext, Depends(auth_context)]) -> dict[str, Any]:
    user = require_user(ctx)
    return {"user": user, "stats": db.stats(owner_id=ctx.owner_id)}


@app.delete("/api/auth/me", tags=["auth"])
def delete_account(ctx: Annotated[auth.AuthContext, Depends(auth_context)]) -> dict[str, Any]:
    """계정 삭제(App Store 심사 필수). 계정과 그 계정이 저장한 장소를 함께 지운다."""
    user = require_user(ctx)
    deleted = db.delete_user(user["id"])
    return {"deleted": True, "user_id": user["id"], **deleted}


# --------------------------------------------------------------------------- #
# 장소 CRUD (소유자 범위)
# --------------------------------------------------------------------------- #
@app.get("/api/places")
def list_places(
    ctx: Annotated[auth.AuthContext, Depends(auth_context)],
    tag: str | None = Query(default=None),
    status: str | None = Query(default=None),
    category: str | None = Query(default=None),
    q: str | None = Query(default=None),
    sort: str = Query(default="recent"),
    limit: int = Query(default=200, ge=1, le=500),
) -> dict[str, Any]:
    items = db.list_places(
        tag=tag, status=status, category=category, q=q, sort=sort, limit=limit, owner_id=ctx.owner_id
    )
    return {
        "items": [place_view(item) for item in items],
        "total": len(items),
        "filters": {"tag": tag, "status": status, "category": category, "q": q, "sort": sort},
    }


# --------------------------------------------------------------------------- #
# 장소 후보 검색 (카카오·네이버·Nominatim·오프라인 사전)
# --------------------------------------------------------------------------- #
RATE_LIMIT_DEFAULT = 5
_rate_events: dict[str, list[float]] = {}


def _rate_limit(bucket: str = "place_search") -> None:
    """사용자 요청 한도(기본 분당 5회). 외부 API 쿼터를 지키기 위한 장치."""
    try:
        limit = int(os.environ.get("PLACE_SEARCH_RATE_LIMIT", RATE_LIMIT_DEFAULT))
        window = float(os.environ.get("PLACE_SEARCH_RATE_WINDOW", 60))
    except ValueError:
        limit, window = RATE_LIMIT_DEFAULT, 60.0
    if limit <= 0:
        return
    now = time.monotonic()
    events = [stamp for stamp in _rate_events.get(bucket, []) if now - stamp < window]
    if len(events) >= limit:
        retry_after = max(1, int(round(window - (now - events[0]))))
        raise HTTPException(
            status_code=429,
            detail={
                "error": {
                    "code": "rate_limited",
                    "message": f"장소 검색은 분당 {limit}회까지 가능해요. {retry_after}초 뒤에 다시 시도해 주세요.",
                }
            },
            headers={"Retry-After": str(retry_after)},
        )
    events.append(now)
    _rate_events[bucket] = events


def reset_rate_limits() -> None:
    """테스트·재기동 시 한도 카운터를 비운다."""
    _rate_events.clear()


@app.get("/api/places/search")
def search_places(
    ctx: Annotated[auth.AuthContext, Depends(auth_context)],
    q: str = Query(default="", max_length=80),
    limit: int = Query(default=5, ge=1, le=10),
) -> dict[str, Any]:
    query = q.strip()
    if not query:
        raise api_error(400, "empty_query", "찾을 가게명이나 주소를 입력해 주세요.")
    _rate_limit()
    return {**geocode.search_places(query, limit=limit), "providers": geocode.provider_status()}


@app.post("/api/places", status_code=201)
def create_place(payload: PlaceCreate, ctx: Annotated[auth.AuthContext, Depends(auth_context)]) -> dict[str, Any]:
    data = payload.model_dump()
    if data.get("lat") is None or data.get("lng") is None:
        lat, lng, accuracy = geocode.geocode(data["name"], data.get("region"), data.get("address"))
        if lat is not None and lng is not None:
            data.update({"lat": lat, "lng": lng, "coord_accuracy": data.get("coord_accuracy") or accuracy})
    if data.get("coord_accuracy") is None and data.get("lat") is not None:
        data["coord_accuracy"] = "approx"
    return place_view(db.create_place(data, owner_id=ctx.owner_id))


@app.get("/api/places/{place_id}")
def get_place(place_id: str, ctx: Annotated[auth.AuthContext, Depends(auth_context)]) -> dict[str, Any]:
    place = db.get_place(place_id, owner_id=ctx.owner_id)
    if not place:
        raise api_error(404, "not_found", "저장된 장소를 찾을 수 없습니다.")
    return place_view(place)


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
    return place_view(updated)


@app.delete("/api/places/{place_id}")
def delete_place(place_id: str, ctx: Annotated[auth.AuthContext, Depends(auth_context)]) -> dict[str, Any]:
    if not db.delete_place(place_id, owner_id=ctx.owner_id):
        raise api_error(404, "not_found", "저장된 장소를 찾을 수 없습니다.")
    return {"deleted": True, "id": place_id}


# --------------------------------------------------------------------------- #
# 인스타 추출
# --------------------------------------------------------------------------- #
@app.post("/api/places/extract")
def extract_place(payload: ExtractRequest, ctx: Annotated[auth.AuthContext, Depends(auth_context)]) -> dict[str, Any]:
    url = (payload.url or "").strip() or None
    text = (payload.text or "").strip() or None
    if not runnable_input(url, text):
        raise api_error(400, "empty_input", "링크나 캡션을 붙여넣어 주세요.")

    result = extractor.extract_place(url=url, text=text)
    draft = result["draft"]

    # 좌표가 없고 지역을 알면 한 번 더 시도(오프라인 사전)
    if draft.get("lat") is None and draft.get("region"):
        lat, lng, accuracy = geocode.geocode(draft.get("name"), draft.get("region"), draft.get("address"))
        if lat is not None:
            draft.update({"lat": lat, "lng": lng, "coord_accuracy": accuracy})

    result["draft"] = draft
    result["saved"] = None

    if payload.save:
        data = {**draft}
        if data.get("source_platform") not in extractor.SOURCE_LABELS or data.get("source_platform") == "none":
            data["source_platform"] = None
        data["tags"] = [tag for tag in data.get("tags", []) if tag in extractor.TAG_VOCAB]
        data["menus"] = [{"name": item["name"], "price": item.get("price")} for item in data.get("menus", [])]
        saved = db.create_place(data, owner_id=ctx.owner_id)
        result["saved"] = place_view(saved)

    return result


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
# 랭킹 (여러 사용자의 저장 수 집계)
# --------------------------------------------------------------------------- #
RANKING_MIN_USERS_DEFAULT = 3
EMPTY_RANKING_MESSAGE = "아직 순위를 만들 만큼 데이터가 없어요. 장소를 더 저장하면 인기 순위가 채워져요."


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
    return {
        "items": views,
        "total": len(views),
        "limit": limit,
        "period": period,
        "filters": {"region": region, "category": category},
        "min_users": min_users,
        "empty": len(views) == 0,
        "message": None if views else EMPTY_RANKING_MESSAGE,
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
    result = db.save_from_ranking(key, owner_id=ctx.owner_id)
    if result is None:
        raise api_error(404, "not_found", "랭킹에서 찾을 수 없는 장소예요.")
    place = place_view(result["place"])
    return JSONResponse(
        status_code=201 if result["created"] else 200,
        content={"created": result["created"], "place": place, "place_id": place["id"], "key": key},
    )


# --------------------------------------------------------------------------- #
# 화면 (웹 UI + iOS Share Extension 딥링크)
# --------------------------------------------------------------------------- #
def _index_response() -> FileResponse:
    if not INDEX_FILE.exists():
        raise api_error(500, "ui_missing", "UI 파일이 없습니다.")
    return FileResponse(INDEX_FILE, headers={"Cache-Control": "no-store"})


@app.get("/", include_in_schema=False)
def index() -> FileResponse:
    return _index_response()


@app.get("/share", include_in_schema=False)
def share(url: str | None = None, text: str | None = None, title: str | None = None) -> FileResponse:
    """iOS Share Extension이 여는 딥링크. 쿼리는 프론트에서 읽어 자동 추출한다."""
    return _index_response()


app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")
