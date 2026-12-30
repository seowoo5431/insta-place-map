"""API 요청/응답 모델 (pydantic v2)."""

from __future__ import annotations

from typing import Any, Literal, Self

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from .db import CATEGORIES, CATEGORY_ALIASES
from .services import capture
from .services.extractor import SOURCE_LABELS, detect_source_platform, is_public_post_reference, public_post_photo
from .services.tags import normalize_tag, normalize_tags

# 세분화된 6종 카테고리(핀맵 보완). 예전 값(식당·디저트·바)은 검증 단계에서 새 값으로 옮긴다.
Category = Literal["맛집", "카페", "술집", "쇼핑", "숙소", "기타"]

# 파티(모임) 테마 6종. 사용자가 말한 '커플'은 데이트에, '우정'은 친구에 합쳐 겹치지 않게 한다.
# '회사'는 회사·동아리·모임을 포괄한다.
PARTY_THEMES: tuple[str, ...] = ("데이트", "친구", "가족", "회사", "여행", "기타")
PartyTheme = Literal["데이트", "친구", "가족", "회사", "여행", "기타"]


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


class AISummaryBullet(BaseModel):
    """AI 핵심 요약의 불릿 한 줄(추천 메뉴·분위기·방문 팁)."""

    model_config = ConfigDict(extra="ignore")

    key: str = Field(default="etc", max_length=12)
    label: str = Field(default="한 줄", max_length=12)
    text: str = Field(min_length=1, max_length=80)


class AISummary(BaseModel):
    """한 줄 제목 + 불릿(최대 4개). 추출기가 만들고 사용자가 메모로 옮길 수 있다."""

    model_config = ConfigDict(extra="ignore")

    headline: str = Field(min_length=1, max_length=120)
    bullets: list[AISummaryBullet] = Field(default_factory=list, max_length=4)


class PlaceBase(BaseModel):
    model_config = ConfigDict(extra="ignore")

    name: str = Field(min_length=1, max_length=60)
    region: str | None = Field(default=None, max_length=40)
    address: str | None = Field(default=None, max_length=120)
    category: Category = "기타"
    # 세부 업종(베이커리·브런치·전시·팝업 등). 칩 필터(#45)에 쓴다.
    sub_category: str | None = Field(default=None, max_length=40)
    menus: list[MenuItem] = Field(default_factory=list)
    summary: str | None = Field(default=None, max_length=200)
    ai_summary: AISummary | None = None
    tags: list[str] = Field(default_factory=list)
    note: str | None = Field(default=None, max_length=200)
    rating: int = Field(default=0, ge=0, le=5)
    status: Literal["before", "visited"] = "before"
    lat: float | None = Field(default=None, ge=-90, le=90)
    lng: float | None = Field(default=None, ge=-180, le=180)
    coord_accuracy: Literal["exact", "approx", "manual"] | None = None
    source_url: str | None = None
    source_photo_url: str | None = Field(default=None, max_length=4096)
    source_text: str | None = None
    station: str | None = Field(default=None, max_length=60)
    # 링크를 어디서 공유했는지(instagram·youtube·naver_blog·kakao_map·naver_map·tiktok·web)
    source_platform: str | None = Field(default=None, max_length=20)

    @model_validator(mode="after")
    def _check_source_photo(self) -> Self:
        platform = detect_source_platform(self.source_url)
        self.source_photo_url = (
            public_post_photo(self.source_photo_url, platform)
            if is_public_post_reference(self.source_url, platform) else None
        )
        return self

    @field_validator("name")
    @classmethod
    def _strip_name(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("가게명을 입력해 주세요.")
        return value

    @field_validator("tags")
    @classmethod
    def _clean_tags(cls, value: list[str]) -> list[str]:
        # 자유 태그(Central Save): 사전에 없는 말도 살리되 길이·개수만 지킨다.
        return normalize_tags(value)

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


class PlaceIdsRequest(BaseModel):
    """여러 장소에 한 번에 적용할 때의 id 목록(영업시간 배치 조회·일괄 삭제, #11·#44)."""

    model_config = ConfigDict(extra="ignore")

    place_ids: list[str] = Field(min_length=1, max_length=60)


class PlaceIdsBulkRequest(BaseModel):
    """일괄 삭제(#11): 한 번에 최대 200곳."""

    model_config = ConfigDict(extra="ignore")

    place_ids: list[str] = Field(min_length=1, max_length=200)


class MapSymbolSave(BaseModel):
    q: str = Field(min_length=1, max_length=80)
    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)
    name: str = Field(min_length=1, max_length=60)
    # 네이버에서 찾은 가게는 주소가 비어 있을 수 있다(지도 이름표만 있는 곳) — 좌표로 확인한다.
    address: str = Field(default="", max_length=120)


