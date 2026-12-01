"""API 요청/응답 모델 (pydantic v2)."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from .db import CATEGORIES, CATEGORY_ALIASES
from .services.extractor import SOURCE_LABELS, TAG_VOCAB

# 세분화된 6종 카테고리(핀맵 보완). 예전 값(식당·디저트·바)은 검증 단계에서 새 값으로 옮긴다.
Category = Literal["맛집", "카페", "술집", "쇼핑", "숙소", "기타"]


def _normalize_category(value: str) -> str:
    """예전 앱이 보낸 값도 받아 준다(식당→맛집, 디저트→카페, 바→술집)."""
    text = value.strip()
    text = CATEGORY_ALIASES.get(text, text)
    if text not in CATEGORIES:
        raise ValueError(f"카테고리는 {', '.join(CATEGORIES)} 중 하나여야 합니다.")
    return text


class MenuItem(BaseModel):
    name: str = Field(min_length=1, max_length=40)
    price: int | None = Field(default=None, ge=0, le=1_000_000)


class PlaceBase(BaseModel):
    model_config = ConfigDict(extra="ignore")

    name: str = Field(min_length=1, max_length=60)
    region: str | None = Field(default=None, max_length=40)
    address: str | None = Field(default=None, max_length=120)
    category: Category = "기타"
    menus: list[MenuItem] = Field(default_factory=list)
    summary: str | None = Field(default=None, max_length=200)
    tags: list[str] = Field(default_factory=list)
    note: str | None = Field(default=None, max_length=200)
    rating: int = Field(default=0, ge=0, le=5)
    status: Literal["before", "visited"] = "before"
    lat: float | None = Field(default=None, ge=-90, le=90)
    lng: float | None = Field(default=None, ge=-180, le=180)
    coord_accuracy: Literal["exact", "approx", "manual"] | None = None
    source_url: str | None = None
    source_text: str | None = None
    station: str | None = Field(default=None, max_length=60)
    # 링크를 어디서 공유했는지(instagram·youtube·naver_blog·kakao_map·naver_map·tiktok·web)
    source_platform: str | None = Field(default=None, max_length=20)

    @field_validator("name")
    @classmethod
    def _strip_name(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("가게명을 입력해 주세요.")
        return value

    @field_validator("tags")
    @classmethod
    def _filter_tags(cls, value: list[str]) -> list[str]:
        kept = [tag for tag in dict.fromkeys(value) if tag in TAG_VOCAB]
        return kept[:5]

    @field_validator("source_platform")
    @classmethod
    def _check_source_platform(cls, value: str | None) -> str | None:
        # 모르는 값(예: 링크 없는 캡션의 "none")은 저장하지 않는다.
        return value if value in SOURCE_LABELS and value != "none" else None

    @field_validator("category", mode="before")
    @classmethod
    def _check_category(cls, value: str) -> str:
        return _normalize_category(value)


class PlaceCreate(PlaceBase):
    model_config = ConfigDict(extra="ignore", json_schema_extra={"example": {"name": "어니언 성수", "region": "성수동", "category": "카페"}})


class PlaceUpdate(BaseModel):
    model_config = ConfigDict(extra="ignore")

    name: str | None = Field(default=None, min_length=1, max_length=60)
    region: str | None = Field(default=None, max_length=40)
    address: str | None = Field(default=None, max_length=120)
    category: Category | None = None
    menus: list[MenuItem] | None = None
    summary: str | None = Field(default=None, max_length=200)
    tags: list[str] | None = None
    note: str | None = Field(default=None, max_length=200)
    rating: int | None = Field(default=None, ge=0, le=5)
    status: Literal["before", "visited"] | None = None
    lat: float | None = Field(default=None, ge=-90, le=90)
    lng: float | None = Field(default=None, ge=-180, le=180)
    coord_accuracy: Literal["exact", "approx", "manual"] | None = None
    source_url: str | None = None
    station: str | None = Field(default=None, max_length=60)
    source_platform: str | None = Field(default=None, max_length=20)

    @field_validator("tags")
    @classmethod
    def _filter_tags(cls, value: list[str] | None) -> list[str] | None:
        if value is None:
            return None
        return [tag for tag in dict.fromkeys(value) if tag in TAG_VOCAB][:5]

    @field_validator("category", mode="before")
    @classmethod
    def _check_category(cls, value: str | None) -> str | None:
        return None if value is None else _normalize_category(value)


class ExtractRequest(BaseModel):
    url: str | None = Field(default=None, max_length=2000)
    text: str | None = Field(default=None, max_length=8000)
    save: bool = False


class SharedCollectionCreate(BaseModel):
    """공유 지도·코스 만들기(issue #11).

    - `place_ids`를 주면 그 장소들만(손으로 고른 코스), 없으면 `region`·`tag`·`category`
      필터에 맞는 내 장소 전체를 공유한다.
    - `include_notes`가 False(기본)면 메모·별점은 공유 페이지에 나가지 않는다.
    """

    model_config = ConfigDict(extra="ignore")

    title: str = Field(min_length=1, max_length=60)
    description: str | None = Field(default=None, max_length=200)
    region: str | None = Field(default=None, max_length=40)
    tag: str | None = Field(default=None, max_length=20)
    category: Category | None = None
    place_ids: list[str] = Field(default_factory=list, max_length=500)
    include_notes: bool = False

    @field_validator("title")
    @classmethod
    def _strip_title(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("공유 제목을 입력해 주세요.")
        return value

    @field_validator("place_ids")
    @classmethod
    def _clean_place_ids(cls, value: list[str]) -> list[str]:
        return [str(place_id).strip() for place_id in dict.fromkeys(value) if str(place_id).strip()][:500]

    @field_validator("tag")
    @classmethod
    def _check_tag(cls, value: str | None) -> str | None:
        if value is None or not value.strip() or value in ("전체", "all"):
            return None
        if value not in TAG_VOCAB:
            raise ValueError(f"태그는 {', '.join(TAG_VOCAB)} 중 하나여야 합니다.")
        return value


class RankingSaveRequest(BaseModel):
    """랭킹 카드의 1탭 담기. `key`는 `GET /api/rankings`가 준 항목의 `key`."""

    model_config = ConfigDict(extra="ignore")

    key: str = Field(min_length=1, max_length=200)

    @field_validator("key")
    @classmethod
    def _strip_key(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("랭킹 항목 키를 넣어 주세요.")
        return value


class OutboundEventRequest(BaseModel):
    """길찾기·제휴 링크 클릭 익명 카운터(issue #13). 개인 식별자는 보내지 않는다."""

    model_config = ConfigDict(extra="ignore")

    type: Literal["kakao_route", "naver_route", "affiliate_booking"]


class AdFreeVerifyRequest(BaseModel):
    """광고 제거 1회 결제 영수증(issue #13). `test`는 개발용 테스트 결제다."""

    model_config = ConfigDict(extra="ignore")

    provider: Literal["apple", "google", "test"]
    receipt: str = Field(min_length=1, max_length=8192)
    product_id: str | None = Field(default=None, max_length=120)

    @field_validator("receipt")
    @classmethod
    def _strip_receipt(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("영수증 정보를 넣어 주세요.")
        return value


# --------------------------------------------------------------------------- #
# 인증
# --------------------------------------------------------------------------- #
class AppleLoginRequest(BaseModel):
    """Sign in with Apple이 앱에 준 identity token(JWT). 이름·이메일은 최초 로그인에만 온다."""

    model_config = ConfigDict(extra="ignore")

    identity_token: str = Field(min_length=10, max_length=8192)
    display_name: str | None = Field(default=None, max_length=60)
    email: str | None = Field(default=None, max_length=200)


class GoogleLoginRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    id_token: str = Field(min_length=10, max_length=8192)
    display_name: str | None = Field(default=None, max_length=60)
    email: str | None = Field(default=None, max_length=200)


class GuestLoginRequest(BaseModel):
    """로그인 없이 둘러보는 체험 계정. display_name은 선택."""

    model_config = ConfigDict(extra="ignore")

    display_name: str | None = Field(default=None, max_length=60)


class KakaoLoginRequest(BaseModel):
    """카카오 로그인. 앱은 인가 코드(`code`+`redirect_uri`) 또는 액세스 토큰을 보낸다.

    둘 다 없으면 라우트가 `400 invalid_request`로 알린다(필드를 둘 중 하나로 쓰기 때문에
    스키마 검증이 아니라 인증 단계에서 판단한다).
    """

    model_config = ConfigDict(extra="ignore")

    code: str | None = Field(default=None, max_length=4096)
    redirect_uri: str | None = Field(default=None, max_length=2000)
    access_token: str | None = Field(default=None, max_length=8192)
    display_name: str | None = Field(default=None, max_length=60)
    email: str | None = Field(default=None, max_length=200)


class NaverLoginRequest(BaseModel):
    """네이버 로그인. 인가 코드(`code`+`state`+`redirect_uri`) 또는 액세스 토큰."""

    model_config = ConfigDict(extra="ignore")

    code: str | None = Field(default=None, max_length=4096)
    state: str | None = Field(default=None, max_length=512)
    redirect_uri: str | None = Field(default=None, max_length=2000)
    access_token: str | None = Field(default=None, max_length=8192)
    display_name: str | None = Field(default=None, max_length=60)
    email: str | None = Field(default=None, max_length=200)


# --------------------------------------------------------------------------- #
# 동선 짜기 (핀맵 보완: 저장한 곳 2곳 이상으로 코스 추천)
# --------------------------------------------------------------------------- #
class RouteStart(BaseModel):
    """출발지(현재 위치 또는 검색으로 고른 지점). 없으면 첫 번째 장소에서 출발한다."""

    model_config = ConfigDict(extra="ignore")

    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)
    label: str | None = Field(default=None, max_length=40)


class RoutePlanRequest(BaseModel):
    """저장한 장소 id 2~12곳으로 최적 방문 순서를 계산한다."""

    model_config = ConfigDict(extra="ignore")

    place_ids: list[str] = Field(min_length=2, max_length=12)
    start: RouteStart | None = None
    mode: Literal["walk", "car"] = "walk"
    return_to_start: bool = False

    @field_validator("place_ids")
    @classmethod
    def _clean_ids(cls, value: list[str]) -> list[str]:
        kept = [str(place_id).strip() for place_id in dict.fromkeys(value) if str(place_id).strip()]
        if len(kept) < 2:
            raise ValueError("동선을 짜려면 장소를 2곳 이상 골라 주세요.")
        return kept[:12]


# --------------------------------------------------------------------------- #
# 장소 사진 (핀맵 보완: 음식·분위기 사진 + 한줄 메모)
# --------------------------------------------------------------------------- #
class PlacePhotoCreate(BaseModel):
    """base64 이미지 한 장. `data:image/jpeg;base64,` 접두사가 붙어 와도 받는다."""

    model_config = ConfigDict(extra="ignore")

    data_base64: str = Field(min_length=24, max_length=4_000_000)
    mime: Literal["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"] = "image/jpeg"
    caption: str | None = Field(default=None, max_length=40)
    width: int | None = Field(default=None, ge=1, le=12_000)
    height: int | None = Field(default=None, ge=1, le=12_000)

    @field_validator("data_base64")
    @classmethod
    def _strip_prefix(cls, value: str) -> str:
        text = value.strip()
        if text.startswith("data:") and "," in text:
            text = text.split(",", 1)[1]
        return "".join(text.split())  # 줄바꿈·공백 제거


# --------------------------------------------------------------------------- #
# 공유 핀별 좋아요·한줄 코멘트 (핀맵 보완)
# --------------------------------------------------------------------------- #
class PinLikeRequest(BaseModel):
    """`liked`가 없으면 토글. 비로그인 열람자는 `viewer_key`(기기 임의 키)로 구분한다."""

    model_config = ConfigDict(extra="ignore")

    liked: bool | None = None
    viewer_key: str | None = Field(default=None, max_length=80)


class PinCommentCreate(BaseModel):
    """핀 한 곳에 남기는 한줄 코멘트(최대 120자)."""

    model_config = ConfigDict(extra="ignore")

    body: str = Field(min_length=1, max_length=120)
    author_name: str | None = Field(default=None, max_length=20)
    viewer_key: str | None = Field(default=None, max_length=80)

    @field_validator("body")
    @classmethod
    def _strip_body(cls, value: str) -> str:
        text = value.strip()
        if not text:
            raise ValueError("한줄 코멘트를 입력해 주세요.")
        return text


def runnable_input(url: str | None, text: str | None) -> bool:
    """빈 요청은 라우트에서 400 empty_input으로 돌려준다."""
    return bool((url or "").strip() or (text or "").strip())
