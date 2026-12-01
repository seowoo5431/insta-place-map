"""FastAPI 앱: 장소 저장·조회·수정·삭제, 인스타 추출, 기분별 추천, 정적 UI."""

from __future__ import annotations

import os
import time
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from . import __version__, db
from .models import ExtractRequest, PlaceCreate, PlaceUpdate, runnable_input
from .services import extractor, geocode, recommender

STATIC_DIR = Path(__file__).resolve().parent / "static"
INDEX_FILE = STATIC_DIR / "index.html"


@asynccontextmanager
async def lifespan(_: FastAPI):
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
    """응답에 UI가 바로 쓰는 파생 필드를 붙인다."""
    view = dict(place)
    view["has_coords"] = place.get("lat") is not None and place.get("lng") is not None
    view["coord_label"] = geocode.format_coord(place.get("lat"), place.get("lng"))
    return view


# --------------------------------------------------------------------------- #
# 상태/메타
# --------------------------------------------------------------------------- #
@app.get("/api/health")
def health() -> dict[str, Any]:
    return {"status": "ok", "version": __version__, "places": db.stats()["total"], "db": str(db.db_path().name)}


@app.get("/api/meta")
def meta() -> dict[str, Any]:
    return {
        "tags": extractor.TAG_VOCAB,
        "categories": db.CATEGORIES,
        "statuses": [
            {"key": "before", "label": "방문 전"},
            {"key": "visited", "label": "방문 완료"},
        ],
        "moods": recommender.mood_list(),
        "geocode": geocode.provider_status(),
        "stats": db.stats(),
        "version": __version__,
    }


# --------------------------------------------------------------------------- #
# 장소 CRUD
# --------------------------------------------------------------------------- #
@app.get("/api/places")
def list_places(
    tag: str | None = Query(default=None),
    status: str | None = Query(default=None),
    category: str | None = Query(default=None),
    q: str | None = Query(default=None),
    sort: str = Query(default="recent"),
    limit: int = Query(default=200, ge=1, le=500),
) -> dict[str, Any]:
    items = db.list_places(tag=tag, status=status, category=category, q=q, sort=sort, limit=limit)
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
    q: str = Query(default="", max_length=80),
    limit: int = Query(default=5, ge=1, le=10),
) -> dict[str, Any]:
    query = q.strip()
    if not query:
        raise api_error(400, "empty_query", "찾을 가게명이나 주소를 입력해 주세요.")
    _rate_limit()
    return {**geocode.search_places(query, limit=limit), "providers": geocode.provider_status()}


@app.post("/api/places", status_code=201)
def create_place(payload: PlaceCreate) -> dict[str, Any]:
    data = payload.model_dump()
    if data.get("lat") is None or data.get("lng") is None:
        lat, lng, accuracy = geocode.geocode(data["name"], data.get("region"), data.get("address"))
        if lat is not None and lng is not None:
            data.update({"lat": lat, "lng": lng, "coord_accuracy": data.get("coord_accuracy") or accuracy})
    if data.get("coord_accuracy") is None and data.get("lat") is not None:
        data["coord_accuracy"] = "approx"
    return place_view(db.create_place(data))


@app.get("/api/places/{place_id}")
def get_place(place_id: str) -> dict[str, Any]:
    place = db.get_place(place_id)
    if not place:
        raise api_error(404, "not_found", "저장된 장소를 찾을 수 없습니다.")
    return place_view(place)


@app.patch("/api/places/{place_id}")
def patch_place(place_id: str, payload: PlaceUpdate) -> dict[str, Any]:
    changes = payload.model_dump(exclude_unset=True)
    if not changes:
        raise api_error(400, "empty_body", "수정할 항목이 없습니다.")
    if changes.get("lat") is not None and changes.get("lng") is not None:
        changes.setdefault("coord_accuracy", "manual")
    if "lat" in changes and "lng" in changes and (changes["lat"] is None or changes["lng"] is None):
        changes["coord_accuracy"] = None
    updated = db.update_place(place_id, changes)
    if not updated:
        raise api_error(404, "not_found", "저장된 장소를 찾을 수 없습니다.")
    return place_view(updated)


@app.delete("/api/places/{place_id}")
def delete_place(place_id: str) -> dict[str, Any]:
    if not db.delete_place(place_id):
        raise api_error(404, "not_found", "저장된 장소를 찾을 수 없습니다.")
    return {"deleted": True, "id": place_id}


# --------------------------------------------------------------------------- #
# 인스타 추출
# --------------------------------------------------------------------------- #
@app.post("/api/places/extract")
def extract_place(payload: ExtractRequest) -> dict[str, Any]:
    url = (payload.url or "").strip() or None
    text = (payload.text or "").strip() or None
    if not runnable_input(url, text):
        raise api_error(400, "empty_input", "인스타 링크나 캡션을 붙여넣어 주세요.")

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
        data["tags"] = [tag for tag in data.get("tags", []) if tag in extractor.TAG_VOCAB]
        data["menus"] = [{"name": item["name"], "price": item.get("price")} for item in data.get("menus", [])]
        saved = db.create_place(data)
        result["saved"] = place_view(saved)

    return result


# --------------------------------------------------------------------------- #
# 기분별 추천
# --------------------------------------------------------------------------- #
@app.get("/api/recommendations")
def recommendations(
    mood: str | None = Query(default=None),
    limit: int = Query(default=3, ge=1, le=10),
) -> dict[str, Any]:
    places = db.list_places(limit=500)
    if not places:
        return {"mood": recommender.normalize_mood(mood), "mood_label": "저장한 곳이 없어요", "items": []}
    result = recommender.recommend(places, mood=mood, limit=limit)
    result["items"] = [{**item, "place": place_view(item["place"])} for item in result["items"]]
    return result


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