class PlaceUpdate(BaseModel):
    model_config = ConfigDict(extra="ignore")

    name: str | None = Field(default=None, min_length=1, max_length=60)
    region: str | None = Field(default=None, max_length=40)
    address: str | None = Field(default=None, max_length=120)
    category: Category | None = None
    sub_category: str | None = Field(default=None, max_length=40)
    menus: list[MenuItem] | None = None
    summary: str | None = Field(default=None, max_length=200)
    ai_summary: AISummary | None = None
    tags: list[str] | None = None
    note: str | None = Field(default=None, max_length=200)
    rating: int | None = Field(default=None, ge=0, le=5)
    status: Literal["before", "visited"] | None = None
    visited: bool | None = None
    visited_at: str | None = None
    visit_verdict: Literal["love", "ok", "skip"] | None = None
    visit_note: str | None = Field(default=None, max_length=120)

    @field_validator("visit_note", "visited_at", mode="before")
    @classmethod
    def _clean_visit_text(cls, value: Any) -> Any:
        return (value.strip() or None) if isinstance(value, str) else value

    lat: float | None = Field(default=None, ge=-90, le=90)
    lng: float | None = Field(default=None, ge=-180, le=180)
    coord_accuracy: Literal["exact", "approx", "manual"] | None = None
    source_url: str | None = None
    station: str | None = Field(default=None, max_length=60)
    source_platform: str | None = Field(default=None, max_length=20)

    @field_validator("tags")
    @classmethod
    def _clean_tags(cls, value: list[str] | None) -> list[str] | None:
        if value is None:
            return None
        return normalize_tags(value)

    @field_validator("category", mode="before")
    @classmethod
    def _check_category(cls, value: str | None) -> str | None:
        return None if value is None else _normalize_category(value)



class PlaceAnalysisJobCreate(BaseModel):
    model_config = ConfigDict(extra="ignore")
    url: str | None = Field(default=None, max_length=2000)
    text: str | None = Field(default=None, max_length=8000)
    idempotency_key: str = Field(min_length=1, max_length=200)
    manual_save: bool = False
    # 공유 시트에서 바로 고른 폴더(선택). 앱이 결과를 저장할 때 이 폴더에 담는다.
    folder_id: str | None = Field(default=None, max_length=40)
    # iOS 공유 확장(또는 그 대기 큐 재전송)에서 온 링크. 확실한 장소는 서버가 바로 저장한다.
    source: Literal["ios_share"] | None = None
    # 공유 시트의 '새 폴더 만들기'로 적은 이름(선택). 서버가 그 이름의 폴더를 만들어 결과를 담는다(2026-12-21).
    new_folder_name: str | None = Field(default=None, max_length=60)

    @field_validator("idempotency_key")
    @classmethod
    def _key(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("idempotency_key를 넣어 주세요.")
        return value


class ShareExtensionRegistration(BaseModel):
    push_token: str | None = Field(default=None, pattern=r"^(?:Expo|Exponent)PushToken\[[A-Za-z0-9_-]{1,128}\]$", max_length=150)


class PlaceAnalysisJobRetry(BaseModel):
    model_config = ConfigDict(extra="ignore")
    text: str | None = Field(default=None, max_length=8000)

class ExtractRequest(BaseModel):
    url: str | None = Field(default=None, max_length=2000)
    text: str | None = Field(default=None, max_length=8000)
    save: bool = False


class MultiExtractRequest(BaseModel):
    """한 게시물에서 여러 장소 후보를 찾는다(사용자가 체크해 한 번에 저장)."""

    model_config = ConfigDict(extra="ignore")

    url: str | None = Field(default=None, max_length=2000)
    text: str | None = Field(default=None, max_length=8000)
    limit: int = Field(default=5, ge=2, le=30)


# --------------------------------------------------------------------------- #
# 캡처 일괄 담기 (Central Save + 피드맵: 스크린샷 최대 10장)
# --------------------------------------------------------------------------- #
class CaptureImage(BaseModel):
    """캡처 한 장. 앱이 base64로 보내고, 글자를 못 읽는 환경에서는 text_hint·name_hint가 단서가 된다."""

    model_config = ConfigDict(extra="ignore")

    data_base64: str = Field(min_length=24, max_length=4_000_000)
    mime: Literal["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"] = "image/jpeg"
    width: int | None = Field(default=None, ge=1, le=12_000)
    height: int | None = Field(default=None, ge=1, le=12_000)
    # 캡처 카드에 함께 붙여넣은 글(선택). 있으면 OCR 없이도 후보를 만든다.
    text_hint: str | None = Field(default=None, max_length=capture.TEXT_HINT_MAX)
    # 캡처에서 읽었거나 사용자가 아는 상호명(선택).
    name_hint: str | None = Field(default=None, max_length=60)

    @field_validator("data_base64")
    @classmethod
    def _strip_prefix(cls, value: str) -> str:
        return strip_base64(value)

    @field_validator("text_hint", "name_hint")
    @classmethod
    def _strip_hint(cls, value: str | None) -> str | None:
        if value is None:
            return None
        # 줄바꿈은 남긴다: 캡처 캡션의 📍 마커 줄이 주소 줄과 붙으면 이름이 길어진다.
        text = "\n".join(line.strip() for line in value.splitlines() if line.strip())
        return text or None


class CaptureExtractRequest(BaseModel):
    """스크린샷 1~10장. 순서(`index`)를 그대로 응답에 돌려준다."""

    model_config = ConfigDict(extra="ignore")

    captures: list[CaptureImage] = Field(min_length=capture.CAPTURE_MIN, max_length=capture.CAPTURE_MAX)


class PlaceShareCreate(BaseModel):
    """장소 1곳 공유(#20). 무엇을 함께 공개할지 작성자가 고른다(기본은 모두 비공개)."""

    model_config = ConfigDict(extra="ignore")

    include_notes: bool = False
    include_visits: bool = False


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
    # '다녀옴 · 또 갈래요' 배지를 공유 페이지에 보여 줄지(작성자 동의, 기본 비공개).
    include_visits: bool = False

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
        # 자유 태그: 공유 문서를 만들 때도 사전에 없는 태그를 그대로 받는다.
        tag = normalize_tag(value)
        if not tag:
            raise ValueError("태그는 1~12자로 넣어 주세요.")
        return tag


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

    type: Literal["kakao_route", "naver_route", "tmap_route", "affiliate_booking"]


class ShareInterestEventRequest(BaseModel):
    """공유·초대 웹의 '출시 알림 신청'·설치 클릭 익명 카운터(D-1, 2026-12-18).

    웹 버튼은 `interest`·`install_click`만 보낸다. `target`은 `m:<slug>` 꼴, `ref`는 공유물을
    가리키는 짧은 문자열이다. 개인 식별자(이메일·기기 id)는 받지 않는다.
    """

    model_config = ConfigDict(extra="ignore")

    kind: Literal["interest", "install_click"] = "interest"
    target: str | None = Field(default=None, max_length=64)
    ref: str | None = Field(default=None, max_length=64)


class AppOpenEventRequest(BaseModel):
    """앱 첫 실행 어트리뷰션(다음 빌드에서 연결). 오늘은 엔드포인트 모양만 정해 둔다.

    앱이 공유 링크의 `ref`를 알고 첫 실행 때 한 번 보내면, 웹 유입 → 설치를 한 줄로 이어 본다.
    """

    model_config = ConfigDict(extra="ignore")

    ref: str = Field(min_length=1, max_length=64)
    platform: Literal["ios", "android", "web"] = "ios"


class AdFreeVerifyRequest(BaseModel):
    """광고 제거 1회 결제 영수증(issue #13). `test`는 개발용 테스트 결제다."""

    model_config = ConfigDict(extra="ignore")

    provider: Literal["apple", "google", "test"]
    receipt: str = Field(min_length=1, max_length=8192)
    product_id: str | None = Field(default=None, max_length=120)
    # 사용자가 직접 '구매 복원'을 누른 요청인가. 계정 식별값이 없는 예전 결제(Google Play)는
    # 이 요청에서만 적용된다(자동 적용 금지 — 7차 점검).
    restore: bool = False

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
class NicknameUpdate(BaseModel):
    """내 정보에서만 쓰는 계정별 닉네임. 로그인 정보·사용자 ID는 입력받지 않는다."""

    model_config = ConfigDict(extra="forbid")
    nickname: str = Field(strict=True, max_length=80)

    @field_validator("nickname")
    @classmethod
    def normalize_nickname(cls, value: str) -> str:
        # 줄바꿈·제어 문자·방향 덮어쓰기를 차단하되 이모지 결합 문자는 허용한다.
        if any(ord(char) < 32 or 127 <= ord(char) <= 159 or 0xD800 <= ord(char) <= 0xDFFF
               or 0x202A <= ord(char) <= 0x202E or 0x2066 <= ord(char) <= 0x2069
               or char in "\u2028\u2029"
               for char in value):
            raise ValueError("닉네임은 줄바꿈 없이 입력해 주세요.")
        nickname = value.strip()
        if not 1 <= len(nickname) <= 24 or not any(
            not (char.isspace() or char in "\u200b\u200c\u200d\ufeff") for char in nickname
        ):
            raise ValueError("닉네임은 1~24자로 입력해 주세요.")
        return nickname


class AppleLoginRequest(BaseModel):
    """Sign in with Apple이 앱에 준 identity token(JWT). 이름·이메일은 최초 로그인에만 온다.

    `authorization_code`는 계정 삭제(5.1.1(v)) 때 Apple 연결을 해제하려고 refresh_token 으로
    교환한다. 앱이 보내지 않아도 로그인·앱 이용은 그대로 된다(삭제 시 안내만 달라진다).
    """

    model_config = ConfigDict(extra="ignore")

    identity_token: str = Field(min_length=10, max_length=8192)
    authorization_code: str | None = Field(default=None, max_length=8192)
    display_name: str | None = Field(default=None, max_length=60)
    email: str | None = Field(default=None, max_length=200)


class GoogleLoginRequest(BaseModel):
    model_config = ConfigDict(extra="ignore", str_strip_whitespace=True)

    id_token: str | None = Field(default=None, min_length=10, max_length=8192)
    code: str | None = Field(default=None, min_length=1, max_length=4096)
    redirect_uri: str | None = Field(default=None, min_length=1, max_length=2000)
    code_verifier: str | None = Field(default=None, min_length=1, max_length=128)
    display_name: str | None = Field(default=None, max_length=60)
    email: str | None = Field(default=None, max_length=200)

    @model_validator(mode="after")
    def _credential_required(self) -> Self:
        if self.id_token is None and (self.code is None or self.redirect_uri is None):
            raise ValueError("id_token 또는 code와 redirect_uri가 필요해요.")
        return self


class GuestLoginRequest(BaseModel):
    """로그인 없이 둘러보는 체험 계정. display_name은 선택.

    초대 링크로 들어왔으면 `invite_code`(추천코드)·`party_code`(파티 초대 코드)를 함께 보내
    가입과 동시에 1초 만에 혜택·파티까지 이어진다(실패해도 로그인은 그대로 성공).
    """

    model_config = ConfigDict(extra="ignore")

    display_name: str | None = Field(default=None, max_length=60)
    invite_code: str | None = Field(default=None, max_length=20)
    party_code: str | None = Field(default=None, max_length=20)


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


class CourseRecommendRequest(BaseModel):
    """AI 자연어 코스 추천 요청. `theme`은 화면의 빠른 칩과 같은 한국어 라벨이다."""

    model_config = ConfigDict(extra="ignore")

    prompt: str = Field(min_length=1, max_length=200)
    theme: Literal["데이트", "카페투어", "맛집탐방", "저녁술집", "혼자산책"] | None = None
    lat: float | None = Field(default=None, ge=-90, le=90)
    lng: float | None = Field(default=None, ge=-180, le=180)
    mode: Literal["walk", "car"] = "walk"
    limit: int = Field(default=3, ge=2, le=3)

    @field_validator("prompt")
    @classmethod
    def _strip_prompt(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("어떤 코스를 원하는지 한 줄로 적어 주세요.")
        return value


class NearbyEventsRequest(BaseModel):
    lat: float = Field(ge=-90, le=90, allow_inf_nan=False)
    lng: float = Field(ge=-180, le=180, allow_inf_nan=False)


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


class RouteDirectionsStop(BaseModel):
    """실제 길찾기를 부를 경유지 하나(동선의 번호 순 그대로)."""

    model_config = ConfigDict(extra="ignore")

    name: str = Field(default="", max_length=80)
    lat: float = Field(ge=-90, le=90, allow_inf_nan=False)
    lng: float = Field(ge=-180, le=180, allow_inf_nan=False)


class RouteDirectionsRequest(BaseModel):
    """동선의 인접 구간 2~6곳을 카카오 실제 길찾기로 묻는다(2026-12-21)."""

    model_config = ConfigDict(extra="ignore")

    mode: Literal["walk", "transit", "car"] = "walk"
    stops: list[RouteDirectionsStop] = Field(min_length=2, max_length=6)


# --------------------------------------------------------------------------- #
# 장소 사진 (핀맵 보완: 음식·분위기 사진 + 한줄 메모)
# --------------------------------------------------------------------------- #
def strip_base64(value: str) -> str:
    """`data:image/jpeg;base64,` 접두사와 줄바꿈·공백을 걷어낸 base64 본문."""
    text = value.strip()
    if text.startswith("data:") and "," in text:
        text = text.split(",", 1)[1]
    return "".join(text.split())


class PlacePhotoCreate(BaseModel):
    """base64 이미지 한 장. `data:image/jpeg;base64,` 접두사가 붙어 와도 받는다."""

    model_config = ConfigDict(extra="ignore")

    # kind='visit'는 다녀왔어요 기록 사진, 'place'는 음식·분위기 사진(기본).
    kind: Literal["place", "visit"] = "place"
    data_base64: str = Field(min_length=24, max_length=4_000_000)
    mime: Literal["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"] = "image/jpeg"
    caption: str | None = Field(default=None, max_length=40)
    width: int | None = Field(default=None, ge=1, le=12_000)
    height: int | None = Field(default=None, ge=1, le=12_000)

    @field_validator("data_base64")
    @classmethod
    def _strip_prefix(cls, value: str) -> str:
        return strip_base64(value)


# --------------------------------------------------------------------------- #
# 일괄 저장 (캡처로 담기: 후보 여러 곳을 한 번에 + 캡처 원본을 사진으로)
# --------------------------------------------------------------------------- #
class BatchPlaceItem(BaseModel):
    """장소 하나 + (선택) 캡처 원본 사진 한 장."""

    model_config = ConfigDict(extra="ignore")

    place: PlaceCreate
    photo: PlacePhotoCreate | None = None


class BatchCreateRequest(BaseModel):
    items: list[BatchPlaceItem] = Field(min_length=1, max_length=capture.CAPTURE_MAX)
    # 같은 가게(정규화 키)가 이미 내 지도에 있으면 새로 만들지 않고 건너뛴다.
    skip_existing: bool = True


# --------------------------------------------------------------------------- #
# 공유 핀별 좋아요·한줄 코멘트 (핀맵 보완)
# --------------------------------------------------------------------------- #
class PinLikeRequest(BaseModel):
    """`liked`가 없으면 토글. 비로그인 열람자는 `viewer_key`(기기 임의 키)로 구분한다."""

    model_config = ConfigDict(extra="ignore")

    liked: bool | None = None
    viewer_key: str | None = Field(default=None, max_length=80)


class GuestLinkRequest(BaseModel):
    """게스트로 저장한 장소를 새 소셜 계정으로 이어 붙인다(`POST /api/auth/link`).

    - 게스트 신원은 `Authorization: Bearer <게스트 토큰>`(인증된 세션) 또는 `guest_token` 으로 받는다.
    - 새 계정 자격 증명은 1초 로그인과 같은 모양이다(provider + 방식별 토큰/코드).
    """

    model_config = ConfigDict(extra="ignore")

    provider: Literal["apple", "google", "kakao", "naver"]
    guest_token: str | None = Field(default=None, max_length=8192)
    identity_token: str | None = Field(default=None, max_length=8192)
    id_token: str | None = Field(default=None, max_length=8192)
    authorization_code: str | None = Field(default=None, max_length=8192)
    code: str | None = Field(default=None, max_length=4096)
    state: str | None = Field(default=None, max_length=512)
    redirect_uri: str | None = Field(default=None, max_length=2000)
    access_token: str | None = Field(default=None, max_length=8192)
    display_name: str | None = Field(default=None, max_length=60)
    email: str | None = Field(default=None, max_length=200)


class PinCommentReport(BaseModel):
    """공유 지도의 남의 코멘트 신고. 로그인 전에도 기기 키(viewer_key)로 한 번만 센다."""

    model_config = ConfigDict(extra="ignore")

    viewer_key: str | None = Field(default=None, max_length=80)
    reason: str | None = Field(default=None, max_length=40)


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


class FeedbackCreate(BaseModel):
    """앱 '의견 보내기' 한 줄 피드백(2026-12-17).

    - `category`: 버그 제보(`bug`) · 기능 제안(`idea`) · 기타(`etc`).
    - 로그인 전에도 보낼 수 있다. 이름·이메일은 받지 않고, 어느 빌드에서 보냈는지만 함께 남긴다.
    """

    model_config = ConfigDict(extra="ignore")

    category: Literal["bug", "idea", "etc"] = "etc"
    message: str = Field(min_length=1, max_length=1000)
    app_version: str | None = Field(default=None, max_length=20)
    build: str | None = Field(default=None, max_length=20)
    platform: str | None = Field(default=None, max_length=20)

    @field_validator("message", mode="before")
    @classmethod
    def _trim_message(cls, value: Any) -> Any:
        return value.strip() if isinstance(value, str) else value

    @field_validator("message")
    @classmethod
    def _message_not_blank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("남길 의견을 한 줄 적어 주세요.")
        return value.strip()

    @field_validator("app_version", "build", "platform", mode="before")
    @classmethod
    def _trim_optional(cls, value: Any) -> Any:
        if isinstance(value, str):
            text = value.strip()
            return text or None
        return value


def runnable_input(url: str | None, text: str | None) -> bool:
    """빈 요청은 라우트에서 400 empty_input으로 돌려준다."""
    return bool((url or "").strip() or (text or "").strip())


# --------------------------------------------------------------------------- #
# 파티(모임) 공동 지도 · 투표
# --------------------------------------------------------------------------- #
class PartyCreate(BaseModel):
    """파티 만들기. 테마 하나면 충분하고 이름·날짜·메모는 모두 선택이다.

    이름을 비우면 서버가 `데이트 파티`(테마) 또는 `12월 2일 파티`(기타·테마 없음)로 채운다.
    """

    model_config = ConfigDict(extra="ignore")

    title: str | None = Field(default=None, max_length=60)
    theme: PartyTheme | None = None
    memo: str | None = Field(default=None, max_length=200)
    meet_date: str | None = Field(default=None, max_length=40)
    end_date: str | None = Field(default=None, max_length=40)

    @field_validator("title")
    @classmethod
    def _strip_title(cls, value: str | None) -> str | None:
        text = (value or "").strip()
        return text or None

    @field_validator("meet_date", "end_date")
    @classmethod
    def _strip_date(cls, value: str | None) -> str | None:
        text = (value or "").strip()
        return text or None


class PartyUpdate(BaseModel):
    """파티 이름·날짜·메모·테마 고치기. 보낸 값만 바꾸고, `null`은 비우기다."""

    model_config = ConfigDict(extra="ignore")

    title: str | None = Field(default=None, max_length=60)
    theme: PartyTheme | None = None
    memo: str | None = Field(default=None, max_length=200)
    meet_date: str | None = Field(default=None, max_length=40)
    end_date: str | None = Field(default=None, max_length=40)

    @field_validator("title")
    @classmethod
    def _strip_title(cls, value: str | None) -> str | None:
        text = (value or "").strip()
        return text or None

    @field_validator("meet_date", "end_date")
    @classmethod
    def _strip_date(cls, value: str | None) -> str | None:
        text = (value or "").strip()
        return text or None


class PartyJoinRequest(BaseModel):
    """초대 코드로 합류. 이름을 비우면 계정 이름을 쓴다."""

    model_config = ConfigDict(extra="ignore")

    display_name: str | None = Field(default=None, max_length=40)
    viewer_key: str | None = Field(default=None, max_length=80)


class PartyPlaceCreate(BaseModel):
    """파티 후보 올리기.

    `place_id`(내 저장 장소)를 주면 그 장소를 복사해 올리고, 없으면 `name`부터 직접 적는다.
    """

    model_config = ConfigDict(extra="ignore")

    place_id: str | None = Field(default=None, max_length=40)
    name: str | None = Field(default=None, max_length=60)
    region: str | None = Field(default=None, max_length=40)
    address: str | None = Field(default=None, max_length=120)
    category: Category = "기타"
    lat: float | None = Field(default=None, ge=-90, le=90)
    lng: float | None = Field(default=None, ge=-180, le=180)
    note: str | None = Field(default=None, max_length=200)

    @field_validator("category", mode="before")
    @classmethod
    def _check_category(cls, value: str | None) -> str:
        return _normalize_category(value or "기타")

    @field_validator("name")
    @classmethod
    def _strip_name(cls, value: str | None) -> str | None:
        text = (value or "").strip()
        return text or None


class PartyVoteRequest(BaseModel):
    """`여기 가고 싶어 ❤️` 토글. `liked`가 없으면 토글한다.

    로그인 전(미리보기)에는 기기 키(`viewer_key`)로 구분한다.
    """

    model_config = ConfigDict(extra="ignore")

    liked: bool | None = None
    viewer_key: str | None = Field(default=None, max_length=80)


# --------------------------------------------------------------------------- #
# 추천코드(레퍼럴)
# --------------------------------------------------------------------------- #
class ReferralApplyRequest(BaseModel):
    """친구의 추천코드 적용(1회). `PN-AB3K`·`ab3k` 모두 받는다."""

    model_config = ConfigDict(extra="ignore")

    code: str = Field(min_length=1, max_length=20)

    @field_validator("code")
    @classmethod
    def _strip_code(cls, value: str) -> str:
        text = value.strip()
        if not text:
            raise ValueError("추천코드를 입력해 주세요.")
        return text


# --------------------------------------------------------------------------- #
# 1초 진입(가입 + 혜택·파티까지 한 번에)
# --------------------------------------------------------------------------- #
class QuickLoginRequest(BaseModel):
    """한 번의 인증으로 계정·토큰·초대 혜택·파티 참여까지 끝내는 요청.

    - 닉네임·약관 화면 없이 `provider` 하나와 그 방식의 자격 증명만 보낸다.
    - `invite_code`(추천코드)·`party_code`(파티 초대 코드)는 선택. 실패해도 로그인은 성공한다.
    """

    model_config = ConfigDict(extra="ignore")

    provider: Literal["guest", "apple", "google", "kakao", "naver"]
    identity_token: str | None = Field(default=None, max_length=8192)
    id_token: str | None = Field(default=None, max_length=8192)
    authorization_code: str | None = Field(default=None, max_length=8192)
    code: str | None = Field(default=None, max_length=4096)
    state: str | None = Field(default=None, max_length=512)
    redirect_uri: str | None = Field(default=None, max_length=2000)
    access_token: str | None = Field(default=None, max_length=8192)
    display_name: str | None = Field(default=None, max_length=60)
    email: str | None = Field(default=None, max_length=200)
    invite_code: str | None = Field(default=None, max_length=20)
    party_code: str | None = Field(default=None, max_length=20)


# 폴더 대표 색(지도 핀·폴더 목록에 같은 이름을 쓴다). 실제 색 값은 앱 테마가 정한다.
FOLDER_COLORS = ("peanut", "peach", "rose", "lavender", "sky", "mint", "olive", "slate")


class FolderUpdate(BaseModel):
    title: str | None = Field(default=None, max_length=40)
    emoji: str | None = Field(default=None, min_length=1, max_length=8)
    color: Literal["peanut", "peach", "rose", "lavender", "sky", "mint", "olive", "slate"] | None = None

    @field_validator("title", "emoji", mode="before")
    @classmethod
    def _trim(cls, value: Any) -> Any:
        return value.strip() if isinstance(value, str) else value


class FolderCreate(FolderUpdate):
    title: str = Field(max_length=40)
    place_ids: list[str] = Field(default_factory=list, max_length=500)


class FolderPlaces(BaseModel):
    place_ids: list[str] = Field(default_factory=list, max_length=500)
    place_id: str | None = None

