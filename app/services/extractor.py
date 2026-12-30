"""링크/본문 -> 장소 초안 추출기 (인스타·유튜브·네이버 블로그·카카오/네이버 지도·일반 웹).

"링크만으로 100% 추출"을 약속하지 않는다. 대신 (1) 출처를 먼저 판별하고
(2) 그 출처가 주는 공개 메타·구조화 데이터(JSON-LD)·본문에서 가게 정보를 모은 뒤
(3) 부족한 필드는 `needs_review`로 표시해 사용자가 한 번에 고칠 수 있게 한다.

- 인스타그램: 로그인 벽이 자주 내려오므로 og:description 또는 붙여넣은 캡션.
- 유튜브(쇼츠): 제목 + 설명(shortDescription)에서 구독·좋아요·타임스탬프 노이즈를 걷어낸다.
- 네이버 블로그: 제목·요약·본문과 해시태그.
- 카카오맵·네이버 지도: 링크의 장소 id(`kakao:{id}` / `naver:{id}`)로 장소 검색 API를 거쳐
  이름·주소·좌표를 `exact`로 확정하고 `canonical_place_key`를 채운다.
- 일반 웹: `application/ld+json`의 Restaurant·LocalBusiness·CafeOrCoffeeShop·Place를 우선한다.
"""

from __future__ import annotations

import difflib
import html
import json
import math
import re
import time
import unicodedata
from collections.abc import Callable, Iterator
from typing import Any
from urllib.parse import parse_qsl, unquote, unquote_plus, urlencode, urlsplit, urlunsplit

from . import ai_extractor, area_lexicon, geocode, overseas
from .ai_summary import build_ai_summary
from .geocode import normalize_region

TAG_VOCAB = [
    "혼밥", "데이트", "디저트", "가성비", "분위기", "조용한", "야경", "웨이팅",
    "사진맛집", "커피", "브런치", "술집", "노포", "루프탑", "야식", "건강식",
]

# 해시태그/본문 키워드 -> 표준 태그
TAG_KEYWORDS: dict[str, str] = {
    "혼밥": "혼밥", "혼자": "혼밥", "1인": "혼밥", "솔로": "혼밥", "혼술": "혼밥",
    "데이트": "데이트", "연인": "데이트", "커플": "데이트", "소개팅": "데이트",
    "디저트": "디저트", "케이크": "디저트", "빙수": "디저트", "도넛": "디저트",
    "마카롱": "디저트", "베이커리": "디저트", "빵집": "디저트", "아이스크림": "디저트",
    "가성비": "가성비", "가격": "가성비", "저렴": "가성비", "착한가격": "가성비",
    "분위기": "분위기", "무드": "분위기", "인테리어": "분위기", "감성": "분위기",
    "조용": "조용한", "한적": "조용한", "차분": "조용한",
    "야경": "야경", "뷰맛집": "야경", "루프탑뷰": "야경",
    "웨이팅": "웨이팅", "줄서": "웨이팅", "오픈런": "웨이팅",
    "사진": "사진맛집", "포토": "사진맛집", "인생샷": "사진맛집",
    "커피": "커피", "라떼": "커피", "에스프레소": "커피", "아메리카노": "커피",
    "브런치": "브런치", "토스트": "브런치",
    "술집": "술집", "이자카야": "술집", "와인": "술집", "칵테일": "술집", "호프": "술집",
    "노포": "노포", "노포맛집": "노포",
    "루프탑": "루프탑", "옥상": "루프탑",
    "야식": "야식", "심야": "야식", "늦게까지": "야식",
    "건강식": "건강식", "샐러드": "건강식", "비건": "건강식",
}

CATEGORY_RULES: list[tuple[str, list[str]]] = [
    # `포차`는 술집에만 둔다(맛집과 양쪽에서 세면 술집이 두 배로 세어지던 5차 점검 F6).
    ("술집", ["바", "술집", "와인", "칵테일", "이자카야", "호프", "맥주", "위스키", "하이볼", "포차", "주점"]),
    # 빵집·제과 어휘를 categories.py·ai_extractor와 같게 맞춘다(F6).
    (
        "카페",
        [
            "카페",
            "커피",
            "라떼",
            "에스프레소",
            "아메리카노",
            "브런치",
            "로스터리",
            "coffee",
            "디저트",
            "케이크",
            "빙수",
            "베이커리",
            "빵집",
            "빵",
            "제과",
            "제과점",
            "도넛",
            "마카롱",
            "아이스크림",
            "쿠키",
            "타르트",
            "젤라또",
        ],
    ),
    (
        "맛집",
        [
            "식당",
            "맛집",
            "파스타",
            "국밥",
            "고기",
            "스시",
            "초밥",
            "라멘",
            "우동",
            "냉면",
            "갈비",
            "삼겹",
            "찌개",
            "덮밥",
            "정식",
            "스키야키",
            "쌀국수",
            "분식",
        ],
    ),
    ("쇼핑", ["쇼핑", "편집샵", "편집숍", "소품샵", "플리마켓", "마켓", "백화점", "아울렛", "빈티지", "문구"]),
    ("숙소", ["숙소", "호텔", "게스트하우스", "펜션", "리조트", "에어비앤비", "모텔", "민박"]),
]

# 6가지 표준 카테고리(맛집·카페·술집·쇼핑·숙소·기타) 아래에 세부 업종만 덧붙인다.
# 예전 `category` 값(식당·디저트·바)은 더 이상 쓰지 않는다(디저트는 카페 아래 세부 업종).
CATEGORY_DETAIL_RULES: list[tuple[str, str, list[str]]] = [
    ("술집", "술집", ["술집", "이자카야", "포차", "호프", "주점", "칵테일바", "와인바", "하이볼", "사케", "오뎅"]),
    ("베이커리", "카페", ["베이커리", "빵집", "제과", "소금빵", "크루아상", "스콘", "베이글", "식빵", "케이크"]),
    ("브런치", "카페", ["브런치", "에그베네딕트", "팬케이크", "프렌치토스트", "샌드위치", "토스트"]),
    ("전시·팝업", "기타", ["전시", "팝업", "팝업스토어", "갤러리", "미술관", "아트", "굿즈"]),
    ("디저트", "카페", ["디저트", "도넛", "마카롱", "빙수", "젤라또", "타르트", "쿠키"]),
    ("쇼핑", "쇼핑", ["쇼핑", "편집샵", "편집숍", "소품샵", "플리마켓", "마켓", "빈티지"]),
    ("숙소", "숙소", ["숙소", "호텔", "게스트하우스", "펜션", "리조트", "에어비앤비", "모텔", "민박"]),
]
CATEGORY_DETAIL_ORDER = [detail for detail, _category, _words in CATEGORY_DETAIL_RULES]

# 해시태그 안의 업종 토큰 -> (표준 카테고리, 세부 업종). 긴 토큰을 먼저 본다.
HASHTAG_CATEGORY_TOKENS: dict[str, tuple[str, str | None]] = {
    "카페투어": ("카페", None), "카페스타그램": ("카페", None), "카페": ("카페", None),
    "커피": ("카페", None), "로스터리": ("카페", None),
    "맛집추천": ("맛집", None), "맛집": ("맛집", None), "식당": ("맛집", None),
    "디저트": ("카페", "디저트"), "베이커리": ("카페", "베이커리"), "빵집": ("카페", "베이커리"),
    "도넛": ("카페", "디저트"), "케이크": ("카페", "디저트"),
    "술집": ("술집", "술집"), "포차": ("술집", "술집"), "이자카야": ("술집", "술집"), "호프": ("술집", "술집"),
    "와인바": ("술집", "술집"), "칵테일": ("술집", "술집"),
    "브런치": ("카페", "브런치"),
    "쇼핑": ("쇼핑", None), "편집샵": ("쇼핑", "쇼핑"), "소품샵": ("쇼핑", "쇼핑"),
    "숙소": ("숙소", None), "호텔": ("숙소", "숙소"), "게스트하우스": ("숙소", "숙소"),
    "팝업스토어": ("기타", "전시·팝업"), "팝업": ("기타", "전시·팝업"), "전시": ("기타", "전시·팝업"),
}
# 해시태그에서 지역·업종을 빼고 남은 글자가 가게명일 수도, 아닐 수도 있다. 이 말은 버린다.
HASHTAG_NOISE_WORDS = (
    "투어", "추천", "리스트", "코스", "데이트", "후기", "리뷰", "정리", "모음", "브이로그", "vlog",
    "신상", "핫플", "인스타", "감성", "일상", "오늘", "주말", "여행", "스타그램", "존맛", "웨이팅",
    "가성비", "분위기", "야경", "사진", "데일리", "기록", "거리", "골목", "근처", "주변", "맛집", "카페",
    "셀카", "소통", "좋아요", "반려", "동네", "로컬", "맛스타", "먹스타", "샷", "스팟", "지도",
    "가보만한곳", "가볼만한", "가볼만한곳", "놀거리", "나들이", "아이와", "가족", "연인", "친구",
    "shorts", "숏츠", "쇼츠", "reels", "릴스", "tiktok", "틱톡", "youtube", "유튜브", "instagram", "인스타그램",
    "빵지순례", "빵투어", "디저트투어", "맛집투어", "먹방", "혼밥", "혼술", "내돈내산",
)

EMOJI_PATTERN = re.compile(
    "["
    "\U0001f300-\U0001faff"
    "\U00002600-\U000027bf"
    "\U0001f000-\U0001f2ff"
    "\U0001f1e6-\U0001f1ff"
    "\U00002b00-\U00002bff"
    "\U0000fe0f"
    "\U0000200d"
    "]+"
)
# 캡션에서 가게 소개 줄을 여는 표식. 📍·🏠·📌·🗺️·▪️·•·▶ 모두 같은 역할이라 한 표로 본다.
# 다만 세기가 다르다: `📍`·`🏠`는 장소를 가리키는 표지, `①`·`1️⃣`은 목록 항목 머리,
# `✔️`·`•`·`–`는 체크리스트·메뉴 불릿이다. `✔ 식사`·`– 식후 커피`·`✔ 밥도둑 순두부찌개`
# 같은 불릿 줄이 상호로 올라오던 자리(10,000건 검증)라서 핀 > 번호 항목 > 불릿 순으로 본다.
PIN_MARKER_SYMBOLS = "📍📌🏠🏡🗺📚🔖🚩⛳"
NUMBER_MARKER_PATTERN = re.compile(r"^\s*(?:[①-⑳❶-❿➀-➓]|[0-9]\ufe0f?\u20e3|[0-9]{1,2}[.)]\s)")
LIST_MARKER_SYMBOLS = "⭐🌟✨🔹🔸▫▪•◦※▶▸►→➡✔✅☑🔍🔎🏷🍽🍴■▣◼◾□"
PIN_MARKER_PATTERN = re.compile(rf"^\s*[{PIN_MARKER_SYMBOLS}]\s*")
LIST_MARKER_PATTERN = re.compile(rf"^\s*(?:[{LIST_MARKER_SYMBOLS}]|[-–—]\s*(?=[^\d\s])|>\s*)\s*")
MARKER_SYMBOLS = PIN_MARKER_SYMBOLS + LIST_MARKER_SYMBOLS
MARKER_PATTERN = re.compile(rf"^\s*(?:[{MARKER_SYMBOLS}]|[-–—]\s*(?=[^\d\s])|>\s*)\s*")
HASHTAG_PATTERN = re.compile(r"#(\w+)")
MENTION_PATTERN = re.compile(r"@[A-Za-z0-9._]+")
URL_PATTERN = re.compile(r"https?://\S+")

# 인스타 게시물 주소. 공유 링크는 아이디가 앞에 붙은 `/username/reel/CODE/` 형태가 흔하다
# (2026-12-24 실서버 테스트 P1). 예전 패턴은 `/p|reel|tv/CODE/`만 받아 아이디가 붙은
# 링크의 og:image(원본 사진)·구조화 캡션을 버렸다.
INSTAGRAM_POST_KINDS = ("p", "reel", "reels", "tv")
# 아이디 자리에 올 수 없는 인스타 예약 경로. `explore`·`stories` 같은 경로 뒤에
# 게시물 같은 조각이 붙어도 `/username/reel/CODE/`로 오인하지 않는다.
INSTAGRAM_RESERVED_PATHS = frozenset({
    "explore", "stories", "direct", "accounts", "api", "graphql", "web", "about", "help",
    "legal", "privacy", "terms", "challenge", "emails", "session", "oauth", "invites",
    "developer", "press", "blog", "ads", "business", "creators", "shop", "music",
    "nametag", "settings", "your_activity", *INSTAGRAM_POST_KINDS,
})
INSTAGRAM_URL_PATTERN = re.compile(
    r"https?://(?:(?:www|m)\.)?instagram\.com/(?:[A-Za-z0-9._]+/)?(?:p|reel|reels|tv)/([A-Za-z0-9_-]+)", re.I
)

# 공유·추적용 쿼리. 인스타 링크에서는 통째로 버리고, 다른 링크에서는 이 키만 지운다.
TRACKING_PARAMS = {
    "igsh", "igshid", "utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content",
    "hl", "img_index", "fbclid", "gclid", "si", "ref", "ref_src", "feature",
}

# 지하철역 추출. "지역/무역/번역/영역" 처럼 역으로 끝나는 일반 단어는 제외한다.
LINE_PATTERN = re.compile(
    r"([1-9]호선|경의중앙선|수인분당선|신분당선|경춘선|공항철도|서해선|신림선|우이신설선|김포골드라인)"
)
STATION_PATTERN = re.compile(r"([가-힣][가-힣0-9]{1,8}역)(?:\s*([1-9]\d?)\s*번\s*출구)?")
STATION_BLACKLIST = {
    "지역", "무역", "번역", "영역", "교육", "광역", "전역", "하역", "본역", "업역",
    "지하철역", "기차역", "버스역", "환승역", "정류장",
}

LABEL_AFTER = r"(?:주소|위치|지역|오시는\s*길|영업|영업시간|전화|연락처|문의|메뉴|가격|주차|예약|휴무|인스타|사이트|지도|홈페이지)"
NAME_LABEL_PATTERNS = [
    re.compile(
        rf"(?:상호명|상호|가게\s*이름|가게명|매장명|업체명|장소명|이름|매장)\s*[:：\-]\s*(.+?)"
        rf"(?=\s*(?:{LABEL_AFTER})\s*[:：]|\s*[/|·]\s*|$)",
        re.M,
    ),
    re.compile(r"(?:상호명|상호|가게\s*이름|가게명|매장명|업체명)\s+(.{2,25})$", re.M),
]
LABEL_REGION_PATTERN = re.compile(r"(?:위치|지역|동네|장소)\s*[:：]\s*([^\n|]{2,30})", re.M)
QUOTED_PATTERN = re.compile(r"['\"“”‘’]([^'\"“”‘’\n]{2,24})['\"“”‘’]")
# 시·도 약칭과 정식 명칭을 모두 받는다: 서울 · 서울시 · 서울특별시 · 경기 · 경기도 · 제주특별자치도.
_SIDO = (
    "(?:서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충북|충남|전북|전남|경북|경남|제주)"
    "(?:특별시|광역시|특별자치시|특별자치도|도|시)?"
)
# 시·도 아래 행정구역: `성남시`·`강서구`뿐 아니라 `구좌읍`·`표선면`처럼 읍·면이 낀 주소도
# 한 덩어리로 읽는다(7차 추출 보완 1).
_DISTRICT_PART = r"(?:\s+[가-힣]{1,10}(?:시|군|구|읍|면)){0,3}"
ADDRESS_PATTERNS = [
    # 도로명 + 층: "서울 성동구 성수이로 78 2층"
    re.compile(
        rf"((?:{_SIDO}){_DISTRICT_PART}\s+[가-힣0-9]{{2,15}}(?:로|길)\s*\d{{1,5}}(?:-\d{{1,5}})?\s*\d{{1,3}}층)"
    ),
    # 도로명 주소: "서울 성동구 성수이로 78", "경기 성남시 분당구 판교역로 235"
    re.compile(rf"((?:{_SIDO}){_DISTRICT_PART}\s+[가-힣0-9]{{2,15}}(?:로|길)\s*\d{{1,5}}(?:-\d{{1,5}})?)"),
    # 지번 주소: "서울 마포구 연남동 123-4", "인천 서구 가좌2동 30-48"
    re.compile(rf"((?:{_SIDO}){_DISTRICT_PART}\s+[가-힣]{{1,10}}\d{{0,2}}(?:동|읍|면|리)\s*(?:\d{{1,4}}가\s*)?\d{{1,5}}(?:-\d{{1,5}})?)(?![\d가])"),
]
PRICE_PATTERN = re.compile(
    r"([가-힣A-Za-z0-9][가-힣A-Za-z0-9 \t·&+()]{0,18}?)[ \t]*[:·\-]?[ \t]*"
    r"(?:₩|￦)?[ \t]*(\d{1,3}(?:,\d{3})+|\d{3,7})[ \t]*(?:원|won|KRW)?",
    re.I,
)

SENTENCE_END = ("요", "다", "까", "죠", "네요", "어요", "아요", "습니다")
# `되셔유`·`하세요`·`드립니다`처럼 말끝이 존댓말인 줄(상호가 아니라 인사·안내문).
HONORIFIC_END = re.compile(r"(?:세요|셔유|셨어요|십니다|합니다|했습니다|입니다|해요|어요|아요|네요|군요|지요|죠)$")
GENERIC_NAME_WORDS = ("맛집", "카페", "식당", "디저트", "핫플", "신상", "추천", "리뷰", "후기")

# 가게명 근거별 신뢰도. `ai`는 하이브리드 보완(ai_extractor)이 읽은 이름이다.
NAME_CONFIDENCE: dict[str, float] = {
    "json_ld": 0.92, "map_search": 0.95, "map_page": 0.85, "map_link": 0.6,
    "blog_title": 0.78, "video_title": 0.72, "ai": 0.88,
    "marker": 0.95, "label": 0.9, "bracket": 0.85, "quote": 0.8,
    # 메뉴명 오인 가드가 캡션의 다른 상호 후보로 바꾼 이름(확인 필요로 내린다).
    "menu_guard": 0.55,
    # 첫 줄 문장 끝에 붙은 `#상호`(작성자가 단 가게 태그).
    "headline_tag": 0.8,
    "region_first": 0.72, "first_line": 0.55, "hashtag": 0.45, "fallback": 0.2,
    # 작성자가 첫 줄에 적은 `@동네, 상호` 머리줄(협찬 글).
    "header": 0.75,
    # 캡션 주소로 지도 검색해 찾은 상호(상호가 없이 주소만 적힌 게시물).
    "address_search": 0.7,
    # 주소가 적힌 줄의 주소 뒤에 붙은 상호(`광주 서구 마륵동 619-4 오리온`).
    "address_tail": 0.68,
    # 본문에 상호가 없을 때 인스타 계정 표시명(og:title)에서 가져온 후보(7차 추출 보완 4).
    "account": 0.5,
}


def _clean_emoji(text: str) -> str:
    return EMOJI_PATTERN.sub("", text).strip()


def _squash(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip()


# --------------------------------------------------------------------------- #
# 0. 링크 정규화
# --------------------------------------------------------------------------- #
def _instagram_post_parts(path: str | None) -> tuple[str, str] | None:
    """인스타 게시물 경로에서 `(종류, 코드)`를 읽는다.

    `/reel/CODE/`, `/p/CODE/`, `/tv/CODE/`와 아이디가 앞에 붙은 공개 공유 링크
    `/username/reel/CODE/`를 받는다. 아이디는 한 조각만, 그 뒤에는 게시물 종류와 코드만
    와야 한다. 프로필(`/username/`), 탐색(`/explore/...`), 더 깊은 경로는 `None`이다.
    """
    segments = [segment for segment in (path or "").split("/") if segment]
    if len(segments) == 2:
        kind, code = segments
    elif len(segments) == 3:
        username, kind, code = segments
        if not re.fullmatch(r"[A-Za-z0-9._]+", username) or username.lower() in INSTAGRAM_RESERVED_PATHS:
            return None
    else:
        return None
    kind = kind.lower()
    if kind not in INSTAGRAM_POST_KINDS or not re.fullmatch(r"[A-Za-z0-9_-]+", code):
        return None
    return ("reel" if kind == "reels" else kind), code


def normalize_instagram_url(url: str | None) -> str:
    """인스타 링크를 `https://www.instagram.com/{p|reel|tv}/{code}/` 형태로 정리한다.

    `?igsh=...`, `utm_*` 같은 공유·추적 쿼리를 지우고, `m.instagram.com`·`/reels/` 표기를
    정규 표기로 바꾼다. 인스타가 아닌 링크는 추적 파라미터만 제거한다.
    """
    raw = (url or "").strip()
    if not raw:
        return ""
    if not re.match(r"^https?://", raw, re.I):
        raw = f"https://{raw.lstrip('/')}"
    try:
        parts = urlsplit(raw)
    except ValueError:
        return raw
    host = (parts.netloc or "").lower()
    if host.startswith("m."):
        host = host[2:]
    if host == "instagr.am":
        host = "instagram.com"

    if not host.endswith("instagram.com"):
        query = urlencode(
            [(key, value) for key, value in parse_qsl(parts.query, keep_blank_values=True) if key.lower() not in TRACKING_PARAMS]
        )
        return urlunsplit((parts.scheme or "https", parts.netloc, parts.path, query, ""))

    post = _instagram_post_parts(parts.path)
    if post:
        kind, code = post
        return f"https://www.instagram.com/{kind}/{code}/"

    clean_path = "/" + (parts.path or "").strip("/")
    if clean_path != "/" and not clean_path.endswith("/"):
        clean_path += "/"
    return f"https://www.instagram.com{clean_path}"


# --------------------------------------------------------------------------- #
# 0-B. 출처 플랫폼 (issue #7): 감지·정규화·장소 참조
# --------------------------------------------------------------------------- #
SOURCE_LABELS: dict[str, str] = {
    "instagram": "인스타그램",
    "youtube": "유튜브",
    "naver_blog": "네이버 블로그",
    "kakao_map": "카카오맵",
    "naver_map": "네이버 지도",
    "tiktok": "틱톡",
    "facebook": "페이스북",
    "threads": "스레드",
    "x": "X",
    "google_map": "구글 지도",
    "web": "웹",
    "none": "직접 입력",
}

# 호스트 표. 감지·정규화가 같은 표를 보므로 새 출처는 여기만 고치면 된다.
SOURCE_HOSTS: dict[str, tuple[str, ...]] = {
    "instagram": ("instagram.com", "instagr.am"),
    "youtube": ("youtube.com", "youtu.be", "youtube-nocookie.com"),
    "naver_blog": ("blog.naver.com", "blog.me"),
    "kakao_map": ("place.map.kakao.com", "map.kakao.com", "kakaomap.com", "kko.to"),
    "naver_map": ("map.naver.com", "place.naver.com", "naver.me", "map.naver.me"),
    "tiktok": ("tiktok.com",),
    "facebook": ("facebook.com", "fb.watch"),
    "threads": ("threads.net", "threads.com"),
    "x": ("x.com", "twitter.com"),
    "google_map": ("maps.app.goo.gl", "maps.google.com"),
}

# 응답(`source_platform`)에 쓰는 값. `none`은 링크 없이 캡션만 준 경우다.
SOURCE_PLATFORMS = tuple(SOURCE_LABELS)


def source_platform_list() -> list[dict[str, str]]:
    """`/api/meta`에 내려줄 출처 목록(키·사람이 읽는 이름)."""
    return [{"key": key, "label": label} for key, label in SOURCE_LABELS.items() if key != "none"]


def _with_scheme(url: str) -> str:
    raw = (url or "").strip()
    if not raw:
        return ""
    if not re.match(r"^[a-z][a-z0-9+.-]*://", raw, re.I):
        raw = f"https://{raw.lstrip('/')}"
    return raw


def _bare_host(host: str) -> str:
    value = (host or "").lower().split(":")[0]
    for prefix in ("www.", "m."):
        if value.startswith(prefix):
            value = value[len(prefix):]
    return value


def detect_source_platform(url: str | None) -> str:
    """링크의 출처 플랫폼을 고른다.

    instagram | youtube | naver_blog | kakao_map | naver_map | tiktok | web,
    링크가 아예 없으면 `none`.
    """
    raw = (url or "").strip()
    if not raw:
        return "none"
    if raw.lower().startswith("kakaomap://"):
        return "kakao_map"
    try:
        parts = urlsplit(_with_scheme(raw))
        host = _bare_host(parts.netloc)
    except ValueError:
        return "web"
    if not host:
        return "web"
    if host == "blog.me":
        return "naver_blog"
    if (host == "google.com" and re.match(r"^/maps(?:/|$)", parts.path)) or (
        host == "goo.gl" and parts.path.startswith("/maps/")
    ):
        return "google_map"
    for platform, hosts in SOURCE_HOSTS.items():
        if any(host == candidate or host.endswith("." + candidate) for candidate in hosts):
            return platform
    return "web"


def _clean_url(url: str) -> str:
    """추적 파라미터만 지운 링크. 출처별 정규화가 안 될 때의 폴백."""
    raw = _with_scheme(url)
    if not raw:
        return ""
    try:
        parts = urlsplit(raw)
    except ValueError:
        return raw
    query = urlencode(
        [(key, value) for key, value in parse_qsl(parts.query, keep_blank_values=True) if key.lower() not in TRACKING_PARAMS]
    )
    return urlunsplit((parts.scheme or "https", parts.netloc, parts.path, query, ""))


def youtube_video_id(url: str | None) -> str | None:
    """`watch?v=`, `/shorts/`, `/live/`, `youtu.be/` 어느 표기에서든 영상 id를 뽑는다."""
    raw = _with_scheme(url or "")
    if not raw:
        return None
    try:
        parts = urlsplit(raw)
    except ValueError:
        return None
    host = _bare_host(parts.netloc)
    path = parts.path or ""
    if host.endswith("youtu.be"):
        match = re.match(r"^/([A-Za-z0-9_-]{6,})", path)
        return match.group(1) if match else None
    if host.endswith("youtube.com") or host.endswith("youtube-nocookie.com"):
        match = re.match(r"^/(?:shorts|embed|live|v)/([A-Za-z0-9_-]{6,})", path)
        if match:
            return match.group(1)
        for key, value in parse_qsl(parts.query):
            if key == "v" and re.match(r"^[A-Za-z0-9_-]{6,}$", value):
                return value
    return None


def normalize_youtube_url(url: str) -> str:
    """쇼츠·단축 링크를 `https://www.youtube.com/watch?v={id}`로 맞춘다."""
    video_id = youtube_video_id(url)
    if video_id:
        return f"https://www.youtube.com/watch?v={video_id}"
    return _clean_url(url)


def naver_blog_ref(url: str | None) -> tuple[str | None, str | None]:
    """네이버 블로그 링크에서 (블로그 id, 글 번호)를 뽑는다.

    `blog.naver.com/{id}/{logNo}`, `m.blog.naver.com/{id}/{logNo}`,
    `blog.naver.com/PostView.naver?blogId={id}&logNo={logNo}` 를 모두 받는다.
    """
    raw = _with_scheme(url or "")
    if not raw:
        return None, None
    try:
        parts = urlsplit(raw)
    except ValueError:
        return None, None
    query = dict(parse_qsl(parts.query))
    blog_id = (query.get("blogId") or "").strip() or None
    log_no = (query.get("logNo") or "").strip() or None
    path = (parts.path or "").strip("/")
    match = re.match(r"^([A-Za-z0-9_.-]+)/(\d{3,})$", path)
    if match:
        return match.group(1), match.group(2)
    return blog_id, log_no


def normalize_naver_blog_url(url: str) -> str:
    """모바일·PostView 표기를 `https://blog.naver.com/{id}/{logNo}`로 모은다."""
    blog_id, log_no = naver_blog_ref(url)
    if blog_id and log_no:
        return f"https://blog.naver.com/{blog_id}/{log_no}"
    return re.sub(r"://m\.blog\.naver\.com", "://blog.naver.com", _clean_url(url))


KAKAO_PLACE_PATTERNS = (
    re.compile(r"place\.map\.kakao\.com/(\d+)"),
    re.compile(r"map\.kakao\.com/(?:p/)?(\d+)"),
    re.compile(r"[?&]placeId=(\d+)", re.I),
)
NAVER_PLACE_PATTERNS = (
    re.compile(r"map\.naver\.com/(?:p/)?(?:entry/)?place/(\d+)"),
    re.compile(r"(?:m\.)?place\.naver\.com/(?:[a-z]+/)?(\d+)"),
    re.compile(r"map\.naver\.com/.*?/place/(\d+)"),
    re.compile(r"[?&](?:pid|placeId)=(\d+)", re.I),
)
PLACE_ID_PATTERNS = KAKAO_PLACE_PATTERNS + NAVER_PLACE_PATTERNS


def _place_id_from(url: str, patterns: tuple[re.Pattern[str], ...] = PLACE_ID_PATTERNS) -> str | None:
    for pattern in patterns:
        found = pattern.search(url or "")
        if found:
            return found.group(1)
    return None


def _kakao_shared_target(url: str) -> tuple[str | None, float | None, float | None]:
    """`map.kakao.com/link/map/{장소명},{lat},{lng}` 공유 링크 → (이름, 위도, 경도)."""
    match = re.search(r"map\.kakao\.com/link/(?:map|to|from)/([^?#]+)", url or "")
    if not match:
        return None, None, None
    parts = unquote(match.group(1)).strip().rsplit(",", 2)
    if len(parts) != 3:
        return None, None, None
    name, lat_raw, lng_raw = parts
    try:
        lat, lng = float(lat_raw), float(lng_raw)
    except ValueError:
        return None, None, None
    if not (-90 <= lat <= 90 and -180 <= lng <= 180):
        return None, None, None
    return name.strip() or None, lat, lng


def _naver_shared_coords(url: str) -> tuple[float | None, float | None]:
    """네이버 지도 공유 링크의 `?lat=&lng=`(또는 `?y=&x=`) 좌표."""
    try:
        query = dict(parse_qsl(urlsplit(url or "").query))
    except ValueError:
        return None, None
    for lat_key, lng_key in (("lat", "lng"), ("y", "x")):
        try:
            lat, lng = float(query[lat_key]), float(query[lng_key])
        except (KeyError, TypeError, ValueError):
            continue
        if -90 <= lat <= 90 and -180 <= lng <= 180:
            return lat, lng
    return None, None


def place_reference(url: str | None) -> dict[str, Any]:
    """지도 공유 링크에서 장소 id·좌표·이름 힌트를 읽는다.

    `place.map.kakao.com/123` → `kakao:123`, `map.naver.com/p/entry/place/456` → `naver:456`.
    """
    raw = _with_scheme(url or "")
    reference: dict[str, Any] = {
        "provider": None,
        "place_id": None,
        "canonical_place_key": None,
        "lat": None,
        "lng": None,
        "name_hint": None,
    }
    if not raw:
        return reference
    platform = detect_source_platform(raw)
    if platform == "kakao_map":
        reference["provider"] = "kakao"
        reference["place_id"] = _place_id_from(raw, KAKAO_PLACE_PATTERNS)
        name, lat, lng = _kakao_shared_target(raw)
        reference["name_hint"], reference["lat"], reference["lng"] = name, lat, lng
    elif platform == "naver_map":
        reference["provider"] = "naver"
        reference["place_id"] = _place_id_from(raw, NAVER_PLACE_PATTERNS)
        lat, lng = _naver_shared_coords(raw)
        reference["lat"], reference["lng"] = lat, lng
    if reference["provider"] and reference["place_id"]:
        reference["canonical_place_key"] = f"{reference['provider']}:{reference['place_id']}"
    return reference


def _merge_reference(base: dict[str, Any], extra: dict[str, Any] | None) -> dict[str, Any]:
    """링크 정규화·단축 링크 확장 전후의 참조를 합친다(좌표는 원본 링크에만 있을 수 있다)."""
    merged = dict(base)
    for key, value in (extra or {}).items():
        if merged.get(key) in (None, "") and value not in (None, ""):
            merged[key] = value
    return merged


def normalize_map_url(url: str) -> str:
    """카카오·네이버 지도 링크를 장소 id가 드러나는 표기로 모은다."""
    reference = place_reference(url)
    if reference["canonical_place_key"]:
        if reference["provider"] == "kakao":
            return f"https://place.map.kakao.com/{reference['place_id']}"
        return f"https://map.naver.com/p/entry/place/{reference['place_id']}"
    return _clean_url(url)


def normalize_source_url(url: str | None) -> str:
    """출처별 링크 정규화. 인스타는 기존 규칙(`normalize_instagram_url`)을 그대로 쓴다."""
    raw = (url or "").strip()
    if not raw:
        return ""
    platform = detect_source_platform(raw)
    if platform == "instagram":
        return normalize_instagram_url(raw)
    if platform == "youtube":
        return normalize_youtube_url(raw)
    if platform == "naver_blog":
        return normalize_naver_blog_url(raw)
    if platform == "tiktok":
        post = _tiktok_post_path(raw)
        if post:
            return f"https://www.tiktok.com{post}"
    if platform in ("kakao_map", "naver_map"):
        return normalize_map_url(raw)
    return _clean_url(raw)


def _tiktok_post_path(url: str) -> str | None:
    if detect_source_platform(url) != "tiktok":
        return None
    path = urlsplit(_with_scheme(url)).path.rstrip("/")
    return path if re.fullmatch(r"/@[A-Za-z0-9_.]+/(?:video|photo)/\d+", path) else None


# --------------------------------------------------------------------------- #
# 0-C. JSON-LD / 본문 텍스트 (일반 웹·블로그)
# --------------------------------------------------------------------------- #
JSON_LD_CATEGORIES: dict[str, str] = {
    "restaurant": "맛집",
    "foodestablishment": "맛집",
    "cafeorcoffeeshop": "카페",
    "cafe": "카페",
    "coffeeshop": "카페",
    "bakery": "카페",
    "dessert": "카페",
    "barorpub": "술집",
    "bar": "술집",
    "winery": "술집",
    "lodging": "숙소",
    "hotel": "숙소",
    "hostel": "숙소",
    "resort": "숙소",
    "store": "쇼핑",
    "shoppingcenter": "쇼핑",
    "clothingstore": "쇼핑",
    "localbusiness": "기타",
    "place": "기타",
}

BLOCK_TAG_PATTERN = re.compile(r"</?(?:p|div|br|li|h[1-6]|tr|td|section|article|header|footer)[^>]*>", re.I)


def _iter_json_ld_objects(data: Any) -> list[dict[str, Any]]:
    objects: list[dict[str, Any]] = []
    if isinstance(data, list):
        for item in data:
            objects.extend(_iter_json_ld_objects(item))
    elif isinstance(data, dict):
        if "@graph" in data:
            objects.extend(_iter_json_ld_objects(data["@graph"]))
        objects.append(data)
    return objects


def _ld_text(value: Any) -> str | None:
    if value is None:
        return None
    if isinstance(value, list):
        return _ld_text(value[0]) if value else None
    if isinstance(value, dict):
        return _ld_text(value.get("name"))
    text = _squash(html.unescape(str(value)))
    return text or None


def _ld_address(value: Any) -> tuple[str | None, str | None]:
    """JSON-LD `address` → (한 줄 주소, 지역 힌트)."""
    if isinstance(value, str):
        text = _ld_text(value)
        region = None
        if text:
            found = geocode.find_districts(text)
            region = found[0][0] if found else None
        return text, region
    if not isinstance(value, dict):
        return None, None
    region_part = _ld_text(value.get("addressRegion"))
    locality = _ld_text(value.get("addressLocality"))
    street = _ld_text(value.get("streetAddress"))
    known = [part for part in (region_part, locality) if part]
    # "성수이로 78" + (서울, 성동구) → "서울 성동구 성수이로 78". 이미 시도가 붙어 있으면 그대로 쓴다.
    if street and known and not street.startswith(known[0]):
        address = " ".join([*known, street])
    else:
        address = street or " ".join(known) or None
    region = None
    for text in (address, locality, region_part):
        if not text:
            continue
        found = geocode.find_districts(text)
        if found:
            region = found[0][0]
            break
    return address, region


def _ld_menus(value: Any) -> list[dict[str, Any]]:
    menus: list[dict[str, Any]] = []
    items = value if isinstance(value, list) else [value]
    for item in items[:10]:
        if isinstance(item, str):
            name, price = _squash(item), None
        elif isinstance(item, dict):
            name = _ld_text(item.get("name")) or ""
            price = None
            offers = item.get("offers")
            if isinstance(offers, dict):
                try:
                    price = int(float(str(offers.get("price")).replace(",", "")))
                except (TypeError, ValueError):
                    price = None
        else:
            continue
        if name and 2 <= len(name) <= 40:
            menus.append({"name": name, "price": price})
    return menus[:5]


def _from_json_ld_object(obj: dict[str, Any], type_names: list[str]) -> dict[str, Any] | None:
    name = _ld_text(obj.get("name"))
    if not name or len(name) < 2:
        return None
    address, region = _ld_address(obj.get("address"))
    geo = obj.get("geo") if isinstance(obj.get("geo"), dict) else {}
    try:
        lat = float(geo.get("latitude"))
        lng = float(geo.get("longitude"))
    except (TypeError, ValueError):
        lat = lng = None
    if lat is not None and not (-90 <= lat <= 90 and -180 <= lng <= 180):
        lat = lng = None
    category = "기타"
    for type_name in type_names:
        if type_name in JSON_LD_CATEGORIES:
            category = JSON_LD_CATEGORIES[type_name]
            if category != "기타":
                break
    return {
        "name": name,
        "address": address,
        "region": region,
        "lat": lat,
        "lng": lng,
        "category": category,
        "summary": _ld_text(obj.get("description")),
        "price_range": _ld_text(obj.get("priceRange")),
        "phone": _ld_text(obj.get("telephone")),
        "menus": _ld_menus(obj.get("hasMenu") or obj.get("menu")),
        "types": type_names,
    }


def _public_json_ld(page: str) -> Iterator[dict[str, Any]]:
    if not page:
        return
    for match in re.finditer(
        r'<script[^>]+type\s*=\s*["\']application/ld\+json["\'][^>]*>(.*?)</script>', page, re.I | re.S
    ):
        raw = html.unescape(match.group(1)).replace("<!--", "").replace("-->", "").strip()
        if not raw:
            continue
        try:
            yield from _iter_json_ld_objects(json.loads(raw))
        except json.JSONDecodeError:
            continue


def parse_json_ld(page: str) -> dict[str, Any] | None:
    """`application/ld+json`에서 Restaurant·LocalBusiness·Place 정보를 읽는다."""
    for obj in _public_json_ld(page):
        types = obj.get("@type")
        type_list = types if isinstance(types, list) else [types]
        names = [str(item).strip().lower() for item in type_list if item]
        if not any(name in JSON_LD_CATEGORIES for name in names):
            continue
        found = _from_json_ld_object(obj, names)
        if found:
            return found
    return None


def html_to_text(page: str, limit: int = 4000) -> str:
    """HTML에서 화면 글자만 뽑는다(스크립트·스타일·태그 제거, 중복 줄 정리)."""
    if not page:
        return ""
    text = re.sub(r"<script.*?</script>", " ", page, flags=re.I | re.S)
    text = re.sub(r"<style.*?</style>", " ", text, flags=re.I | re.S)
    text = re.sub(r"<!--.*?-->", " ", text, flags=re.S)
    text = BLOCK_TAG_PATTERN.sub("\n", text)
    text = re.sub(r"<[^>]+>", " ", text)
    text = html.unescape(text)
    kept: list[str] = []
    seen: set[str] = set()
    for line in text.splitlines():
        line = _squash(line)
        if len(line) < 2 or line in seen:
            continue
        seen.add(line)
        kept.append(line)
    return "\n".join(kept)[:limit]


def _html_main_text(page: str, markers: tuple[str, ...] = ()) -> str:
    """본문 영역 표시(id/class)가 있으면 그 뒤만 글자로 뽑는다."""
    if not page:
        return ""
    for marker in markers:
        index = page.find(marker)
        if index >= 0:
            return html_to_text(page[index:], limit=3000)
    return html_to_text(page, limit=2000)


# --------------------------------------------------------------------------- #
# 1. 공개 메타데이터 수집
# --------------------------------------------------------------------------- #
MetaFetcher = Callable[[str], dict[str, Any]]


def _parse_meta_tags(page: str) -> dict[str, str]:
    meta: dict[str, str] = {}
    for match in re.finditer(r"<meta\s+([^>]+?)/?>", page, re.I | re.S):
        attrs = match.group(1)
        key = re.search(r'(?:property|name)\s*=\s*["\']([^"\']+)["\']', attrs, re.I)
        value = re.search(r'content\s*=\s*["\']([^"\']*)["\']', attrs, re.I | re.S)
        if not key or not value:
            continue
        name = key.group(1).strip().lower()
        if name in ("og:title", "og:description", "og:image", "twitter:description", "twitter:title", "description"):
            meta.setdefault(name, html.unescape(value.group(1)).strip())
    title = re.search(r"<title[^>]*>(.*?)</title>", page, re.I | re.S)
    if title:
        meta.setdefault("title", html.unescape(_squash(title.group(1))))
    return meta


_POST_IMAGE_DOMAINS = {
    "instagram": ("cdninstagram.com", "fbcdn.net"),
    "facebook": ("fbcdn.net",),
    "threads": ("cdninstagram.com", "fbcdn.net"),
    "youtube": ("ytimg.com",),
    "tiktok": ("tiktokcdn.com", "tiktokcdn-us.com", "ibytedtos.com"),
    "naver_blog": ("pstatic.net",),
    "x": ("twimg.com",),
}


def public_post_photo(value: str | None, platform: str) -> str | None:
    """해당 플랫폼의 이미지 CDN 주소만 사용한다. 앱에서도 HTTPS로만 연다."""
    if not value or len(value) > 4096 or any(char.isspace() for char in value):
        return None
    try:
        parts = urlsplit(value)
        host = (parts.hostname or "").lower()
        if parts.scheme != "https" or parts.username or parts.password or parts.port not in (None, 443):
            return None
    except ValueError:
        return None
    if not parts.path or re.search(r"(?:avatar|profile_image|default_avatar|logo)", parts.path, re.I):
        return None
    return (
        value
        if any(host == root or host.endswith(f".{root}") for root in _POST_IMAGE_DOMAINS.get(platform, ()))
        else None
    )


def is_public_post_reference(url: str | None, platform: str) -> bool:
    if not url or platform not in _POST_IMAGE_DOMAINS:
        return False
    try:
        parts = urlsplit(url)
        if parts.scheme != "https" or parts.username or parts.password or parts.port not in (None, 443):
            return False
    except ValueError:
        return False
    if detect_source_platform(url) != platform:
        return False
    if platform == "youtube":
        return bool(youtube_video_id(url))
    if platform == "tiktok":
        return bool(_tiktok_post_path(url))
    if platform == "instagram":
        return _instagram_post_parts(parts.path) is not None
    patterns = {
        "threads": r"/post/[\w-]+",
        "x": r"/status/\d+",
        "facebook": r"/(?:posts|reel|videos)/[^/]+|/(?:permalink\.php|watch|photo)(?:/|$)",
        "naver_blog": r"/[^/]+/\d+/?$|/PostView\.naver$",
    }
    return bool(re.search(patterns[platform], parts.path))


def refresh_public_post_photo(url: str, platform: str) -> str | None:
    if not is_public_post_reference(url, platform) or geocode.provider_setting() == "offline":
        return None
    result = fetch_page_meta(url, follow_redirects=False)
    if result.get("ok") or result.get("reason") == "thin_meta":
        photo = public_post_photo((result.get("meta") or {}).get("og:image"), platform)
        if photo:
            return photo
    if platform == "youtube" and (video_id := youtube_video_id(url)):
        oembed = fetch_youtube_oembed(f"https://www.youtube.com/watch?v={video_id}")
        return public_post_photo(oembed.get("thumbnail_url"), platform) if oembed.get("ok") else None
    if platform == "instagram":
        # 로그인 벽이 돌아와도 oEmbed 는 열린다(2026-12-13).
        oembed = fetch_instagram_oembed(url)
        return public_post_photo(oembed.get("thumbnail_url"), platform) if oembed.get("ok") else None
    return None


def fetch_page_meta(url: str, *, follow_redirects: bool = True) -> dict[str, Any]:
    """공개 페이지 메타를 가져온다. 실패해도 예외를 던지지 않는다.

    사용자가 준 주소는 그대로 열지 않는다: http/https 만, DNS 를 풀어 공인 IP 만,
    리다이렉트도 매 홉 검사한다(`url_safety.fetch_public`, 2차 보안 점검 C1).
    """
    from . import url_safety

    try:
        if not follow_redirects:
            url_safety.validate_public_url(url)
        resp = url_safety.fetch_public(
            url,
            headers={
                "User-Agent": (
                    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) "
                    "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1"
                ),
                "Accept-Language": "ko-KR,ko;q=0.9",
            },
            timeout=6.0,
            max_redirects=3 if follow_redirects else 0,
        )
    except url_safety.UnsafeURL as exc:
        return {"ok": False, "reason": "unsafe_url", "detail": exc.reason, "meta": {}, "html": ""}
    except Exception as exc:  # noqa: BLE001 - 네트워크 실패는 정상 흐름의 일부
        return {"ok": False, "reason": "network", "detail": str(exc)[:120], "meta": {}, "html": ""}

    page = resp.text or ""
    final_url = str(resp.url) if resp.url else url
    meta = _parse_meta_tags(page)
    description = meta.get("og:description") or meta.get("description") or meta.get("twitter:description") or ""
    title = meta.get("og:title") or meta.get("title") or ""

    login_wall = (
        "loginform" in page.lower()
        or "log in to instagram" in page.lower()
        or "로그인하여 친구" in page
        or "다시 방문해주셔서 감사합니다" in page
        or "로그인" in title and "인스타그램" in title and not description
        or "instagram" in title.lower() and "• instagram" in title.lower() and not description
        or _looks_like_login_wall(description)
    )
    thin = len(description) < 20
    if resp.status_code >= 400:
        return {
            "ok": False,
            "reason": "http",
            "status": resp.status_code,
            "meta": meta,
            "html": page,
            "final_url": final_url,
        }
    if thin or login_wall:
        return {
            "ok": False,
            "reason": "login_wall" if login_wall else "thin_meta",
            "status": resp.status_code,
            "meta": meta,
            "html": page,
            "final_url": final_url,
        }
    return {"ok": True, "status": resp.status_code, "meta": meta, "html": page, "final_url": final_url}


YOUTUBE_OEMBED_URL = "https://www.youtube.com/oembed"
# 인스타 공개 oEmbed. 로그인 없이 열리고, 게시물 캡션(`title`)·작성자·썸네일을 준다.
# 2026-12-13: 인스타그램이 서버(데이터센터 IP)에 **로그인 벽**을 돌려주기 시작해
# og:title/og:description 이 비었다. 그래서 공유한 릴스를 읽어도 장소를 못 찾았다
# (서우 님: "인스타공유도 못받아먹어").
INSTAGRAM_OEMBED_URL = "https://www.instagram.com/api/v1/oembed/"
OEmbedFetcher = Callable[[str], dict[str, Any]]


def _looks_like_login_wall(text: str | None) -> bool:
    """인스타·페북의 로그인 벽 안내문인가(그 문장을 캡션으로 쓰면 안 된다)."""
    value = (text or "").strip().lower()
    if not value:
        return False
    markers = (
        "로그인하여 친구", "다시 방문해주셔서 감사합니다", "로그인하고 둘러보기",
        "log in to instagram", "login to instagram", "see photos and videos from",
        "instagram에 로그인", "인스타그램에 로그인",
    )
    return any(marker in value for marker in markers)


def fetch_instagram_oembed(post_url: str) -> dict[str, Any]:
    """인스타 공개 oEmbed 로 캡션을 받는다(로그인벽 대신).

    유튜브 oEmbed 와 같은 규칙(무료·키 불필요, 4xx 는 재시도하지 않음)을 따른다.
    `title` 에는 게시물 캡션이 **줄바꿈 그대로** 들어 있다 — 인스타 주소의
    `📍 상호명 / 📌 위치` 줄을 그대로 읽을 수 있다.
    """
    query = urlencode({"url": post_url})
    try:
        from ..http_retry import get_with_retry

        resp = get_with_retry(
            f"{INSTAGRAM_OEMBED_URL}?{query}",
            headers={
                "Accept": "application/json",
                "Accept-Language": "ko-KR,ko;q=0.9",
                "User-Agent": (
                    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) "
                    "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1"
                ),
            },
            timeout=6.0,
            follow_redirects=True,
        )
    except Exception as exc:  # noqa: BLE001 - 네트워크 실패는 정상 흐름의 일부
        return {"ok": False, "reason": "network", "detail": str(exc)[:120]}
    if resp.status_code >= 400:
        return {"ok": False, "reason": "http", "status": resp.status_code}
    try:
        data = resp.json()
    except ValueError:
        return {"ok": False, "reason": "bad_json"}
    if not isinstance(data, dict):
        return {"ok": False, "reason": "bad_json"}
    caption = html.unescape(str(data.get("title") or "")).strip()
    if not caption or _looks_like_login_wall(caption):
        return {"ok": False, "reason": "empty"}
    return {
        "ok": True,
        "title": caption,
        "author_name": _squash(html.unescape(str(data.get("author_name") or ""))) or None,
        "thumbnail_url": data.get("thumbnail_url"),
    }


INSTAGRAM_BLOCKED_WARNING = (
    "인스타그램이 로그인 벽으로 답해 캡션을 읽지 못했어요. 캡션을 붙여넣으면 정확도가 크게 올라가요."
)


def _instagram_caption_from_fetch(
    fetch_result: dict[str, Any] | None,
    source_url: str | None,
    *,
    oembed_allowed: bool,
    oembed_fetcher: OEmbedFetcher,
) -> tuple[str, str, dict[str, Any] | None]:
    """인스타 게시물 응답에서 캡션을 고른다: 구조화 본문 → og 설명 → 공개 oEmbed.

    `extract_place`와 `fetch_instagram_caption`이 함께 쓰는 한 갈래 길이다.
    """
    result = fetch_result or {}
    ok = bool(result.get("ok"))
    meta = result.get("meta") or {}
    page = result.get("html") or ""
    description = meta.get("og:description") or meta.get("twitter:description") or meta.get("description") or ""
    full_caption = (
        _instagram_public_caption(page, source_url or "")
        if ok or result.get("reason") == "thin_meta" else ""
    )
    if full_caption:
        return full_caption, "instagram_structured", None
    if ok and description and not _looks_like_login_wall(description):
        return _caption_from_description(description), "instagram_og", None
    # 로그인 벽·빈 메타: 공개 oEmbed 로 캡션을 보충한다(2026-12-13).
    # 인스타가 데이터센터 IP 에 로그인 벽을 돌려줘도 oEmbed 는 열린다.
    oembed: dict[str, Any] | None = None
    caption = ""
    if oembed_allowed:
        oembed = oembed_fetcher(source_url or "") or {}
        if oembed.get("ok"):
            caption = str(oembed.get("title") or "").strip()
    if caption:
        return caption, "instagram_oembed", oembed
    return "", "instagram_blocked", oembed


def fetch_instagram_caption(
    url: str | None,
    *,
    fetcher: MetaFetcher | None = None,
    instagram_oembed_fetcher: OEmbedFetcher | None = None,
    allow_network: bool | None = None,
) -> dict[str, Any]:
    """인스타 게시물 링크에서 공개 캡션만 읽는다(단일 `extract_place`와 같은 경로).

    2026-12-24: `extract-many`가 URL만 받으면 캡션이 없어 0곳을 돌려주었다. 같은 안전 경로
    (`fetch_page_meta` → `url_safety.fetch_public`, 공개 oEmbed)로 캡션을 보충한다.
    주소는 먼저 정규화하고, 테스트·CI(`GEOCODE_PROVIDER=offline`)에서는 직접 주입한 함수가
    없으면 요청하지 않는다.
    """
    raw_url = (url or "").strip() or None
    source_url = normalize_source_url(raw_url) if raw_url else None
    platform = detect_source_platform(source_url or raw_url)
    network_allowed = allow_network is not False and geocode.provider_setting() != "offline"
    if not source_url or platform != "instagram" or not (fetcher is not None or network_allowed):
        return {
            "ok": False,
            "text": "",
            "fetched_source": "none",
            "source_url": source_url or raw_url,
            "warnings": [],
        }
    fetch_result = (fetcher or fetch_page_meta)(source_url) or {}
    caption, fetched_source, _oembed = _instagram_caption_from_fetch(
        fetch_result,
        source_url,
        oembed_allowed=instagram_oembed_fetcher is not None or network_allowed,
        oembed_fetcher=instagram_oembed_fetcher or fetch_instagram_oembed,
    )
    return {
        "ok": bool(caption),
        "text": caption,
        "fetched_source": fetched_source,
        "source_url": source_url,
        "warnings": [] if caption else [INSTAGRAM_BLOCKED_WARNING],
    }


def fetch_youtube_oembed(video_url: str) -> dict[str, Any]:
    """유튜브 공식 oEmbed(무료·키 불필요)로 제목·채널명을 받는다.

    HTML 메타가 로그인벽·빈값으로 막힐 때의 보조 경로다. 4xx는 재시도하지 않고
    (`get_with_retry` 규칙) 바로 실패로 돌려, 새 경고 문구가 기존 흐름을 막지 않는다.
    """
    query = urlencode({"url": video_url, "format": "json"})
    try:
        from ..http_retry import get_with_retry

        resp = get_with_retry(
            f"{YOUTUBE_OEMBED_URL}?{query}",
            headers={"Accept": "application/json", "Accept-Language": "ko-KR,ko;q=0.9"},
            timeout=5.0,
            follow_redirects=True,
        )
    except Exception as exc:  # noqa: BLE001 - 네트워크 실패는 정상 흐름의 일부
        return {"ok": False, "reason": "network", "detail": str(exc)[:120]}
    if resp.status_code >= 400:
        return {"ok": False, "reason": "http", "status": resp.status_code}
    try:
        data = resp.json()
    except ValueError:
        return {"ok": False, "reason": "bad_json"}
    if not isinstance(data, dict):
        return {"ok": False, "reason": "bad_json"}
    title = _squash(html.unescape(str(data.get("title") or "")))
    author = _squash(html.unescape(str(data.get("author_name") or "")))
    if not title:
        return {"ok": False, "reason": "empty"}
    return {
        "ok": True,
        "title": title,
        "author_name": author or None,
        "thumbnail_url": data.get("thumbnail_url"),
    }


# `82 likes, 10 comments - …` / `1,234 likes, 56 comments - …` (인스타 og:description 2026-12 형식)
_LIKES_PREFIX = re.compile(r"^\s*[\d.,]+\s*[KkMm]?\s+likes?\b", re.I)


def _caption_from_description(description: str) -> str:
    """인스타 `og:description` 에서 `on Instagram: "캡션"` 껍데기를 벗긴다.

    - `1,234 likes, 56 comments - 어니언 (@onion) on Instagram: "…"`
    - `… on Instagram` 까지만 있고 따옴표가 없는 경우
    - og 설명은 한 줄로 눌려 오면서 줄바꿈이 `\\n` 리터럴로 남는다 → 진짜 줄바꿈으로 되돌린다.
    """
    text = html.unescape(description or "").strip()
    if not text:
        return ""
    marker = re.search(r"on\s+Instagram\b[^\n]{0,80}?[:：]\s*", text, re.I)
    if marker:
        text = text[marker.end():]
    elif _LIKES_PREFIX.match(text):
        # 2026-12 인스타 형식: `82 likes, 10 comments - 아이디 - July 16, 2022: "캡션"`.
        # 메타 접두사가 첫 줄에 남으면 첫 줄의 `📍상호`를 못 읽는다.
        cut = re.search(r'[:：]\s*["“”`]', text)
        if cut:
            text = text[cut.end():]
    else:
        loose = re.search(r"on\s+Instagram\b\s*[-–—|]?\s*", text, re.I)
        if loose:
            text = text[loose.end():]
    text = text.strip()
    # 앞뒤에 겹쳐 온 따옴표(\"\"…)를 두 번까지 벗긴다.
    for mark in ('"', "“", "”", "`"):
        text = text.strip().strip(mark).strip()
    # 눌린 개행·탭·이스케이프 복원. 실제 개행은 그대로 둔다.
    text = text.replace('\\"', '"').replace("\\\\", "\\")
    text = text.replace("\\r\\n", "\n").replace("\\n", "\n").replace("\\t", " ")
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    return text.strip().strip('"“”`').strip()


def _instagram_public_caption(page: str, url: str) -> str:
    """공개 HTML에 같은 게시물의 구조화 본문이 있으면 설명보다 먼저 읽는다."""
    post = INSTAGRAM_URL_PATTERN.match(url)
    if not post:
        return ""
    for obj in _public_json_ld(page):
        types = obj.get("@type")
        kinds = types if isinstance(types, list) else [types]
        if not any(kind in ("SocialMediaPosting", "VideoObject") for kind in kinds):
            continue
        links = (obj.get("url"), obj.get("@id"), obj.get("mainEntityOfPage"))
        if not any(
            (match := INSTAGRAM_URL_PATTERN.match(link)) and match.group(1) == post.group(1)
            for link in links if isinstance(link, str)
        ):
            continue
        for field in ("articleBody", "caption", "description"):
            caption = obj.get(field)
            if isinstance(caption, str) and caption.strip():
                return caption.strip()[:4000]
    return ""


# --------------------------------------------------------------------------- #
# 1-B. 출처별 본문 다듬기 (유튜브·블로그·지도·웹)
# --------------------------------------------------------------------------- #
# 제목은 보통 "가게명 | 지역·메뉴", "가게명 - 카페 후기"처럼 구분자로 나뉜다.
TITLE_SEPARATORS = re.compile(r"[|｜ㅣ/·•]+|\s[-–—]\s|:")
# 차단·로그인 벽 페이지는 og:title 자리에 URL 을 그대로 넣는다. 그 조각은 가게명이 아니다.
URL_IN_TEXT = re.compile(r"(?:https?|ftp)://\S+|www\.[\w\-]+\.[a-z]{2,6}\S*", re.I)
URL_TOKEN = re.compile(
    r"^(?:[a-z][a-z0-9+.\-]*://\S*"  # https://www.youtube.com/shorts/…
    r"|(?:https?|ftp|www)$"  # 구분자로 잘려 프로토콜만 남은 조각("https")
    r"|(?:[\w\-]+\.)+(?:com|net|org|co|kr|io|me|tv|gl|be|ly|app|dev|link|shop|store|cc|to|us|jp|cn|so)"
    r"(?:/\S*)?)$",  # www.youtube.com, youtu.be/abcd
    re.I,
)
TITLE_TAIL_NOISE = re.compile(
    r"(\s*(?:쇼츠|shorts|먹방|브이로그|vlog|리뷰|후기|추천|정리|총정리|모음|투어|ep\.?\s*\d+|full|ver\.?))+$",
    re.I,
)
BIZ_SUFFIX = re.compile(r"\s*(?:카페|식당|맛집|술집|베이커리|디저트)$")

# 유튜브 설명의 흔한 노이즈: 구독·좋아요 요청, 타임스탬프, 채널 홍보.
YOUTUBE_NOISE = re.compile(
    r"(구독|좋아요|알림\s*설정|시청해\s*주셔서|감사합니다|영상\s*끝까지|채널|쇼츠|shorts|팔로우|협찬|광고|제작\s*지원|더보기|풀영상)",
    re.I,
)
TIMESTAMP_LINE = re.compile(r"^\d{1,2}:\d{2}(?::\d{2})?$")


def _clean_video_title(title: str) -> str:
    text = html.unescape(title or "").strip()
    text = re.sub(r"\s*[-–—]\s*YouTube\s*$", "", text, flags=re.I)
    # 영상이 없거나 봇을 막은 페이지는 제목 자리에 URL 을 준다(그래서 "https"가 이름이 됐다).
    text = URL_IN_TEXT.sub(" ", text)
    text = HASHTAG_PATTERN.sub(" ", text)
    return _squash(_clean_emoji(text))


def _clean_blog_title(title: str) -> str:
    text = html.unescape(title or "").strip()
    text = re.sub(r"\s*[:|·-]?\s*네이버\s*블로그.*$", "", text).strip()
    text = re.sub(r"\s*[:|·-]?\s*Naver\s*Blog.*$", "", text, flags=re.I).strip()
    return _squash(_clean_emoji(text))


def _clean_map_title(title: str) -> str:
    text = html.unescape(title or "").strip()
    text = re.sub(
        r"\s*[-–—:|]\s*(?:카카오맵|네이버\s*지도|카카오\s*지도|Naver\s*Map|Kakao\s*Map).*$", "", text, flags=re.I
    ).strip()
    text = re.sub(r"^(?:카카오맵|네이버\s*지도)\s*[-–—:|]\s*", "", text).strip()
    return _squash(_clean_emoji(text))


def _name_from_title_segments(text: str) -> tuple[str | None, str | None]:
    """제목을 구분자로 나눠 그중 가장 그럴듯한 가게명 하나를 고른다."""
    if not text:
        return None, None
    for raw_segment in TITLE_SEPARATORS.split(text):
        segment = _squash(raw_segment or "")
        if len(segment) < 2:
            continue
        region: str | None = None
        bracket = re.match(r"^\[([^\]]{1,12})\]\s*(.+)$", segment)
        if bracket:
            region = _known_region(bracket.group(1))
            segment = bracket.group(2)
        # 메뉴 가격·해시태그 이후는 이름이 아니다.
        segment = re.split(r"\d[\d,]*\s*원", segment)[0].strip()
        if region is None:
            for district, position in geocode.find_districts(segment):
                if position == 0 and re.match(rf"^{re.escape(district)}(?:[\s,:·-]|$)", segment):
                    region = normalize_region(district)
                    segment = segment[len(district):].strip(" -,:·")
                    break
        # "성수동 맛집 어니언"처럼 지역 뒤 업종 표시는 이름이 아니다("카페 노티드" 같은 상호는 남긴다).
        segment = re.sub(r"^(?:맛집|맛집추천|술집|맛집탐방|핫플|핫플레이스)\s+", "", segment).strip()
        segment = TITLE_TAIL_NOISE.sub("", segment).strip(" -,:·")
        segment = BIZ_SUFFIX.sub("", segment).strip()
        candidate = _valid_name(segment)
        if candidate and len(candidate.split()) > 2:
            # "카페 노티드 도넛"처럼 업종 + 이름 뒤에 메뉴가 붙으면 앞 두 단어만 이름으로 본다.
            first, second = candidate.split()[:2]
            if first in ("카페", "식당", "맛집", "술집", "베이커리", "디저트") and len(second) >= 2:
                candidate = f"{first} {second}"
        if candidate and not _looks_like_sentence(candidate):
            return candidate, region
    return None, None


def _short_description(page: str) -> str:
    """유튜브 페이지의 `"shortDescription"`(영상 설명 전문)."""
    match = re.search(r'"shortDescription"\s*:\s*"((?:[^"\\]|\\.)*)"', page or "")
    if not match:
        return ""
    try:
        return json.loads(f'"{match.group(1)}"')
    except json.JSONDecodeError:
        return ""


def _strip_video_noise(text: str) -> str:
    """쇼츠 설명의 구독·좋아요·타임스탬프 줄을 걷어낸다.

    가격이나 동네 이름이 함께 있는 줄은 정보가 있으므로 남긴다.
    """
    kept: list[str] = []
    for raw_line in (text or "").splitlines():
        # 📍 같은 마커는 남긴다(가게명 줄을 알아보는 신호라서).
        line = _squash(raw_line)
        if not line:
            continue
        if TIMESTAMP_LINE.match(line):
            continue
        if YOUTUBE_NOISE.search(line) and not re.search(r"\d[\d,]*\s*원", line) and not geocode.find_districts(line):
            continue
        kept.append(line)
    return "\n".join(kept)


def _youtube_text(title: str, page: str, description: str) -> str:
    """유튜브: 영상 제목 + 설명(shortDescription)에서 장소 힌트를 모은다."""
    pieces: list[str] = []
    clean_title = _clean_video_title(title)
    if clean_title:
        pieces.append(clean_title)
    body = _short_description(page) or description or ""
    if body:
        body = _strip_video_noise(_caption_from_description(body))
        if body:
            pieces.append(body)
    return "\n".join(dict.fromkeys(piece for piece in pieces if piece))


def _blog_text(title: str, description: str, page: str) -> str:
    """네이버 블로그: 제목·요약(og)·본문 글자를 모은다."""
    pieces: list[str] = []
    clean_title = _clean_blog_title(title)
    if clean_title:
        pieces.append(clean_title)
    if description:
        pieces.append(_squash(description))
    body = _html_main_text(page, markers=('id="postViewArea"', 'class="se-main-container"', "class='se-main-container'"))
    if len(body) >= 20:  # 차단·안내 문구만 있는 페이지는 본문으로 쓰지 않는다
        pieces.append(body)
    return "\n".join(dict.fromkeys(piece for piece in pieces if piece))


def _web_body_hints(page: str) -> str:
    """일반 웹 본문에서 주소·가격·메뉴 줄만 골라 낸다(내비게이션 글자가 이름이 되지 않게)."""
    kept: list[str] = []
    for line in _html_main_text(page).splitlines():
        if len(line) < 4:
            continue
        if (
            re.search(r"\d[\d,]*\s*원", line)
            or _address_from(line)
            or any(word in line for word in ("주소", "영업시간", "메뉴", "위치"))
        ):
            kept.append(line)
        if len(kept) >= 20:
            break
    return "\n".join(kept)


def _web_text(title: str, description: str, page: str, json_ld: dict[str, Any] | None = None) -> str:
    """일반 웹: og 제목·요약 + 본문의 주소·메뉴 줄."""
    pieces: list[str] = []
    for part in (title, description):
        if part:
            pieces.append(_squash(html.unescape(part)))
    body = _web_body_hints(page)
    if body:
        pieces.append(body)
    return "\n".join(dict.fromkeys(piece for piece in pieces if piece))


def _platform_name_hint(
    platform: str,
    meta: dict[str, str],
    json_ld: dict[str, Any] | None,
    resolved: dict[str, Any] | None,
) -> tuple[str | None, str | None, str | None]:
    """출처별로 신뢰할 수 있는 가게명 후보를 먼저 얻는다. (이름, 지역, 근거)"""
    if json_ld and json_ld.get("name"):
        name = _valid_name(json_ld["name"])
        if name:
            return name, json_ld.get("region"), "json_ld"
    title = meta.get("og:title") or meta.get("title") or ""
    if platform == "youtube":
        name, region = _name_from_title_segments(_clean_video_title(title))
        if name:
            return name, region, "video_title"
    elif platform == "naver_blog":
        name, region = _name_from_title_segments(_clean_blog_title(title))
        if name:
            return name, region, "blog_title"
    elif platform in ("kakao_map", "naver_map"):
        cleaned = _clean_map_title(title)
        name = _valid_name(cleaned) if cleaned else None
        if name and not _looks_like_sentence(name):
            return name, None, "map_page"
        if resolved and resolved.get("name"):
            return _valid_name(resolved["name"]), None, "map_search"
    return None, None, None


def _name_similarity(left: str, right: str) -> float:
    return difflib.SequenceMatcher(None, _squash(left).lower(), _squash(right).lower()).ratio()


def _latin_name(name: str | None) -> bool:
    """영문·숫자로만 적힌 상호인가(`CAP`·`POVEN`). 한글 표기와 잇는 데 쓴다."""
    value = (name or "").strip()
    return bool(value) and bool(re.fullmatch(r"[A-Za-z0-9 .&'\-]+", value)) and bool(re.search(r"[A-Za-z]", value))


def _hints_mismatch_branch(
    caption_name: str | None, map_name: str | None, hints: list[str] | None
) -> bool:
    """지점 힌트가 있는데 지도 이름이 **다른 지점**을 가리키는가.

    캡션·해시태그가 `대전역`을 가리키는데 지도 이름이 `성심당 본점`이면 같은 브랜드의
    다른 지점이다. 이때는 이름·좌표를 본점으로 덮지 않는다(힌트가 붙은 후보를 찾지
    못했으면 이름을 그대로 두는 편이 안전하다).
    """
    stems = ai_extractor.hint_stems(hints)
    if not stems or not map_name:
        return False
    compact_map = re.sub(r"\s+", "", map_name).lower()
    if any(stem in compact_map for stem in stems):
        return False
    caption = re.sub(r"\s+", "", caption_name or "").lower()
    if not caption:
        return False
    # 캡션 상호를 그대로 잇는 같은 브랜드의 다른 지점일 때만 막는다(다른 가게는 기존 규칙이 막는다).
    return bool(compact_map.startswith(caption) or _name_similarity(caption_name or "", map_name) >= 0.55)


def _map_name_preferred(
    caption_name: str | None,
    map_name: str | None,
    address: str | None,
    matched: dict[str, Any],
    text: str | None = None,
    hints: list[str] | None = None,
) -> bool:
    """지도 검색이 찾은 공식 상호를 캐션 이름 대신 쓸지.

    같은 가게의 표기만 다를 때(`CAP`↔`캡`), 지점·분점이 붙은 공식명(`백송한우 대전점`),
    오타·은어(`금나연손칼국수`↔`금나연손수제비`)를 지도가 바로잡는다. 다른 건물·다른
    가게로 덮어쓰지 않도록 이름이 충분히 비슷하거나, 캡션 주소가 지도 주소와 같을 때만 받는다.
    `hints`(지점·역·동네·호점)가 있으면 그 힌트를 담지 않은 같은 브랜드의 다른 지점
    (`성심당` → `성심당 본점`)으로 덮지 않는다.
    """
    if not map_name:
        return False
    if _hints_mismatch_branch(caption_name, map_name, hints):
        return False
    if not caption_name or caption_name == "이름 미확인":
        return True
    left = re.sub(r"\s+", "", caption_name)
    right = re.sub(r"\s+", "", map_name)
    if left == right or (len(left) >= 2 and left in right) or (len(right) >= 2 and right in left):
        return True
    if _name_similarity(caption_name, map_name) >= 0.55:
        return True
    # 캡션 본문·해시태그가 지도 상호를 그대로 확인해 주면(`#백송한우` ↔ `백송한우 대전점`)
    # 공식 표기를 쓴다. 지도 검색은 이미 그(또는 같은 건물) 장소를 찾은 뒤다.
    if text:
        compact_text = re.sub(r"\s+", "", text)
        compact_map = re.sub(r"\s+", "", map_name)
        if len(compact_map) >= 3 and compact_map in compact_text:
            return True
        # 지도 이름의 한 토막(`백송한우 대전점`의 `백송한우`)을 캡션이 그대로 쓰고 있으면 같은 곳이다.
        for token in map_name.split():
            compact_token = re.sub(r"\s+", "", token)
            if len(compact_token) >= 3 and not _area_token(compact_token) and compact_token in compact_text:
                return True
    # 한글↔영문 표기 차이(CAP↔캡·POVEN↔포븐)는 글자가 겹치지 않아 유사도로 잡히지 않는다.
    # 캡션에 적힌 주소가 지도 후보의 주소와 같을 때만 같은 가게로 본다.
    if address and matches_place_address(address, matched):
        caption_latin = bool(re.fullmatch(r"[A-Za-z0-9 .&'\-]+", caption_name))
        map_latin = bool(re.fullmatch(r"[A-Za-z0-9 .&'\-]+", map_name))
        if caption_latin != map_latin:
            return True
    return False


def _name_tokens(name: str | None) -> set[str]:
    return {token for token in re.split(r"[\s\-·&/]", _squash(name or "").lower()) if token}


def _name_unrelated(original: str | None, candidate: str | None, text: str | None = None) -> bool:
    """새 이름이 원본과 '전혀 다른 가게'인가(5차 B, 2026-12-18).

    `꼬꼬랜드` → `CAFE AZ`처럼 같은 주소의 다른 업소 이름으로 조용히 바뀌면 사진·메뉴까지
    그 가게 것으로 붙는다. 글자 포함·유사도·토큰이 하나도 겹치지 않고, 새 이름이 본문에 적혀
    있지도 않으면 다른 가게로 본다. 본문에 적힌 이름은 작성자가 쓴 표기라 덮어쓸 근거로
    인정한다(`CAP`↔`캡`: `#캡 #CAP`이 본문에 있다).
    """
    left = _squash(original or "").lower()
    right = _squash(candidate or "").lower()
    if not left or not right:
        return False
    if left in right or right in left:
        return False
    if _name_similarity(left, right) >= 0.34:
        return False
    if {token for token in (_name_tokens(original) & _name_tokens(candidate)) if len(token) >= 2}:
        return False
    if text and _name_cited_in_text(candidate, text):
        return False
    # 영문 이름 → 한글 공식명(`No Words`→`노워즈 경주점`, `CAP`→`캡`)은 표기 차이다.
    # 지도가 한글 공식명을 주는 쪽은 그대로 받는다. 반대(한글→영문)는 다른 가게일 수 있어
    # `꼬꼬랜드`→`CAFE AZ`처럼 막는다.
    if _latin_name(original) and not _latin_name(candidate):
        return False
    return True


def _name_overwrite_blocked(
    original: str | None, candidate: str | None, text: str | None, original_conf: float
) -> bool:
    """원본 이름(링크·캡션에서 읽은 이름)을 전혀 다른 이름으로 덮지 않는다(5차 B).

    원본 근거가 충분하고(`상호명:`·괄호·📍 처럼 0.7 이상) 새 이름이 전혀 다른 가게면
    원본을 남긴다. 남길 때는 호출부가 `name_conflict`를 세워 `needs_review`에 `name`을 넣는다.
    첫 줄·해시태그에서 온 약한 이름(0.55 이하)은 AI·지도가 고칠 수 있게 그대로 둔다.
    """
    if not original or original == "이름 미확인" or not candidate:
        return False
    if _squash(original) == _squash(candidate):
        return False
    if not _name_unrelated(original, candidate, text):
        return False
    return original_conf >= 0.7


def _same_caption_name(caption_name: str, map_name: str) -> bool:
    """캡션 상호와 지도 검색 이름이 같은 가게인가(`천객가` vs `코코호도 상동점`은 다름)."""
    left = _squash(caption_name).lower()
    right = _squash(map_name).lower()
    if not left or not right:
        return False
    if left in right or right in left:
        return True
    if _name_similarity(left, right) >= 0.6:
        return True
    # `오라이` vs `오라이 논현점`처럼 토큰이 겹칠 때
    left_tokens = set(re.split(r"[\s\-·]", left)) - {""}
    right_tokens = set(re.split(r"[\s\-·]", right)) - {""}
    return len(left_tokens & right_tokens) >= 1 and max(len(t) for t in left_tokens) >= 3


# 영문 상호 옆에 와도 한글 표기가 아닌 낱말(조사·동사·흔한 수식).
KOREAN_STOPWORDS = frozenset({
    "에서", "으로", "부터", "까지", "그리고", "함께", "소개", "소개해", "다녀온", "방문",
    "위치", "주소", "영업", "매일", "오늘", "이번", "여기", "저기", "우리", "정말", "진짜",
    "바로", "다시", "너무", "완전", "제일", "가장", "그냥", "이제", "아직", "많이", "조금",
})


def _korean_alias(name: str | None, text: str | None) -> str | None:
    """영문으로만 적힌 상호 옆에 한글 표기가 있으면 한글을 쓴다(`mijo 미조`·`#캡 #CAP`).

    캡션은 상호를 `영문 한글` 또는 `한글 #영문`으로 같이 적는다. 영문만 남기면 지도·검색에서
    같은 가게를 찾지 못해(`미조` ↔ `mijo`) 이름이 어긋난다. 이름 줄에서 영문 바로 뒤에 온
    한글 낱말, 이미 해시태그로 적힌 앞 낱말만 본다(문장 속 조사·동사는 건드리지 않는다).
    지도·검색이 쓰는 표기이므로 한 글자 상호(`캡`)도 받는다.
    """
    if not name or not _latin_name(name) or not text:
        return None
    token = _squash(name)
    pattern = re.compile(rf"(?<![0-9A-Za-z_.@#]){re.escape(token)}(?![0-9A-Za-z_.])", re.IGNORECASE)
    for line in (text or "").splitlines():
        words = _squash(line).split()
        for index, word in enumerate(words):
            if not pattern.fullmatch(word.lstrip("#")):
                continue
            pairs: list[str | None] = [
                words[index + 1] if index + 1 < len(words) else None,
                words[index - 1].lstrip("#") if index > 0 and words[index - 1].startswith("#") else None,
            ]
            for candidate in pairs:
                if not candidate or not re.fullmatch(r"[가-힣]{1,12}", candidate):
                    continue
                if candidate in KOREAN_STOPWORDS:
                    continue
                if _generic_name_only(candidate) or _area_token(candidate) or _known_region(candidate):
                    continue
                if _name_noise(candidate) or _looks_like_intro(candidate):
                    continue
                if len(candidate) < 2:
                    return candidate
                value = _plausible_name(candidate, max_words=1)
                if value and not _hashtag_fragment(value):
                    return value
    return None


def _caption_name_blocks_ai(name: str | None, source: str | None, text: str) -> bool:
    """캡션에서 읽은 이름이 AI 답을 막을 만큼 확실한가.

    작성자가 `상호명:`·`매장:`으로 직접 밝힌 라벨과 첫 줄 끝에 단 `#상호`만 확실하다.
    `📍`·괄호 표지는 주소·메뉴·체크리스트 줄이 섞여 들어와 `광산구`·`식사`·`시간제한 없음`이
    상호가 됐고, AI가 바른 이름을 내도 그것을 막았다(실서버 100건 중 3건·10,000건 표지 오답).
    표지 이름은 캡션 다른 자리에서 한 번 더 확인될 때만 AI를 막는다.
    """
    if not name:
        return False
    if source in {"label", "headline_tag"}:
        return True
    return source in {"marker", "bracket"} and _name_corroborated(name, text)


_ACCOUNT_TITLE = re.compile(r"^Instagram의\s+(.+)$", re.I)
# 메뉴·기간을 첫 줄에 둔 게시물(`9월_ 무화과 홀케이克`)의 헤드라인.
_MENU_HEADLINE = re.compile(r"\d{1,2}\s*월|_|\d[\d,]*\s*원")


def _instagram_account_name(title: str | None) -> str | None:
    """인스타 `og:title`이 계정 표시명뿐일 때(`Instagram의 경동양과점님`) 상호 후보다.

    본문에 상호가 없고 메뉴·후기만 있는 게시물에서 첫 줄을 상호로 쓰지 않도록,
    계정 표시명을 낮은 신뢰도(0.5) 후보로 함께 내린다(7차 추출 보완 4).
    """
    text = _squash(html.unescape(title or ""))
    if not text:
        return None
    # `…님 : "캡션"` 꼬리를 뗀다.
    text = re.split(r"\s*[:：]\s*[\"“]", text, maxsplit=1)[0]
    match = _ACCOUNT_TITLE.match(text)
    if not match:
        return None
    candidate = re.sub(r"님$", "", match.group(1).strip()).strip(" ‘’'\"|·")
    candidate = _valid_name(candidate)
    if not candidate or _looks_like_sentence(candidate):
        return None
    if _BIO_LINE.search(candidate) or _ends_with_generic_word(candidate):
        return None
    return candidate


PlaceSearcher = Callable[..., dict[str, Any]]


# 주소 비교에서 무시하는 부분: 층·호·동·지하 표기와 괄호 설명.
# 캡션은 `…14길 14 2층`, 지도는 `…14길 14`처럼 같은 건물을 다르게 적는다.
_ADDRESS_NOISE = re.compile(r"\s*(?:지하\s*)?\d{1,3}\s*층|[Bb]\s*\d{1,2}|\d{1,4}\s*호|\s*\([^)]*\)")


_SIDO_ALIAS = re.compile(r"(서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충북|충남|전북|전남|경북|경남|제주)(?:특별시|광역시|특별자치시|특별자치도|도|시)")

# 전남·광주 통합 특별시(2026) 표기. 카카오 주소는 `전남광주통합특별시 광산구 …`,
# 캡션은 `광주 광산구 …`·`전남 담양군 …`처럼 적어 같은 건물인데도 키가 달라졌다.
_MERGED_SIDO = re.compile(r"(?:전남광주|광주전남)통합특별시")
_SIDO_NAMES = ("서울", "부산", "대구", "인천", "광주", "대전", "울산", "세종", "경기",
               "강원", "충북", "충남", "전북", "전남", "경북", "경남", "제주")


def _address_key(value: str) -> str:
    """층·호·괄호·시·도 표기 차이를 지우고 공백 없이 붙인 주소(비교용)."""
    text = _MERGED_SIDO.sub(" ", value or "")
    text = _SIDO_ALIAS.sub(r"\1", text)
    return "".join(_ADDRESS_NOISE.sub(" ", text).split())


def _address_province(value: str) -> str | None:
    """주소 앞의 시·도(통합 특별시는 `광주전남`). 없으면 None."""
    compact = "".join((value or "").split())
    if _MERGED_SIDO.match(compact):
        return "광주전남"
    for name in _SIDO_NAMES:
        if compact.startswith(name):
            return name
    return None


def _provinces_compatible(left: str | None, right: str | None) -> bool:
    """두 주소의 시·도가 같은 곳인가(한쪽이 없으면 비교하지 않는다)."""
    if not left or not right or left == right:
        return True
    return {left, right} <= {"광주전남", "광주", "전남"}


def _common_suffix(left: str, right: str) -> str:
    """두 문자열의 공통 꼬리(짧은 쪽 길이까지)."""
    size = 0
    while size < min(len(left), len(right)) and left[-1 - size] == right[-1 - size]:
        size += 1
    return left[-size:] if size else ""


def matches_place_address(address: str, match: dict[str, Any]) -> bool:
    """층·호·괄호 차이를 허용해 같은 건물인지 본다(다른 건물 번호는 구분한다)."""
    target = _address_key(address)
    if not target:
        return False
    target_province = _address_province(address)
    for field in ("road_address", "address"):
        raw_other = str(match.get(field) or "")
        other = _address_key(raw_other)
        if not other:
            continue
        if target == other:
            return True
        # 캡션에 시·도·구가 빠진 같은 도로명(`성수이로 78`)만 뒤에서 붙여 본다.
        # 짧은 조각(`예시로 1` vs `예시로 10`)이 다른 건물 번호를 삼키지 않게 길이를 본다.
        if len(target) >= 6 and other.endswith(target):
            return True
        if len(other) >= 6 and target.endswith(other):
            return True
        # 행정구역 이름이 바뀐 같은 도로·번지(인천 `중구`→`영종구`, `서구`→`검단구`).
        # 시·도가 같거나 한쪽에 없을 때만, 도로명을 품은 긴 꼬리(8자 이상)로 확인한다.
        if not _provinces_compatible(target_province, _address_province(raw_other)):
            continue
        suffix = _common_suffix(target, other)
        if len(suffix) >= 8 and ("로" in suffix or "길" in suffix):
            return True
    return False


# 주소로 찾은 후보 중 상호로 볼 업종(음식점·카페·술집·숙소). 부동산·학원·약국·주차장은 뺀다.
ADDRESS_PLACE_GROUPS = frozenset({"맛집", "카페", "술집", "숙소"})

# 주소 역검색의 키워드에서 빼는 흔한 말(가게 이름에 잘 안 들어가면서 여러 글에 나온다).
_ADDRESS_KEYWORD_STOP = frozenset({
    "맛집", "카페", "식당", "술집", "디저트", "핫플", "신상", "추천", "리뷰", "후기", "데이트",
    "여행", "코스", "분위기", "주차", "영업", "시간", "메뉴", "가격", "예약", "웨이팅", "오늘",
    "여기", "진짜", "정말", "너무", "완전", "맛있", "사진", "광고", "협찬", "내돈내산", "방문",
    "정보", "기본", "세트", "포장", "배달", "댓글", "이벤트", "당첨", "팔로우", "좋아요", "공유",
})


def _place_group(item: dict[str, Any]) -> str:
    """검색 후보의 표준 카테고리(`category_group`, 없으면 업종 문자열에서)."""
    group = str(item.get("category_group") or "").strip()
    if group:
        return group
    mapped, _confidence = _category_from(str(item.get("category") or ""))
    return mapped


def _address_keywords(text: str, address: str | None = None) -> list[str]:
    """주소 역검색 후보와 본문을 잇는 낱말 — 해시태그와 3글자 이상 한글 낱말.

    주소 줄에서 나온 낱말(`시청로`)은 건물 안 여러 가게 이름에 다 들어가므로 뺀다.
    """
    if not text:
        return []
    address_key = _address_key(address or "")
    tags = re.findall(r"#([가-힣A-Za-z0-9_]{2,20})", text)
    words = re.findall(r"[가-힣]{3,10}", HASHTAG_PATTERN.sub(" ", text))
    found: list[str] = []
    for token in tags + words:
        value = token.strip()
        key = re.sub(r"[^가-힣0-9a-z]", "", value.lower())
        if len(key) < 3 or value in _ADDRESS_KEYWORD_STOP or key in found:
            continue
        if value in geocode.DISTRICT_NAMES or value in geocode.ALIASES:
            continue
        if value.endswith(("로", "길")) or (address_key and key in address_key):
            continue
        found.append(key)
    return found


def place_from_address(
    address: str,
    searcher: PlaceSearcher | None = None,
    *,
    place_text: str | None = None,
    name: str | None = None,
    name_cited: bool | None = None,
) -> tuple[dict[str, Any] | None, list[dict[str, Any]]]:
    """캡션에 적힌 주소로 같은 건물의 상호를 찾는다. (채택할 장소, 다른 후보들)

    카카오는 주소로도 상호를 돌려준다(같은 주소의 상가·업체). 주소 문서 자체는
    `place_url`이 없으므로 실제 상호(place_url 있음)만 받는다.

    같은 건물의 **다른 업체를 오탐하지 않도록** 확실할 때만 채택한다.
    - 본문이 상호를 확인하면(`name`이 본문에 있음): 그 상호와 같은 가게로 보이는 후보가
      하나뿐일 때 그 공식 표기를 쓴다(`오징어청춘 상무지구점`→`오징어청춘 광주상무점`).
    - 본문에 상호가 없으면: 음식점·카페·술집·숙소 후보가 하나뿐이거나, 여럿이면 본문
      키워드(해시태그·메뉴 낱말)와 맞는 후보가 하나뿐일 때만 채택한다.
    - 모호하면 `(None, 후보들)` — 이름을 덮어쓰지 않고 고를 후보만 남긴다.
    """
    if not address:
        return None, []
    search = searcher or geocode.search_places
    try:
        result = search(address, limit=10) or {}
    except Exception:  # noqa: BLE001 - 검색 실패는 초안을 막지 않는다.
        return None, []
    venues = [
        item
        for item in result.get("items") or []
        if item.get("place_url") and item.get("lat") is not None and item.get("lng") is not None
        and matches_place_address(address, item)
    ]
    if not venues:
        return None, []
    places = [item for item in venues if _place_group(item) in ADDRESS_PLACE_GROUPS] or venues
    others = lambda skip: [item for item in places if item is not skip][:3]  # noqa: E731

    text = place_text or ""
    cited = _name_cited_in_text(name, text) if name_cited is None else name_cited
    if name and name != "이름 미확인" and cited:
        same = [
            item for item in places
            if _address_same_store(name, str(item.get("name") or ""), address, item)
        ]
        if len(same) == 1:
            chosen = same[0]
            return chosen, others(chosen)
        return None, others(None)

    if len(places) == 1:
        return places[0], []
    keywords = _address_keywords(text, address)
    if keywords:
        # 본문 낱말은 상호의 **앞부분**에 와야 한다(`오징어청춘`→`오징어청춘 광주상무점`).
        # 중간에 걸리는 낱말(`나주혁신도시점`)은 지점 이름 조각이라 다른 가게를 고를 수 있다.
        matched = [
            item for item in places
            if any(
                re.sub(r"[^가-힣0-9a-z]", "", str(item.get("name") or "").lower()).startswith(keyword)
                for keyword in keywords
            )
        ]
        if len(matched) == 1:
            chosen = matched[0]
            return chosen, others(chosen)
    return None, places[:3]


def _address_same_store(name: str, candidate_name: str, address: str, item: dict[str, Any]) -> bool:
    """같은 주소의 후보가 같은 가게로 볼 만큼 이름이 붙는가(주소 역검색 전용).

    `_map_name_preferred`(지도 검색이 찾은 장소의 표기 교정)보다 엄격하다. 한 건물에
    가게가 여럿인 주소(`돈 나주혁신도시점`/`굴뚝막창 나주혁신도시점`)에서 지점 이름 조각만
    겹치는 다른 브랜드로 날아가지 않게 유사도 기준을 0.8로 올리고, 상호 앞머리가 같거나
    한글이 영문으로만 적힌 표기 차이(캡↔CAP)일 때만 같은 가게로 본다.
    """
    left = _squash(name or "").lower()
    right = _squash(candidate_name or "").lower()
    if not left or not right:
        return False
    if left in right or right in left:
        return True
    head = re.split(r"[\s\-·&]", left)[0]
    if len(head) >= 3 and right.startswith(head):
        return True
    if _name_similarity(left, right) >= 0.8:
        return True
    # 브랜드 이름 사이에 설명 말이 끼어든 같은 가게(`또와순대국 5호점` ↔
    # `또와돌솥밥순대국 5호점`)는 앞머리와 꼬리가 함께 겹친다. 같은 주소 후보 중
    # 하나일 때만 부르므로 다른 건물의 다른 가게로 날아가지 않는다.
    if len(left) >= 4 and len(right) >= 4 and right.startswith(left[:2]) and right.endswith(left[-2:]):
        return True
    return _latin_name(left) != _latin_name(right) and matches_place_address(address, item)


def _name_cited_in_text(name: str | None, text: str | None) -> bool:
    """이 상호가 본문(해시태그·멘션 제외)에 그대로 적혀 있는가."""
    target = re.sub(r"[^가-힣0-9a-z]", "", (name or "").lower())
    if not target or not text:
        return False
    body = re.sub(r"[#@][^\s#@]+", "", text)
    for line in body.splitlines():
        compact = re.sub(r"[^가-힣0-9a-z]", "", line.lower())
        if compact and target in compact:
            return True
    return False


def _hashtag_account_tag(tag: str) -> bool:
    """`#광주톡톡`처럼 지역명 뒤에 계정 이름 조각만 붙은 태그인가.

    이런 태그는 가게 상호가 아니라 계정·시리즈 표시다. 주소로 확인한 같은 건물의 가게
    이름을 이 태그로 덮지 않는다(실서버 `#광주톡톡`이 `츄룹`을 덮어쓴 자리).
    """
    compact = re.sub(r"[^가-힣0-9a-z]", "", (tag or "").lower())
    for name in _SIDO_NAMES:
        if compact.startswith(name):
            return len(compact) - len(name) <= 3
    region, tail = _region_from_hashtag(compact)
    return bool(region) and len(tail) <= 3


def _name_confirmed(name: str | None, text: str | None, explicit_name: str | None) -> bool:
    """본문이 이 상호를 확인하는가. 작성자가 `상호명:`·`매장:`으로 밝힌 이름도 확인으로 본다.

    `상호명: #천객가`처럼 해시태그로만 적힌 라벨은 `_name_cited_in_text`가 해시태그를
    지우면 사라진다. 그 이름을 같은 주소의 다른 가게로 덮지 않도록 라벨도 확인으로 센다.
    """
    if _name_cited_in_text(name, text):
        return True
    return bool(name and explicit_name and _squash(name) == _squash(explicit_name))



def match_shared_place(
    name: str,
    region: str | None,
    address: str | None,
    *,
    searcher: PlaceSearcher | None = None,
    hints: list[str] | None = None,
) -> dict[str, Any] | None:
    """게시물에 적힌 주소가 있으면 같은 주소의 검색 결과만 먼저 비교한다.

    주소가 없고 지점 힌트(`대전역`·`안국`·`2호점`)가 있으면 그 힌트를 담은 후보만 받는다.
    """
    if address:
        matched = ai_extractor.match_place(
            name, address, searcher=searcher, accept=lambda item: matches_place_address(address, item)
        )
        if matched:
            # 주소가 같은 후보는 이름 유사도가 조금 낮아도(표기 차이) 이긴다.
            # `verified_for_auto_save`는 그대로 두어 자동 저장 여부는 바꾸지 않는다.
            return matched
    return ai_extractor.match_place(name, region, searcher=searcher, hints=hints)


def _confirm_place(
    name: str | None,
    region: str | None,
    reference: dict[str, Any],
    searcher: PlaceSearcher,
) -> dict[str, Any] | None:
    """지도 공유 링크의 장소를 검색 API로 확정한다(이름·주소·좌표 exact).

    링크에 `place_id`가 있으면 후보의 `place_url` id와 같은 것을 우선하고,
    없으면 이름이 충분히 비슷한 후보만 받아들인다(엉뚱한 장소로 확정하지 않게).
    """
    query = _squash(" ".join(part for part in (name, region) if part))
    if not query:
        return None
    try:
        result = searcher(query, limit=5) or {}
    except Exception:  # noqa: BLE001 - 검색 실패는 초안을 막지 않는다
        return None
    items = [
        item
        for item in result.get("items") or []
        if item.get("lat") is not None and item.get("lng") is not None
    ]
    if not items:
        return None
    place_id = (reference or {}).get("place_id")
    if place_id:
        for item in items:
            if _place_id_from(str(item.get("place_url") or "")) == place_id:
                return item
    exact = [item for item in items if item.get("precision") == "exact"] or items
    best = max(exact, key=lambda item: _name_similarity(name or "", str(item.get("name") or ""))
    )
    if _name_similarity(name or "", str(best.get("name") or "")) >= 0.45:
        return best
    return None


# --------------------------------------------------------------------------- #
# 2. 텍스트 정규화 및 후보 추출
# --------------------------------------------------------------------------- #
def _strip_noise(text: str) -> str:
    text = URL_PATTERN.sub(" ", text)
    text = MENTION_PATTERN.sub(" ", text)
    cleaned = []
    for line in text.splitlines():
        line = HASHTAG_PATTERN.sub(" ", line)
        line = _clean_emoji(line)
        line = line.replace("|", "/").replace("ㅣ", "/")
        cleaned.append(line.rstrip())
    return "\n".join(cleaned)


_PROMOTION_LINE = re.compile(
    r"^\s*(?:[#\[\(\s]*(?:유료\s*광고|광고|협찬|제품\s*제공|체험단)\s*[\]\)]?\s*$"
    r"|(?:이\s*(?:글|영상|게시물)(?:은|에는)\s*)?(?:유료\s*광고|협찬|제품\s*제공)[을를]?\s*(?:포함|받아|통해)"
    r"|(?:좋아요|구독|팔로우|알림\s*설정)(?:와|과|도|를)?\s*(?:부탁|눌러|해\s*주세요)"
    r"|(?:이벤트|쿠폰)\s*(?:참여|응모|받기|다운로드))"
)


def _hashtags(text: str) -> list[str]:
    return [match.group(1) for match in HASHTAG_PATTERN.finditer(text)]


HASHTAG_TOKENS_BY_LENGTH = sorted(HASHTAG_CATEGORY_TOKENS, key=len, reverse=True)


def _region_from_hashtag(tag: str) -> tuple[str | None, str]:
    """`성수카페` → (`성수동`, `카페`). 상권 사전의 긴 이름부터 본다."""
    for name in geocode.DISTRICT_NAMES:
        if tag.startswith(name):
            return name, tag[len(name):]
    for alias in sorted(geocode.ALIASES, key=len, reverse=True):
        if tag.startswith(alias):
            return geocode.ALIASES[alias], tag[len(alias):]
    return None, tag


def _hashtag_hints(hashtags: list[str]) -> dict[str, Any]:
    """한국어 해시태그에서 지역·카테고리·세부 업종·상호 힌트를 캔다.

    `#성수카페` → 지역 성수동·카페 / `#연남동맛집` → 지역 연남동·식당 /
    `#대전성심당` → 지역 대전·상호 후보 성심당. 상호는 확신이 낮아 후보로만 쓴다.
    """
    regions: list[str] = []
    categories: list[tuple[str, str]] = []
    details: list[str] = []
    names: list[str] = []
    # 태그를 줄이지 않고 그대로 쓴 상호 후보(`#숲길정육점`·`#윤멘`).
    tag_names: list[str] = []
    # 상호와 동네·불용어가 붙은 태그에서 꼬리만 떼어 낸 상호(`#bd버거성수역점심저녁` → `bd버거`).
    # 다른 태그에서 상호가 나오면 그쪽을 먼저 쓰도록 맨 뒤에 붙인다.
    tail_names: list[str] = []
    for raw in hashtags:
        # 한국어 지명 휴리스틱에 맞지 않는 태그를 잘라 다른 상호로 바꾸지 않는다.
        if not re.fullmatch(r"[0-9A-Za-z가-힣_]+", raw):
            continue
        if " " not in raw and "_" in raw and _series_tag(raw):
            continue  # `#부산언니_울산` 같은 계정 시리즈 태그
        tag = raw.replace("_", "")
        if len(tag) < 2:
            continue
        # 태그 하나에 상호와 동네·상황 말이 붙어 있으면(`#bd버거성수역점심저녁`) 꼬리를 뗀
        # 순수 상호를 따로 남긴다. 이런 태그는 통째로는 상호가 아니라 아래 이름 규칙에서
        # 버려지므로, 다른 이름 후보보다 **뒤에** 쓰도록 `tail_names`에 모아 둔다.
        core = _strip_hashtag_tail(tag, need_noise=True, need_area=True)
        if core != tag and len(core) >= 3 and core not in tail_names:
            pure = _valid_name(core)
            if (
                pure
                and pure not in names
                and not _name_noise(pure)
                and not _hashtag_fragment(pure)
                and not _known_region(pure)
                and not _region_like(pure)
            ):
                tail_names.append(pure)
        region, rest = _region_from_hashtag(tag)
        if region and region not in regions:
            regions.append(region)
        for token in HASHTAG_TOKENS_BY_LENGTH:
            if token in rest:
                category, detail = HASHTAG_CATEGORY_TOKENS[token]
                rest = rest.replace(token, "", 1)
                categories.append((category, token))
                if detail and detail not in details:
                    details.append(detail)
                break
        rest = rest.strip()
        if len(rest) < 2 or rest.isdigit():
            # `#예커피`·`#커피콩`처럼 업종 단어가 상호에 붙어 있으면 한 글자만 남는다.
            # 이때는 태그 전체가 상호다(100건 전수 테스트 #44·#49). 다만 앞에서 지역을
            # 떼어 낸 태그(`#판교역매집` → 판교 + 역매집)는 상호가 아니라 지역 표기다.
            if not region and len(rest) == 1 and re.fullmatch(r"[가-힣]", rest) and 3 <= len(tag) <= 12:
                whole = _valid_name(tag)
                if whole and whole not in names and not _known_region(whole) and not _region_like(whole):
                    names.append(whole)
            continue
        if any(word in rest for word in HASHTAG_NOISE_WORDS):
            continue
        if any(word in rest for word in GENERIC_NAME_WORDS):
            continue
        name = _valid_name(rest)
        if not name or not re.search(r"[가-힣]", name) or " " in name or _looks_like_sentence(name):
            continue
        if _name_noise(name) or _hashtag_fragment(name):
            continue
        if name not in names:
            names.append(name)
        if rest == tag and name not in tag_names:
            tag_names.append(name)
    # `#성남`·`#서현`·`#수내`처럼 **다른 태그 앞에 붙어** 지역+업종 꼴(`#성남맛집`)로 다시
    # 나오는 말은 상호가 아니라 지역이다. 5,000건에서 이 꼴로 이름이 된 후보가 120건
    # 이었고 그중 85건이 오답이었다. 같은 글에서 `#성남맛집`처럼 쓰이면 지역 표기로 본다.
    if names:
        compact_tags = [raw.replace("_", "") for raw in hashtags]
        kept: list[str] = []
        for name in names:
            suffixes = {
                tag[len(name):] for tag in compact_tags if tag.startswith(name) and tag != name
            }
            regionish = bool(suffixes) and all(
                part in HASHTAG_CATEGORY_TOKENS
                or part in HASHTAG_NOISE_WORDS
                or part in GENERIC_NAME_WORDS
                or part == "매집"
                for part in suffixes
            )
            if not (len(name) <= 3 and regionish):
                kept.append(name)
        names = kept
        tag_names = [item for item in tag_names if item in names]
    for name in tail_names:
        if name not in names:
            names.append(name)
    region_category = None
    # 상호+동네만 붙은 태그(`#땀땀서면`·`#카페온화연남`)는 통째로 지역 표기·불용어로 보여
    # 위 규칙에서 버려지고, 이름이 `이름 미확인`이 된다. 꼬리 동네를 떼어 상호만 살린다.
    # 태그 자체가 이미 상호인 경우(`#성수족발`)에는 손대지 않는다.
    for raw in hashtags:
        compact = (raw or "").replace("_", "")
        if len(compact) < 4 or _tag_candidate(compact):
            continue
        split = _split_tag_name_area(compact)
        if not split:
            continue
        head = split[0]
        # 같은 앞머리를 쓰는 태그가 둘 이상이면(`#밍그래광주`·`#밍그래동명동`) 계정 시리즈다.
        # 이때 앞머리는 가게 이름이 아니라 계정 이름이다.
        if sum(1 for tag in [t.replace("_", "") for t in hashtags] if tag.startswith(head)) >= 2:
            continue
        if head in names:
            continue
        # 같은 태그에서 앞말(업종어)만 떼어 만든 이름(`#카페온화연남` → `온화연남`)은
        # 동네가 꼬리에 남아 있다. 동네까지 뗀 상호(`카페온화`)가 지도 검색에 낫다.
        derived = [name for name in names if compact.endswith(name) and name != compact]
        if derived:
            for old in derived:
                names[names.index(old)] = head
            tag_names = [item for item in tag_names if item not in derived]
        if head not in names:
            names.append(head)
    if categories:
        order = [category for category, _words in CATEGORY_RULES] + ["기타"]
        counts: dict[str, int] = {}
        for category, _token in categories:
            counts[category] = counts.get(category, 0) + 1
        region_category = sorted(counts.items(), key=lambda item: (-item[1], order.index(item[0])))[0][0]
    return {
        "regions": regions,
        "category": region_category,
        "details": details,
        "names": names[:3],
        "tag_names": tag_names[:3],
        "tags": [token for _category, token in categories],
    }


# 캡션의 `역` 낱말 중 역 이름이 아닌 것(지역·번역·교육…).
_HINT_STATION_BLOCK_WORDS = frozenset({
    "지역", "무역", "번역", "교육", "광역", "전역", "하역", "본역", "업역", "구역", "영역",
    "수역", "해역", "용역", "면역", "사역", "부역", "노역", "동역", "서역", "반역", "내역", "조역",
})
# `자유무역`·`자동번역`처럼 다른 낱말 뒤에 붙어 역 이름처럼 보이는 합성어 꼬리.
_HINT_STATION_BLOCK_SUFFIXES = ("지역", "무역", "번역", "교육")
# `#안국맛집`처럼 맛집 이름에 흔히 붙는 동네 낱말. 지점 힌트로만 쓰고 상호 추출에는
# 쓰지 않는다(추출 규칙을 건드리면 기존 정확도가 흔들린다).
# 전국 상권 이름은 `area_lexicon.AREA_HINT_WORDS`에 권역별로 모아 두었다.
_HINT_AREA_WORDS = frozenset({
    "안국", "서촌", "익선", "북촌", "삼청", "한남", "이태원", "경리단", "망원", "연남", "연희",
    "합정", "상수", "홍대", "신사", "압구정", "청담", "성수", "서울숲", "을지로", "광화문",
    "명동", "건대", "대학로", "노량진", "서면", "전포", "광안리", "해운대", "남포동", "동성로",
    "둔산", "봉선", "상무", "수완", "중리", "충장로", "시청", "정자", "판교", "일산", "분당",
}) | area_lexicon.AREA_HINT_WORDS
# 역 이름·지점 이름 뒤에 붙는 조사(`대전역에서`·`안국역 3번 출구`).
_HINT_PARTICLES = (
    "에서", "에게", "으로", "부터", "까지", "은", "는", "이", "가", "을", "를",
    "도", "만", "과", "와", "의", "에", "로", "앞", "뒤", "근처", "부근", "쪽", "방면", "출구",
)


def _strip_hint_particle(word: str) -> str:
    """낱말 끝의 조사를 뗀다(`성수에서` → `성수`)."""
    for particle in _HINT_PARTICLES:
        if len(word) > len(particle) + 1 and word.endswith(particle):
            return word[: -len(particle)]
    return word


def _hint_station_tokens(value: str, *, bounded: bool) -> list[str]:
    """글 안의 역 이름(`대전역`·`성수역`). 지역·번역 같은 낱말은 뺀다.

    `bounded=True`는 문장용이다. 낱말 왼쪽 경계를 요구해 `오늘대전역`처럼 붙여 쓴
    수식어를 역 이름에 끌어들이지 않고, 오른쪽은 조사까지 받는다(`대전역에서`).
    """
    found: list[str] = []
    pattern = r"(?<![가-힣])([가-힣]{2,6}역)" if bounded else r"([가-힣]{1,6}역)"
    for match in re.finditer(pattern, value or ""):
        token = match.group(1)
        if len(token) < 3:
            continue
        if bounded and not _HINT_PARTICLES_AFTER.match((value or "")[match.end():]):
            continue
        if text_is_blocked_station(token):
            continue
        if token not in found:
            found.append(token)
    return found


_HINT_PARTICLES_AFTER = re.compile(
    r"^(?=$|[\s,.:;!?~\)\]\"'…·]|에서|에게|으로|부터|까지|은|는|이|가|을|를|도|만|과|와|의|에|로|앞|뒤|근처|부근|쪽|방면|출구)"
)


def text_is_blocked_station(token: str) -> bool:
    """역처럼 생겼지만 역 이름이 아닌 낱말인가(`지역`·`자유무역`)."""
    if token in _HINT_STATION_BLOCK_WORDS:
        return True
    return len(token) <= 5 and any(token.endswith(suffix) for suffix in _HINT_STATION_BLOCK_SUFFIXES)


def _hint_branch_tokens(value: str, *, compact_name: str = "", bounded: bool = True) -> list[str]:
    """지점 표기(`대전역점`·`안국점`·`2호점`) 중 동네·역·번호가 붙은 것."""
    found: list[str] = []
    pattern = r"(?<![가-힣0-9])([가-힣0-9]{2,8}점)" if bounded else r"([가-힣0-9]{2,8}점)"
    for match in re.finditer(pattern, value or ""):
        token = match.group(1)
        if compact_name and token.startswith(compact_name) and len(token) - len(compact_name) >= 2:
            token = token[len(compact_name):]
        stem = token[:-1]
        if re.fullmatch(r"\d{1,2}호", stem):
            pass
        elif stem.endswith("역"):
            # `대전역점`은 역 이름(`대전역`)으로 기억한다(지도 이름이 `대전역점`이어도 견줄 수 있다).
            token = stem
        elif not (_area_token(stem) or _neighborhood_hint(stem)):
            continue
        if len(token) < 2 or token in found:
            continue
        found.append(token)
    return found


def _neighborhood_hint(value: str | None) -> str | None:
    """동네 이름 표기를 후보 이름과 견줄 낱말로(`성수동`->`성수`, `부산 서면`->`서면`).

    전국을 같은 규칙으로 본다(2026-12-14 전국 확장).
    1. 상권 사전(`_HINT_AREA_WORDS`·`geocode.DISTRICTS`)에 있는 이름 — `성수`·`연남`·`서면`.
    2. 전국 법정동 사전(`area_lexicon.LEGAL_DONGS`)의 `동`·`읍`·`면` 이름 — `봉명동`·
       `동명동`·`금산읍`. 사전에 없는 `카이센동`·`이우동`은 동네가 아니다(상호·메뉴).
    3. `~리단길`처럼 상권 이름에만 붙는 꼬리 — `황리단길`·`객리단길`.
    시·도 이름은 지점을 가르지 못하므로 넣지 않는다(`대전`·`경기`).

    낱말 끝을 보고 `면`·`동`을 무작정 떼지 않는다 — `서면`이 `서`가 되고, `성수동`은
    `성수`로 견줘야 `블루보틀 성수`와 맞는다(`ai_extractor.hint_stems`가 꼬리를 뗐다).
    조사를 떼기 전 표기를 먼저 본다 — `동성로`·`충장로`처럼 `로`로 끝나는 상권 이름을
    `동성`·`충장`으로 깎지 않는다.
    """
    for candidate in _hint_spellings(value):
        result = _area_name(candidate)
        if result:
            return result
    return None


def _hint_spellings(value: str | None) -> list[str]:
    """캡션 낱말의 표기 변형 — 조사를 떼기 전(`동성로`)과 떼어 낸(`동성로에서`->`동성로`)."""
    text = (value or "").strip()
    if not text:
        return []
    stripped = _strip_hint_particle(text)
    return [text] if stripped == text else [text, stripped]


def _area_name(text: str) -> str | None:
    """한 표기가 동네·상권 이름인지 본다(`_neighborhood_hint`의 본체)."""
    if len(text) < 2 or len(text) > 6:
        return None
    if text in _HINT_AREA_WORDS:
        return text
    if _known_region(text) and not _broad_region(text):
        return text
    if not re.fullmatch(r"[가-힣]{2,6}", text):
        return None
    if text in area_lexicon.NOT_AREA_WORDS or text in area_lexicon.DONG_FALSE_FRIENDS:
        return None
    if text in area_lexicon.LEGAL_DONGS:
        return text
    for tail in area_lexicon.STREET_HINT_TAILS:
        # `황리단길`·`객리단길` — 앞이 한 글자여도 상권 이름이다. `카페황리단길`처럼
        # 앞에 다른 말이 붙으면 상권 이름이 아니다.
        if text.endswith(tail) and 1 <= len(text) - len(tail) <= 2:
            return text
    return None


def _curated_area_hint(value: str | None) -> str | None:
    """동네 이름인지만 본다 — `_neighborhood_hint`와 같은 기준이다.

    이름을 고르는 자리(해시태그 `상호+동네` 분리)와 힌트를 모으는 자리가 같은 사전을
    써야 `#땀땀서면`에서 뽑은 상호(`땀땀`)와 힌트(`서면`)가 어긋나지 않는다.
    """
    return _neighborhood_hint(value)


def _place_hints(
    text: str | None,
    hashtags: list[str] | None,
    name: str | None = None,
    region: str | None = None,
) -> list[str]:
    """캡션·해시태그가 가리키는 **지점·역·동네·호점 힌트**를 버리지 않고 모은다.

    `#성심당대전역맛집 #대전여행` → `['대전역']` / `#블루보틀성수` → `['성수']` /
    `교촌치킨 둔산2호점` → `['2호점']`. 상호(`성심당`)는 이름 쪽에서 뽑고, 여기서는
    "어느 지점인가"를 가리키는 말만 모아 지도 검색 질의·후보 점수에 쓴다.
    상호가 이미 담고 있는 힌트도 남긴다(다른 지점 후보를 걸러 내는 데 쓴다).
    """
    hints: list[str] = []

    def add(token: str | None) -> None:
        value = re.sub(r"\s+", "", token or "").strip(".,·-_/")
        if len(value) < 2 or value in hints:
            return
        for existing in hints:
            if value in existing:
                return  # 더 구체적인 표기(`대전역점`)가 이미 있다
        hints[:] = [existing for existing in hints if existing not in value]
        hints.append(value)

    compact_name = re.sub(r"\s+", "", name or "")
    tags = [(tag or "").replace("_", "") for tag in hashtags or []]
    # 1) 해시태그: 상호 뒤에 붙은 꼬리(`성심당대전역맛집` → `대전역`)와 호점 표기.
    for tag in tags:
        if compact_name and tag == compact_name:
            for token in re.findall(r"\d{1,2}호점", tag):
                add(token)
            continue
        if compact_name and tag.startswith(compact_name) and len(tag) > len(compact_name):
            scope = tag[len(compact_name):]
        else:
            scope = tag
        for token in _hint_station_tokens(scope, bounded=False):
            add(token)
        for token in _hint_branch_tokens(scope, bounded=False):
            add(token)
        for token in re.findall(r"\d{1,2}호점", tag):
            add(token)
        # `#땀땀서면`·`#블루보틀성수`·`#서면맛집`처럼 동네 이름이 앞에 붙은 태그와,
        # `#카페온화연남`처럼 뒤에 붙은 태그를 모두 본다.
        for size in range(min(6, len(scope)), 1, -1):
            candidate = _neighborhood_hint(scope[:size])
            if candidate:
                add(candidate)
                break
        for size in range(min(6, len(scope)), 1, -1):
            candidate = _neighborhood_hint(scope[-size:])
            if candidate:
                add(candidate)
                break
    body = HASHTAG_PATTERN.sub(" ", text or "")
    # 2) 문장: 역 이름·호점·동네+지점 표기.
    for token in _hint_station_tokens(body, bounded=True):
        add(token)
    for token in re.findall(r"\d{1,2}호점", body):
        add(token)
    for token in _hint_branch_tokens(body, compact_name=compact_name, bounded=True):
        add(token)
    # 3) 동네 낱말(`성수에서`·`연남동`). 시·도·구 이름은 지점을 가르지 못하므로 뺀다.
    for word in re.findall(r"[가-힣]{2,6}", body):
        candidate = _neighborhood_hint(word)
        if candidate and candidate not in compact_name:
            add(candidate)
    # 4) 이미 뽑은 지역이 동네 단위면(`성수동`·`부산 서면`) 그것도 힌트다.
    for part in re.split(r"\s+", region or ""):
        candidate = _neighborhood_hint(part)
        if candidate:
            add(candidate)
    return hints


def _looks_like_sentence(line: str) -> bool:
    stripped = line.strip()
    if len(stripped) > 26:
        return True
    if stripped.endswith((".", "!", "?", "~", "…")):
        return True
    # "진짜 맛있었어요"(8자) 같은 짧은 문장도 상호가 아니다(오프바이원).
    if any(stripped.endswith(end) for end in SENTENCE_END) and len(stripped) > 6:
        return True
    # "행복한 시간 되셔유"·"저장해두세요"처럼 말끝이 존댓말인 줄도 인사말이다.
    if len(stripped) > 4 and HONORIFIC_END.search(stripped):
        return True
    # 2026-12-30 @booo__kkkk 릴스 캡션 `살아,살아서 행복추가해`: 쉼표로 이어 붙인 두 구절은 문장이다.
    # 상호는 `A,B`처럼 띄어쓰기 없이 쉼표로 이어 쓰지 않는다.
    if re.search(r"[0-9A-Za-z가-힣],(?=[0-9A-Za-z가-힣])", stripped):
        return True
    # 두 낱말 이상이고 8자 이상인 줄이 구어체 서술어(`행복추가해`·`살아야지`)로 끝나면 감탄·후기가
    # 상호로 올라온 것이다. 마지막 낱말이 4자 이상일 때만 본다(`성수 수제 피자`·`대전 맛집 바다해`는 그대로 둔다).
    words = stripped.split()
    if len(stripped) >= 8 and len(words) >= 2 and len(words[-1]) >= 4 and CASUAL_SENTENCE_END.search(words[-1]):
        return True
    return False


# 구어체 서술·감탄 어미. 두 낱말 이상 긴 줄의 마지막 낱말에만 적용한다(2026-12-30).
# `-어`(`타임스퀘어`)·`-지`(`에너지`)·`-라`처럼 외래어·상호에도 흔한 꼬리는 넣지 않는다.
CASUAL_SENTENCE_END = re.compile(r"(?:해|야|줘|봐)$")


def _valid_name(candidate: str | None, *, min_len: int = 2) -> str | None:
    if not candidate:
        return None
    # `상호명: #천객가`·`📍#커피콩` 처럼 해시태그로 적은 상호는 `#`을 떼고 이름만 쓴다.
    name = _squash(re.sub(r"^[#\s]+", "", _clean_emoji(candidate)).strip(" -:/[]()<>\"'·•"))
    # 목록 번호를 떼어 낸다(`1. 대보장`·`①어등골참숯가마`·`1️⃣ 고려인마을 가족카페`).
    # 번호가 붙은 채로 두면 정답을 오답으로 만든다(10,000건 first_line 오답).
    name = re.sub(r"^(?:[①-⑳❶-❿➀-➓]|[0-9]\ufe0f?\u20e3|[0-9]{1,2}\s*[.)])\s*", "", name).strip(" -:/[]()<>\"'·•")
    if not name:
        return None
    # 괄호가 짝을 이루지 않은 이름(`오라이 (논현점`): 뒤에 붙은 괄호 조각을 뗀다.
    if name.count("(") != name.count(")"):
        name = _squash(re.sub(r"\s*\([^)]*$", "", name))
    name = re.sub(r"^(?:가게|매장|상호)\s*", "", name)
    # "카페 어니언" 처럼 업종 단어가 이름의 일부인 경우가 많아, 너무 길 때만 떼어 낸다.
    if len(name) > 12:
        name = re.sub(r"\s*(?:카페|식당|맛집)$", "", name).strip()
    # 구분선(`—————`)·이모지만 있는 줄은 상호가 아니다(인스타 캡션 구분선).
    if not re.search(r"[0-9A-Za-z가-힣]", name):
        return None
    # 장식 구분선/자간 장식(`— F——L——E——X ——`)은 상호가 아니다(2026-12-25 온양리퍼브).
    if re.search(r"[—–―─]{2,}|(?<![0-9A-Za-z])-{3,}(?![0-9A-Za-z])", name):
        return None
    if not min_len <= len(name) <= 30:
        return None
    if name.count(" ") > 5:
        return None
    # "아메리카노 5,500원"·"주소: …"처럼 이름이 아닌 줄
    if re.search(r"\d[\d,]*\s*원", name):
        return None
    if ":" in name or "：" in name:
        return None
    generic = {
        "instagram",
        "인스타그램",
        "오늘의맛집",
        "youtube",
        "유튜브",
        "tiktok",
        "틱톡",
        "facebook",
        "페이스북",
        "threads",
        "스레드",
        "twitter",
        "트위터",
        "contact",
        "contact-contact",
        "지하철",
        "구글지도",
        "googlemaps",
        "seoul",
        "seongsu",
        "seongsudong",
        "hongdae",
        "itaewon",
        "busan",
        "jeju",
    }
    compact = re.sub(r"\s+", "", name).lower()
    if compact in generic or name in MARKER_BODY_STOPWORDS or _known_region(name) or re.fullmatch(_SIDO, name):
        return None
    # `전남 구례군 산동면`·`광산구 월곡동`처럼 행정구역 이름만 늘어선 값은 주소·위치 줄이다.
    if _pure_region_name(name) or _region_token_only(name):
        return None
    # "https"·"www.youtube.com"처럼 URL 조각이 이름으로 올라오는 경우를 막는다.
    if URL_TOKEN.match(name):
        return None
    return name


# 상호 자리에 오는 안내·홍보·기간·메뉴·건물 말. 이름 토큰의 **끝**에 이 말이 붙으면 상호가
# 아니다(`정기휴무`·`무한리필`·`영수증 리뷰 제공`·`백궁지엔느주차전용빌딩`). 5,000건 전수
# 검증에서 표지 줄 오답 984건의 큰 몫이 이 말들로 끝나는 문장·건물·메뉴 줄이었다.
NAME_JUNK_TAILS = (
    # 운영·안내
    "휴무", "무휴", "영업", "예약", "주차", "문의", "안내", "가능", "불가", "필수", "제공",
    "증정", "할인", "리필", "서비스", "이벤트", "쿠폰", "무료", "포장", "배달", "단체",
    "웨이팅", "인원", "가격", "메뉴", "결제", "현금", "카드", "이용", "입장", "방문", "오픈",
    "런칭", "협업", "내역", "계정", "유의사항", "주의사항", "참가신청", "공지", "신규", "리뉴얼",
    # 홍보·이벤트
    "참여", "방법", "모집", "신청", "응모", "당첨", "당첨자", "발표", "경품", "체험단",
    "맛있", "맛집", "맛스타", "추천", "모음", "정리", "꿀팁", "주의", "소개", "정보", "후기",
    "리뷰", "협찬", "광고", "공유", "저장", "팔로우", "구독", "댓글", "태그", "친구", "사람",
    "같이", "이용권", "한정", "요일", "매주", "위치", "소식", "매거진", "뉴스", "방송", "채널",
    "블로그", "스토리", "동반", "나들이", "데이트", "여행", "분위기", "감성", "맛도",
    # 문장 꼬리(서술어)
    "하는", "되는", "즐기는", "먹는", "가는", "보는", "다면", "반마리", "한마리", "반반",
    # 건물·주소
    "빌딩", "프라자", "플라자", "타워", "아파트", "상가", "오피스텔", "맨션", "백화점", "몰",
    "마트", "주차장", "지층", "시장",
    # 이용권·시간·목록 안내
    "사용기간",
    "사용",
    "기간",
    "있음",
    "없음",
    "가능",
    "불가",
    "인스타",
    "운영시간",
    "영업시간",
    "브레이크타임",
    "라스트오더",
    "정기휴일",
    "휴무일",
    "단체석",
    "인원",
    "수용",
    # 식사 조건·시간대 표기(`평일점심(고기무제한80분)`·`주말 디너`)
    "점심",
    "저녁",
    "디너",
    "런치",
    "평일",
    "주말",
    "공휴일",
    "모듬",
)
# 앞뒤가 붙어 통째로 오는 홍보성 표기(토큰 전체가 이 말일 때만 버린다).
NAME_JUNK_EXACT = {"내돈내산", "내돈내산맛집", "먹킷", "협찬", "광고", "이벤트", "당첨자발표"}
# 줄 전체가 위치 설명일 때만(`📍좌측`) 상호가 아니다. 이름 안에 섞인 같은 말(`골목 안쪽 해삼멍게말미잘`)은
# 이름을 살린다.
NAME_JUNK_WHOLE = frozenset({
    "좌측", "우측", "정면", "안쪽", "바깥", "입구", "출구", "계단", "엘리베이터", "화장실",
})
# `~2026년 5월 25일 까지`·`오늘부터` 같은 기간 표기.
NAME_JUNK_DATE = re.compile(r"\d{4}\s*년|\d{1,2}\s*월\s*\d{1,2}\s*일|(?:까지|부터)\s*[!~.]*$")
# `3만원 - 3팀`·`평일점심 ₩25,9000`·`12명까지` 처럼 가격·인원·이용권 줄.
# `3만원`은 `\d[\d,]*원`에 걸리지 않아(만원) 상호로 올라오던 자리다(10,000건 표지 오답).
NAME_JUNK_PRICE = re.compile(
    r"₩|\d[\d,]*\s*원|\d+\s*만\s*원|\d+\s*(?:팀|명|인분)|\d+\s*시간\s*(?:제한|이용)"
    # `무드의 크리스마스 48,000`처럼 쉼표로 자릿수를 끊은 숫자도 값이다(메뉴·가격 줄).
    r"|\d{1,3}(?:,\d{3})+"
)
# `101동1층 101`·`B1F`·`번길 22` 같은 건물·층 표기.
# `5호점`·`3호점`은 지점 이름이지 호실(`202호`)이 아니다.
NAME_JUNK_PLACE_UNIT = re.compile(r"\d+\s*동|\d+\s*층|\d+\s*호(?!\s*점)|^[A-Za-z]?\d{1,2}\s*F$|^번길")


INTRO_WORDS = (
    "오늘", "요즘", "이번", "어제", "주말", "다녀", "방문", "소개", "추천", "새로", "신상",
    "여기", "이곳", "저기", "근처", "주변", "갔다", "왔어", "가봤", "먹고", "꿀팁",
)


# 100건 전수 테스트(2026-12-13)에서 이름 오류 25건이 나온 자리: 표지 줄·라벨에서
# 주소 조각·역출구·메뉴 가격·안내 문구·계정 핸들이 상호로 올라왔다. 후보 단계에서 거른다.
NAME_NOISE_PATTERNS = (
    re.compile(r"@"),                                    # 계정 핸들(@beekend.seoul)
    re.compile(r"\S{1,9}역\s*\d{1,2}\s*번?\s*출구?"),      # 삼각지역 1번출구
    re.compile(r"출구$"),
    re.compile(r"^(?:지하\s*)?\d{1,3}\s*층$|^[Bb]?\s*\d{1,4}\s*호$"),  # 204호 · 1.5층 · B04호
    re.compile(r"\d\s*호(?:\s*,\s*\d+\s*호)+"),            # 107호, 108호, 109호
    re.compile(r"\d{2,4}-\d{3,4}-\d{4}"),                 # 0507-1331-8789
    re.compile(r"^[A-Z]?\d[\d\s-]*$"),                   # 숫자만
    re.compile(r"\d+\.\d+"),                             # 생망고빙수 29.9
    re.compile(r"\+"),                                    # 치즈카츠+등심카츠
    re.compile(r"^(?:영상|사진|본문|캡션)\s*속"),             # 영상 속 메뉴
    re.compile(r"(?:^|\s)(?:안내|가게정보|메뉴판|전화번호|영업시간|주차|예약)\s*[▼▽↓]?$"),
    re.compile(r"단일메뉴|메뉴판|전화번호"),
    re.compile(r"이벤트|무료|리뷰\s*작성|셀프바|팔로우|구독|쿠폰|협찬|광고"),
    re.compile(r"^\d+\s*(?:년|개월|년째)\s*(?:경력|차)"),   # 14년 경력 쉐프의…
    re.compile(r"^(?:지상|지하|옥상|루프탑|본관|신관|건물)\s*\d*\s*층?$"),
    re.compile(r"^(?:예약|주차|포장|배달|단체|웨이팅|발렛)\s*(?:가능|불가|전용|서비스)?$"),
    re.compile(r"^(?:일반)?상가동|상가\s*\d*동"),
)


# 행정구역 이름 한 조각(시·도, 시·군·구, 읍·면·동).
_ADMIN_AREA = re.compile(
    r"(?:(?:서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충북|충남|전북|전남|경북|경남|제주)(?:특별시|광역시|특별자치시|특별자치도|도|시)?|[가-힣]{1,10}(?:시|군|구|읍|면|동|리|가))"
)
# 여러 낱말 이름에서 쓰는 행정구역 조각. `리`·`가`는 상호 끝에도 흔해(`만찬코다리`) 뺀다.
_ADMIN_AREA_NO_RI = re.compile(
    r"(?:(?:서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충북|충남|전북|전남|경북|경남|제주)"
    r"(?:특별시|광역시|특별자치시|특별자치도|도|시)?|[가-힣]{1,10}(?:시|군|구|읍|면|동))"
)


def _pure_region_name(name: str) -> bool:
    """`전남 구례군 산동면`·`부산 해운대구`처럼 행정구역 이름만 있는 값인가.

    주소만 적은 `위치:` 줄이 상호로 올라오던 자리다(실서버 100건 #25).
    """
    tokens = [token for token in (name or "").split() if token]
    if len(tokens) == 1:
        # `정자동`·`상무지구`처럼 행정구역 꼬리만 붙은 짧은 한 낱말도 동네 이름이다.
        # `오뜨르베이커리`·`스토리`처럼 `리`로 끝나는 상호가 많아 `리`는 보지 않는다.
        return bool(re.fullmatch(r"[가-힣]{2,4}(?:동|읍|면|지구)", tokens[0]))
    # 여러 낱말일 때 `리`·`가` 꼬리는 행정구역으로 보지 않는다 — `만찬코다리`·`광주1가`
    # 처럼 상호가 `리`로 끝나면 `봉선동 만찬코다리` 같은 정상 이름이 통째로 버려졌다.
    return len(tokens) >= 2 and all(
        token in AREA_NAME_TOKENS or _known_region(token) or bool(_ADMIN_AREA_NO_RI.fullmatch(token))
        for token in tokens
    )


# `광산구 월곡동 510-1`에서 주소를 떼고 남은 `광산구`·`월곡동` 같은 행정구역 한 낱말.
# 시·도 접두가 붙은 `광주 광산구`는 `_pure_region_name`이 본다(표지 오답에서 19건).


def _region_token_only(name: str) -> bool:
    """한 낱말이 시·군·구·읍·면·동 이름뿐인가(`광산구`·`월곡동`·`강서구`·`고양시`).

    `동명동`·`성수동` 같은 동네 이름은 상호가 아니다. 다만 상호 끝에도 흔히 붙는
    `집`·`점`·`리`는 보지 않고(`백반집`·`상무지구점`·`고사리`), `민속손국시`처럼 `시`로
    끝나는 상호가 많아 `시`는 시·도 목록에 있는 말로 시작할 때 아니면 보지 않는다.
    `봉동`처럼 앞이 한 글자인 이름도 상호다.
    """
    text = re.sub(r"\s+", "", name or "")
    if not 2 <= len(text) <= 6:
        return False
    if text.endswith(("집", "점", "리")):
        return False
    if re.fullmatch(r"[가-힣]{2,4}(?:읍|면|구|군)", text):
        # 가구점 상호(`리브로가구`)는 행정구역(`광산구`) 꼴이어도 지역 이름이 아니다(2026-12-25).
        if text.endswith("가구") and len(text) >= 4:
            return False
        # `독구`·`모구`처럼 짧은 상호도 `구`로 끝난다. 사전에 있는 지역 이름만 지역으로 본다.
        return len(text) >= 3 or text in AREA_NAME_TOKENS or bool(_known_region(text))
    return bool(re.fullmatch(r"[가-힣]{2,4}시", text)) and text[:-1] in AREA_NAME_TOKENS


# 상호와 구별해야 하는 행정구역·동네 이름. `동`·`구`·`시` 접미사 없이도 지역 이름으로만
# 쓰이는 말들이다(`📍첨단 오리전골 맛집!`의 `첨단`·`#군자`·`#담양`). 상호가 이 이름 하나뿐이면
# 가게명이 아니라 위치다. 10,000건에서 이 이름이 상호로 채택된 141건이 모두 오답이었다.
AREA_NAME_TOKENS = frozenset("""
담양 곡성 구례 고흥 보성 화순 장흥 강진 해남 영암 무안 함평 영광 장성 완도 진도 신안 나주 순천 여수 목포 광양
김해 양산 진주 사천 거제 통영 밀양 창원 의령 함안 창녕 고성 남해 하동 산청 함양 거창 합천
김천 안동 구미 경주 포항 영주 상주 문경 경산 칠곡 성주 고령 군위 의성 청송 영양 영덕 청도 봉화 울진 울릉
공주 논산 서산 당진 아산 천안 보령 부여 서천 청양 홍성 예산 태안 제천 충주 단양 청주 보은 옥천 영동 진천 괴산 음성 증평
군산 익산 정읍 남원 김제 완주 진안 무주 장수 임실 순창 고창 부안
춘천 원주 강릉 동해 태백 속초 삼척 홍천 횡성 영월 평창 정선 철원 화천 양구 인제 양양
수원 성남 의정부 안양 부천 광명 평택 동두천 안산 고양 과천 구리 남양주 오산 시흥 군포 의왕 하남 용인 파주 이천 안성 김포 화성 양주 포천 여주 연천 가평 양평 강화 옹진
동구 서구 남구 북구 중구
서귀포 군자 서현 수내 미금 모란 정자 죽전 보정 판교 야탑 이매 신용산 마린시티 남포동 서면 광안 해운대
센텀 전포 연산 수영 사직 대연 화명 벡스코 첨단 수완지구 상무지구 충장로 임동 금남로 유성 둔산 월평 궁동 봉명동 노은
양림동 효자동 봉선동 수완동 운암동 두암동 오치동 매곡동 일곡동 문흥동 건국동 삼각동 양산동 동림동 우산동
풍암동 주월동 진월동 송정동 하남동 하월곡 월곡동
수완 상무 봉선 운암 치평 동명 양림 진월 풍암 일곡 매곡 두암 오치 문흥 신창 하남 송정
""".split())
# 동네 이름에 붙는 위치 꼬리(`전대후문`·`상무지구 일대`·`사직공원 입구`).
_AREA_TAIL = re.compile(r"(?:후문|정문|일대|입구|사거리)$")


def _name_noise(name: str) -> str | None:
    """상호가 아닌 줄을 가려내는 사유. 없으면 None.

    토큰 끝에 안내·홍보·건물 말이 붙은 줄(`정기휴무`·`같이 갈 사람 태그해서 댓글`·
    `MS프라자`)은 상호가 아니다. 한 글자 조각이 이름 안에서 우연히 겹치는 것을 막으려고
    앞이 아니라 **끝**을 본다(`공유니동해`의 `공유`는 상호 일부다).
    """
    text = (name or "").strip()
    if not text:
        return "empty"
    if NAME_JUNK_DATE.search(text):
        return "period"
    if NAME_JUNK_PRICE.search(text):
        return "price"
    if NAME_JUNK_PLACE_UNIT.search(text):
        return "address"
    # 숫자·기호만 있는 값(`‑7`·`101`).
    if not re.search(r"[A-Za-z가-힣]", text):
        return "junk_word"
    # 한 글자 토큰만 늘어선 줄(`주 소`·`매 장`)은 주소·라벨 조각이다.
    if len(text.split()) > 1 and all(len(token) == 1 for token in text.split()):
        return "junk_word"
    # `B동`·`A2동`처럼 영문 동 표기만 남은 값(`봉동` 같은 상호는 건드리지 않는다).
    if re.fullmatch(r"[A-Za-z]\d{0,2}동", text):
        return "address"
    # `주소`·`위치`·`메뉴`처럼 라벨만 남은 값.
    if text in MARKER_BODY_STOPWORDS:
        return "label"
    if text in NAME_JUNK_WHOLE:
        return "junk_word"
    # `B1, 엘리베이터 우측`처럼 위치 설명으로 **끝나는** 줄은 상호가 아니다.
    if " " in text and text.split()[-1].strip(",.") in NAME_JUNK_WHOLE:
        return "junk_word"
    # `가까운 매장 검색`·`매장 안내`처럼 안내문만 남은 값.
    if "검색" in text or re.search(r"매장\s*(?:검색|안내|정보)$", text):
        return "junk_word"
    # `S101, S102호`·`A동 201`처럼 영문+숫자 호실 조각만 남은 값.
    if re.fullmatch(r"(?:[A-Za-z]\s*\d{1,4}\s*[,·/]?\s*)+", text):
        return "address"
    # `광주본점`·`수완본점`·`봉선점`처럼 상호 없이 지점·지역만 남은 값.
    if _branch_fragment(text) or _branch_only(text):
        return "branch"
    # `길 11`·`번길 22`처럼 도로명 꼬리만 남은 값.
    if re.fullmatch(r"(?:길|번길|대로|로)\s*\d+(?:-\d+)?", text):
        return "address"
    # `맛있음`·`맛있다`처럼 음식 칭찬으로 **끝나는** 줄은 문장이지 상호가 아니다.
    # `더맛있는족발보쌈`처럼 상호 안에 들어간 `맛있는`은 건드리지 않는다.
    if re.search(r"맛있(?:음|다|어|네|고|는|던)\s*[!~.😋🤤]*$", text):
        return "junk_word"
    # `전남 구례군 산동면`처럼 행정구역 이름만 늘어선 값(상호가 아니다).
    if _pure_region_name(text) or _region_token_only(text):
        return "region"
    # `첨단`·`담양`·`군자`처럼 시·군·구·동 접미사 없이 쓰는 지역 이름 하나뿐인 값.
    if " " not in text and (text in AREA_NAME_TOKENS or (len(text) <= 5 and _AREA_TAIL.search(text))):
        return "region"
    tokens = text.split()
    if len(tokens) > 1 and all(_area_token(token) for token in tokens):
        return "region"
    # `광주 북구 일대`·`동명동 근처`처럼 지역 + 위치 꼬리만 있는 값.
    if len(tokens) > 1 and _AREA_TAIL.search(tokens[-1]) and all(_area_token(token) for token in tokens[:-1]):
        return "region"
    for token in text.split():
        # `맛집!`·`인스타`처럼 구두점이 붙은 꼬리도 같은 말로 본다.
        bare = token.strip("~!‼?.,;:…'\"()[]{}·•*→➡★☆♥")
        if not bare:
            continue
        if bare in NAME_JUNK_EXACT:
            return "junk_word"
        for tail in NAME_JUNK_TAILS:
            if bare == tail or bare.endswith(tail):
                return "junk_word"
        # 조사가 붙은 말(`실내 분위기에`·`오늘은`)도 같은 안내·문장 꼬리로 본다.
        core = _strip_particle(bare)
        if core != bare:
            for tail in NAME_JUNK_TAILS:
                if core == tail or core.endswith(tail):
                    return "junk_word"
    return None


# 상호 뒤에 붙는 조사. 상호 자체가 이 글자로 끝나는 경우는 드물어 꼬리 판정에만 쓴다.
_PARTICLES = ("에서", "부터", "까지", "처럼", "보다", "으로", "에게", "에는", "에도", "에", "은", "는", "이", "가", "을", "를", "의", "로", "와", "과", "도", "만")


def _strip_particle(token: str) -> str:
    """`분위기에`→`분위기`, `오늘은`→`오늘`. 세 글자 이상일 때만 조사를 뗀다."""
    value = (token or "").strip()
    if len(value) < 3:
        return value
    for particle in _PARTICLES:
        if value.endswith(particle) and len(value) - len(particle) >= 2:
            return value[: -len(particle)]
    return value


def _branch_fragment(name: str) -> bool:
    """`2호점`·`용산점`처럼 상호 없이 지점 이름만 남은 조각인가."""
    if re.fullmatch(r"\d+\s*(?:호|차)?\s*점", name):
        return True
    return len(name) <= 5 and name.endswith("점") and bool(_known_region(name[:-1]))


def _area_token(value: str) -> bool:
    """한 토큰이 지역 이름인가(`광주`·`서면`·`광산구`·`첨단`)."""
    text = (value or "").strip()
    if not text:
        return False
    return bool(
        text in AREA_NAME_TOKENS or _known_region(text) or _region_token_only(text)
        or _pure_region_name(text) or re.fullmatch(_SIDO, text)
    )


def _branch_only(name: str) -> bool:
    """상호 없이 지점·지역 이름만 남은 값인가(`광주본점`·`수완본점`·`서면 봉선점`).

    `쇼쿠지 서면점`처럼 상호가 앞에 있으면 상호다 — 마지막 토큰의 `~점`을 뗀 이름만
    지역이고 그 앞이 모두 지역일 때만 지점 표기로 본다.
    """
    tokens = [token for token in (name or "").split() if token]
    if not tokens:
        return False
    match = re.fullmatch(r"(.{1,6}?)(?:본|지|호)?점", tokens[-1])
    if not match:
        return False
    base = match.group(1)
    head = tokens[:-1]
    if base in {"본", "지", "호"}:
        # `본점`·`지점` 하나뿐일 때만 지점 표기다(`모모스커피 본점`은 상호다).
        return not head
    if not _branch_only_head(head):
        return False
    if _area_token(base) or _known_region(f"{base}동") or _known_region(f"{base}읍"):
        return True
    return False


def _branch_only_head(tokens: list[str]) -> bool:
    """지점 이름 앞부분이 비었거나 모두 지역 이름인가.

    앞부분은 엄격하게 본다 — `미쁘동 연남본점`처럼 동네 이름처럼 생긴 상호
    (`미쁘동`·`연하동`)가 앞에 있으면 상호가 있는 이름이다.
    """
    return not tokens or all(
        token in AREA_NAME_TOKENS or _known_region(token) or re.fullmatch(_SIDO, token)
        or _region_token_only(token)
        for token in tokens
    )


def _generic_name_only(line: str) -> bool:
    """업종 단어만 남은 후보인가. `성수 맛집`은 아니고 `모퉁이 카페`는 상호다."""
    words = (line or "").split()
    if not words:
        return False
    # `맛집은`·`카페도`처럼 조사가 붙은 말도 업종 단어로 본다.
    last = re.sub(r"(?:은|는|이|가|을|를|도|만|에|의|로|와|과|랑|하고|입니다)$", "", words[-1])
    if last not in GENERIC_NAME_WORDS:
        return False
    head = " ".join(words[:-1])
    if not head:
        return True
    if _known_region(head) or _looks_like_intro(head):
        return True
    return all(word in GENERIC_NAME_WORDS for word in words[:-1])


# 표지 한 줄에 상호와 다른 말을 구분선으로 붙여 쓴 표기: `느린커리 • 강릉시내 골목속 커리`.
NAME_SEPARATOR = re.compile(r"\s*(?:[/·•|–—]|ㅣ)\s*")


def _landmark_only(value: str) -> bool:
    """`수내역`·`삼각지역 1번출구`처럼 지하철역 이름만 있는 값(상호가 아니다)."""
    return bool(re.fullmatch(r"[가-힣A-Za-z0-9]{1,10}역(?:\s*\d{1,2}\s*번?\s*출구?)?", (value or "").strip()))


# 이름 앞뒤에 붙어 오는 건물·이벤트 표기.
LEAD_FLOOR_PATTERN = re.compile(r"^(?:(?:지하|[Bb]|지)\s*)?\d{1,2}(?:\s*~\s*\d{1,2})?\s*층\s+")
LEAD_ROOM_PATTERN = re.compile(r"^[Bb]?\d{1,4}\s*호\s+")
EVENT_TAIL_PATTERN = re.compile(r"\s*(?:\d[\d,]*\s*(?:만\s*)?원|\d+\s*[*x×X]\s*\d+\s*(?:팀|명)|\d+\s*(?:팀|명|인분)|₩)")


def _first_name_segment(value: str) -> str:
    """구분선으로 이어진 줄에서 첫 상호다운 조각. `보영만두 북문본점 – 수원` → 앞 조각."""
    for segment in NAME_SEPARATOR.split(value):
        name = _valid_name(segment)
        # `수내역ㅣ베테랑`·`야탑역ㅣ모노끼`처럼 역 이름을 앞에 붙인 줄은 뒤 조각이 상호다.
        if name and len(name) >= 2 and not _name_noise(name) and not _landmark_only(name):
            return name
    return value


def _strip_lead_unit(value: str) -> str:
    """이름 앞에 붙은 층·호 표기를 뗀다(`1~3층 몽하스`→`몽하스`, `지1층 산리지`→`산리지`).

    `1~3층`·`B122호`가 앞에 있으면 이름 전체가 건물 표기로 보여 이름을 놓쳤다.
    """
    text = value
    for pattern in (LEAD_FLOOR_PATTERN, LEAD_ROOM_PATTERN):
        text = pattern.sub("", text, count=2).strip(" -·,")
    return text


def _strip_event_tail(value: str) -> str:
    """이름 뒤에 붙은 가격·이벤트 표기를 뗀다(`도쿄브릿지 3만원*2팀`→`도쿄브릿지`).

    상호 뒤에 경품·가격을 붙여 쓴 괄호·머리줄이 통째로 이름이 되던 자리다.
    """
    cut = EVENT_TAIL_PATTERN.split(value)[0].strip(" -·,*")
    return cut or value


def _plausible_name(candidate: str | None, *, max_words: int | None = None) -> str | None:
    """표지·라벨에서 뽑은 후보를 상호로 쓸 수 있는지 한 번 더 거른다.

    주소 조각·역출구·메뉴·안내 문구·핸들은 상호가 아니다(100건 전수 테스트 25건).
    구분선으로 이어진 긴 줄은 첫 조각을 쓴다(`느린커리 • 강릉시내 골목속 커리`).
    `max_words`를 주면 그보다 긴 줄은 이름이 아니라 설명문으로 보고 버린다 — 표지·첫 줄·
    괄호처럼 문장이 오는 자리에만 건다(5,000건: 표지에서 네 낱말 이상은 35건 사용 가능 /
    155건 오답). 라벨(`상호명:`)은 작성자가 직접 적은 자리라 길어도 그대로 둔다.
    """
    name = _valid_name(_strip_event_tail(_strip_lead_unit(candidate or "")))
    if not name:
        return None
    # `동명동 “송경솥밥”`·`[성수] '어니언'`처럼 지역 표기 뒤 따옴표로 감싼 상호.
    # 다만 `성시경의 ‘먹을텐데’에도`처럼 관형격 조사 뒤에 온 인용은 상호가 아니다.
    quoted = re.search(r"[“”\"'‘’]([^“”\"'‘’]{2,24})[“”\"'‘’]", name)
    quoted_name = _valid_name(quoted.group(1)) if quoted else None
    if quoted_name and quoted_name != name:
        before = _squash(name[: quoted.start()])
        if not (before.endswith("의") and len(before) >= 3):
            name = quoted_name
    if NAME_SEPARATOR.search(name) or (max_words is not None and len(name.split()) > max_words):
        name = _first_name_segment(name)
    if max_words is not None and len(name.split()) > max_words:
        return None
    if _name_noise(name):
        return None
    if any(pattern.search(name) for pattern in NAME_NOISE_PATTERNS):
        return None
    if _branch_fragment(name) or _looks_like_sentence(name) or _generic_name_only(name):
        return None
    return name


# 라벨(`위치:`·`매장:`) 뒤에 상호와 주소가 같이 오는 줄: `위치 : 왓에버타코 (서울 마포구 …)`
PLACE_LABEL_PATTERN = re.compile(
    r"^[^\w\n]{0,4}\s*(?:위치|주소|매장|가게|장소|상호명|오시는\s*길|찾아오시는\s*길)\s*[:：]\s*(.+)$",
    re.M,
)
# 줄 끝에 붙은 층·호·동 표기. 상호 뒤에 붙어 온 주소 조각을 떼어 낸다.
ADDRESS_TAIL_PATTERN = re.compile(
    r"\s*(?:[-–—·,/]\s*)?(?:(?:지하\s*)?\d{1,3}\s*층|[Bb]\s*\d{1,2}(?:\s*호)?|\d{1,4}\s*호|일반상가동|\d{1,2}\s*동)\s*[,·]?\s*$"
)
PIN_HASHTAG_PATTERN = re.compile(
    r"^(?P<prefix>[^\n]{0,14}?)\s*[📍📌🏠⭐🔎]\s*#(?P<tag>[0-9A-Za-z가-힣_]{2,22})",
    re.M,
)
ADDRESS_HEAD_PATTERN = re.compile(r"^(?:(?:지하\s*)?\d{1,3}\s*층|[Bb]\s*\d{1,2}(?:\s*호)?|\d{1,4}\s*호)\s+")


def _strip_address_tail(text: str) -> str:
    """`소금고 - 일반상가동 1층` → `소금고`, `1층 준식당` → `준식당`."""
    value = text or ""
    for _ in range(3):
        stripped = ADDRESS_TAIL_PATTERN.sub("", value).strip()
        if stripped == value:
            break
        value = stripped
    for _ in range(2):
        stripped = ADDRESS_HEAD_PATTERN.sub("", value).strip()
        if stripped == value:
            break
        value = stripped
    return value


def _region_like(value: str | None) -> bool:
    """`인천서구`·`당하동`처럼 행정구역 이름만 늘어선 값인가(상호가 아니다)."""
    text = re.sub(r"[\s_\-]", "", value or "")
    if not text:
        return False
    return bool(BRACKET_REGION_ONLY.fullmatch(text))


# 지역 이름을 떼고 남은 말이 흔한 업종·일반어뿐인 해시태그는 상호가 아니다
# (`#광주밥집`·`#부산고기집`·`#광주꽃집`·`#부산노포`). 10,000건에서 이 조각이 이름이 된
# 1,020건(오답의 33%)을 걷어내기 위한 목록이다. `#광주보쌈`처럼 실제 상호로 쓰는 말은 넣지 않는다.
GENERIC_HASHTAG_TAILS = frozenset({
    "밥집", "고기집", "술집", "횟집", "꽃집", "중국집", "맛집", "카페", "노포", "뷔페", "야장",
    "포차", "디저트", "베이커리", "브런치", "분식", "노래방", "사우나", "모임", "선물", "크리스마스",
})
# 해시태그 앞뒤에 붙는 시·도·시·군·동네 이름.
REGION_STRIP_TOKENS = tuple(
    sorted(
        {
            "서울",
            "부산",
            "대구",
            "인천",
            "광주",
            "대전",
            "울산",
            "세종",
            "경기",
            "강원",
            "충북",
            "충남",
            "전북",
            "전남",
            "경북",
            "경남",
            "제주",
            *AREA_NAME_TOKENS,
        },
        key=len,
        reverse=True,
    )
)


# 해시태그 끝에 붙는 시각·상황 말(`#bd버거성수역점심저녁`). HASHTAG_NOISE_WORDS와 함께 본다.
HASHTAG_TAIL_WORDS = tuple(
    sorted(
        {*HASHTAG_NOISE_WORDS, "점심", "저녁", "런치", "디너", "브런치", "야식", "핫플", "데이트"},
        key=len,
        reverse=True,
    )
)
# 동네 이름 뒤에 오는 역·거리 이름(`성수역`, `연무장길`). 동네 이름 뒤에서만 본다.
HASHTAG_STREET_TAIL = re.compile(r"^[가-힣]{0,7}(?:번길|번지|거리|대로|길|로|역|동|가|읍|면|리)")


# 해시태그 꼬리에서 뗄 지역 이름 — 시·도·시·군과 상권 사전의 동네 이름(`성수`·`이문`·`서면`).
HASHTAG_TAIL_REGIONS = tuple(
    sorted(
        {
            *REGION_STRIP_TOKENS,
            *geocode.ALIASES,
            *(name.replace(" ", "") for name in geocode.DISTRICT_NAMES),
            *(name.split()[-1] for name in geocode.DISTRICT_NAMES),
            *(name.split()[-1].removesuffix("동") for name in geocode.DISTRICT_NAMES),
        },
        key=len,
        reverse=True,
    )
)


def _is_hashtag_tail(text: str, *, need_noise: bool = False, need_area: bool = False) -> bool:
    """상호 뒤에 붙은 해시태그 꼬리가 동네·거리·불용어뿐인가.

    `need_noise=True`면 꼬리에 맛집·점심 같은 **불용어가 하나는 있어야** 인정한다. 동네
    이름만 붙은 태그(`#대연동신통영`)는 가게 이름의 일부일 수 있어 그대로 둔다.
    `need_area=True`면 동네·거리 이름이 하나는 있어야 한다(`#가성비맛집` 같은 태그의
    `가성비`가 상호가 되지 않게).
    """
    rest = text
    after_area = False
    used_noise = False
    used_area = False
    while rest:
        if after_area:
            match = HASHTAG_STREET_TAIL.match(rest)
            if match:
                rest = rest[match.end():]
                after_area = False
                used_area = True
                continue
        for word in HASHTAG_TAIL_WORDS:
            if rest.startswith(word):
                rest = rest[len(word):]
                after_area = False
                used_noise = True
                break
        else:
            for region in HASHTAG_TAIL_REGIONS:
                if len(region) >= 2 and rest.startswith(region):
                    rest = rest[len(region):]
                    after_area = True
                    used_area = True
                    break
            else:
                return False
    if need_noise and not used_noise:
        return False
    return used_area or not need_area


def _strip_hashtag_tail(tag: str, *, need_noise: bool = False, need_area: bool = False) -> str:
    """해시태그 뒤에 붙은 동네·불용어를 떼어 낸 순수 상호.

    작성자가 상호와 동네·상황 말을 붙여 쓴 태그(`#bd버거성수역점심저녁`·`#성심당대전역맛집`)는
    통째로는 가게 이름이 아니어서 네이버에서 0건이 된다(2026-12-14 실서버). 떼어 낼 것이
    없으면 태그 그대로 돌려준다.
    """
    text = re.sub(r"\s+", "", tag or "")
    for size in range(2, len(text)):
        if _is_hashtag_tail(text[size:], need_noise=need_noise, need_area=need_area):
            return text[:size]
    return tag


def _hashtag_fragment(name: str) -> bool:
    """해시태그 하나가 상호가 아니라 지역·업종·일반어 조각인가."""
    text = re.sub(r"\s+", "", name or "")
    if len(text) < 2:
        return True
    if _area_token(text) or _pure_region_name(text) or _landmark_only(text):
        return True
    if text in GENERIC_HASHTAG_TAILS:
        return True
    rest = text
    for _ in range(3):
        before = rest
        for region in REGION_STRIP_TOKENS:
            if len(rest) > len(region) and rest.startswith(region):
                rest = rest[len(region):]
                break
            if len(rest) > len(region) and rest.endswith(region):
                rest = rest[:-len(region)]
                break
        if rest == before:
            break
    return rest != text and (rest in GENERIC_HASHTAG_TAILS or rest in GENERIC_NAME_WORDS)


def _tag_candidate(tag: str | None) -> str | None:
    """`#필앳홈스테이크하우스` 같은 해시태그 하나를 상호 후보로 볼 수 있는지."""
    if not tag:
        return None
    if "_" in tag and _series_tag(tag):
        return None
    token = tag.replace("_", "").strip()
    if not 2 <= len(token) <= 22 or " " in token:
        return None
    if any(word in token for word in HASHTAG_NOISE_WORDS) or any(word in token for word in GENERIC_NAME_WORDS):
        return None
    if _known_region(token) or _region_like(token) or _hashtag_fragment(token):
        return None
    return _plausible_name(token)


def _split_tag_name_area(tag: str) -> tuple[str, str] | None:
    """`#땀땀서면`·`#카페온화연남`처럼 **상호+동네만** 붙은 해시태그를 (상호, 동네)로 가른다.

    작성자가 상호 뒤에 동네를 붙여 쓴 태그는 통째로는 지역 표기로 보여 이름이
    `이름 미확인`이 된다(직전 검증 §6-1). 꼬리 동네만 떼어 상호를 살리고, 동네는
    `_place_hints`가 같은 태그에서 지점 힌트로 가져간다.

    아무 태그나 가르지 않는다.
    - 태그 자체가 이미 상호면 여기까지 오지 않는다(`#성수족발`·`#제주은희네해장국`).
    - 동네가 **꼬리에** 있을 때만 가른다. `#성수동카페`·`#연남맛집`처럼 앞에 있거나
      동네만 남는 태그는 상호가 없다.
    - 남는 앞부분이 지역·일반어·안내문이면 가르지 않는다(`#맛집서면`·`#카페연남`).
    """
    text = re.sub(r"\s+", "", tag or "")
    if not 4 <= len(text) <= 16:
        return None
    # 태그 자체가 이미 상호로 쓰이면 가르지 않는다(`#노티드한남`·`#성수족발`).
    if _tag_candidate(text):
        return None
    for cut in range(len(text) - 2, 1, -1):
        area, head = text[cut:], text[:cut]
        hint = _curated_area_hint(area)
        if not hint or len(head) < 2:
            continue
        # 앞부분이 상호다운지: 지역·일반어·안내문이면 안 된다. `카페`·`베이커리`가 붙어
        # 있어도(`카페온화`) 뒤에 상호가 더 있으면 받는다 — 딱 그 낱말만 남으면 버린다.
        if head in HASHTAG_NOISE_WORDS or head in GENERIC_NAME_WORDS or head in GENERIC_HASHTAG_TAILS:
            continue
        if head in area_lexicon.NOT_AREA_WORDS:
            continue
        if _area_token(head) or _hashtag_fragment(head) or _branch_fragment(head):
            continue
        if _name_noise(head) or not re.search(r"[가-힣]", head) or _looks_like_sentence(head):
            continue
        name = _valid_name(head)
        if not name:
            continue
        return name, hint
    return None


def _series_tag(tag: str) -> bool:
    """계정·시리즈 태그인가(`#부산언니_울산`·`#공유니동해`처럼 지역 이름을 붙인 계정 태그).

    같은 글에서 `#부산언니_해운대`·`#부산언니_지역명`처럼 앞머리를 공유하면 상호가 아니라
    계정 이름이다(실서버 신규 100건 32·95가 이 태그를 가게명으로 썼다).
    """
    if "_" in (tag or ""):
        head, _, tail = (tag or "").partition("_")
        if tail and _area_token(tail) and len(head) >= 2:
            return True
    return False


def _first_tag_name(line: str) -> str | None:
    """한 줄 안의 `#상호` 중 상호다운 첫 토큰."""
    tags = [match.group(1) for match in HASHTAG_PATTERN.finditer(line or "")]
    heads: dict[str, int] = {}
    for tag in tags:
        head = tag.split("_")[0]
        heads[head] = heads.get(head, 0) + 1
    for tag in tags:
        # `#부산언니_울산`·`#부산언니_지역명`처럼 같은 앞머리를 공유하는 태그는 계정 시리즈다.
        if "_" in tag and (heads.get(tag.split("_")[0], 0) >= 2 or _series_tag(tag)):
            continue
        name = _tag_candidate(tag)
        if name:
            return name
    return None


def _name_from_pin_tag(text: str) -> tuple[str | None, str | None]:
    """`건대📍#우규`처럼 줄 가운데 표지 뒤에 해시태그로 상호를 적은 표기."""
    for match in PIN_HASHTAG_PATTERN.finditer(text or ""):
        name = _tag_candidate(match.group("tag"))
        if not name:
            continue
        prefix = _squash(_clean_emoji(match.group("prefix")))
        region = None
        for district, _pos in geocode.find_districts(prefix):
            region = normalize_region(district)
            break
        return name, region
    return None, None


def _name_from_place_label(text: str) -> str | None:
    """`위치 : 왓에버타코 (서울 마포구 연희로1길 51 1층)`처럼 위치 라벨에 상호를 같이 쓴 줄.

    라벨 값에서 괄호·주소·층 표기를 걷어 내고 남은 글자가 상호다. 주소만 적힌
    라벨(`위치: 서울 마포구 …`)은 상호가 아니므로 None을 돌려준다.
    """
    for match in PLACE_LABEL_PATTERN.finditer(text or ""):
        value = (match.group(1) or "").strip()
        # 화살표 안내(`매장 → …`)·시간·전화 줄은 상호 줄이 아니다.
        if not value or re.match(r"^(?:→|->|◀|▶|⏰|🕰|☎|전화)", value):
            continue
        tag_name = _first_tag_name(value)
        head = re.split(r"[\(\[]", value, maxsplit=1)[0]
        head = _address_split(head)[0]
        head = _strip_address_tail(_squash(head)).strip(" -–—·,/→>")
        for district, _pos in geocode.find_districts(head):
            if head.startswith(district):
                head = head[len(district):].strip(" -·/|,")
                break
        name = _plausible_name(head) or tag_name
        if name:
            return name
    return None


def _name_from_headline_tag(text: str) -> str | None:
    """첫 줄이 문장이면 줄 끝에 붙은 `#상호`를 이름으로 본다.

    `미친 깍둑삼겹 땜에 연남동 다시 가야 됨; #숲길정육점` 처럼 작성자가 첫 줄에
    자기 가게 태그를 다는 경우가 있다(100건 전수 테스트 #26).
    """
    lines = [line for line in (text or "").splitlines() if line.strip()]
    for raw in lines[:2]:
        line = _squash(_clean_emoji(HASHTAG_PATTERN.sub(" ", raw)))
        if len(line.split()) < 3:
            continue
        tags = HASHTAG_PATTERN.findall(raw)
        if not tags:
            continue
        name = _tag_candidate(tags[-1])
        if name:
            return name
    return None


def _looks_like_intro(line: str) -> bool:
    """가게명이 아니라 소개하는 말뭉치: "오늘 다녀온 곳", "성수 팝업 다녀왔어요"."""
    text = (line or "").strip()
    return any(word in text for word in INTRO_WORDS)


# `@임동, 춘천호반닭갈비[내돈내산]`·`@화정동, 도야짬뽕 [댓글이벤트]`: 협찬 글이 첫 줄에
# 동네와 상호를 적는 표기. 앞의 `@동네`는 계정 핸들이 아니라 지역 표시다.
HANDLE_SHOP_HEADER = re.compile(r"^\s*@[A-Za-z0-9._가-힣]{1,20}\s*[,，]\s*(.+)$")


def _name_from_handle_header(text: str) -> tuple[str | None, str | None]:
    """`@동네, 상호` 머리줄에서 (상호, 지역).

    이 줄이 있는 글 142건 중 83건은 기대 상호가 첫 줄에 그대로 적혀 있는데도
    `@`가 섞인 줄이라 이름 후보에서 빠졌다(10,000건 오답 65건).
    """
    for raw_line in (text or "").splitlines()[:3]:
        match = HANDLE_SHOP_HEADER.match(_squash(raw_line))
        if not match:
            continue
        tail = re.sub(r"\[[^\]]*\]", " ", match.group(1))  # [내돈내산]·[댓글이벤트]
        tail = _squash(_clean_emoji(MENTION_PATTERN.sub(" ", tail)))
        region = None
        head, _sep, rest = tail.partition(" ")
        if rest and (_known_region(head) or _region_token_only(head)):
            region, tail = normalize_region(head), _squash(rest)
        name = _plausible_name(tail.split(" | ")[0].split("|")[0].split("/")[0], max_words=3)
        if name:
            return name, region
    return None, None


# 마커 줄이 가게명이 아니라 라벨인 경우(예: `📍 위치`).
MARKER_BODY_STOPWORDS = {
    "위치", "주소", "장소", "가게", "매장", "상호", "상호명", "업체명", "오시는길", "오시는 길",
    "영업시간", "영업", "메뉴", "지도", "링크", "정보", "소개", "참고", "여기", "이곳",
    "카페", "식당", "맛집", "디저트", "술집", "브런치", "베이커리",
}


def _marker_lines(text: str) -> list[tuple[int, int, str]]:
    """마커로 시작하는 줄을 (세기, 줄 번호, 본문)으로 모은다. 세기 0=핀, 1=번호 항목, 2=불릿.

    해시태그는 지우지 않는다. `📍#커피콩`·`📍망원동 #뉴욕베이글마켓`처럼 상호를
    해시태그로 적는 표기가 흔한데, 예전에는 태그를 지운 뒤 “네모”만 보고 이름을
    놓쳤다(100건 전수 테스트 #9·#20·#24·#39·#49·#54). 계정 핸들은 이름 후보에서 뺀다.

    세기를 나눈 이유: 여러 줄을 같은 무게로 보면 `✔ 식사`·`– 식후 커피`처럼 앞에 온
    체크리스트 줄이 아래 `📍마니마니조개구이`보다 먼저 이름이 됐다(10,000건·실서버
    100건). 핀 줄을 먼저, 번호 항목(❶·1️⃣ — 여러 곳 글에서 첫 가게)을 다음, 불릿을 마지막에 본다.
    """
    lines: list[tuple[int, int, str]] = []
    for index, raw_line in enumerate((text or "").splitlines()):
        line = _squash(raw_line)
        line = re.sub(r"^\d{1,2}:\d{2}(?::\d{2})?\s*", "", line)
        if not line:
            continue
        rank, body = 3, ""
        if PIN_MARKER_PATTERN.match(line):
            rank, body = 0, PIN_MARKER_PATTERN.sub("", line)
        elif NUMBER_MARKER_PATTERN.match(line):
            rank, body = 1, NUMBER_MARKER_PATTERN.sub("", line)
        elif LIST_MARKER_PATTERN.match(line):
            rank, body = 2, LIST_MARKER_PATTERN.sub("", line)
        elif EMOJI_PATTERN.match(line):
            # `🍜 원보`·`🤍 야끼니꾸 카나야`·`👉🏻 샤브올데이`처럼 이모지로 가게 줄을 여는 표기.
            # 표지·번호·불릿 다음의 마지막 후보로 둔다(이모지는 문장 줄에도 흔하다).
            stripped = _squash(EMOJI_PATTERN.sub("", line))
            rank, body = (3, stripped) if 0 < len(stripped) <= 40 else (3, "")
        if rank == 3 and not body:
            continue
        body = _squash(_clean_emoji(body))
        if body:
            lines.append((rank, index, body))
    lines.sort(key=lambda item: (item[0], item[1]))
    return lines


# 이모지로 시작하는 줄이 상호일 때의 모양. 문장·메뉴 설명을 걸러 낸다.
_EMOJI_VERB_TAIL = re.compile(
    r"(?:하는|되는|있는|없는|보는|먹는|가는|오는|는|한|된|던|임|함|음|세요|해요|입니다|합니다)$"
)


def _emoji_body_ok(name: str) -> bool:
    """이모지로 시작한 줄에서 뽑은 후보가 상호로 볼 만한가.

    `🍜 원보`·`🤍 야끼니꾸 카나야`는 받고, `🍓이렇게 예쁘데?`·`😳 눈내리는 시간` 같은
    문장·수식구는 버린다. 이모지 줄은 표지·번호·불릿이 없을 때만 쓰는 마지막 후보라
    확실한 모양일 때만 이름으로 삼는다.
    """
    tokens = (name or "").split()
    if not 1 <= len(tokens) <= 3:
        return False
    if _looks_like_sentence(name) or _looks_like_intro(name):
        return False
    if any(_EMOJI_VERB_TAIL.search(token) for token in tokens[:-1]):
        return False
    if len(tokens) >= 2 and _EMOJI_VERB_TAIL.search(tokens[0]):
        return False
    return True


def _marker_bodies(text: str) -> list[tuple[int, str]]:
    """마커로 시작하는 줄의 (세기, 본문)을 세기 순으로 모은다."""
    return [(rank, body) for rank, _index, body in _marker_lines(text)]


def _known_region(value: str | None) -> str | None:
    """상권 사전에 있는 지역만 정식명으로 돌려준다(`(2인)` 같은 괄호를 지역으로 오인하지 않게)."""
    if not value:
        return None
    normalized = normalize_region(value)
    if normalized and normalized in geocode.DISTRICTS:
        return normalized
    return None


def _name_after_address(text: str, address: str | None) -> str | None:
    """한 줄에서 주소 뒤에 붙은 상호(`📍전남 나주시 상야1길 21 킹덤프라자 b동 202호 재간댁삼겹살`).

    인스타 캡션은 `📍` 한 줄에 주소와 상호를 같이 쓰는 경우가 많다. 주소 뒤에
    건물·층·호 표기를 지나 남은 마지막 낱말들을 상호로 본다(10,000건 오답 278건이
    주소가 있는 줄에 기대 상호를 갖고 있었다).
    """
    if not address or not text:
        return None
    index = text.find(address)
    if index < 0:
        return None
    tail = _squash(text[index + len(address) :])
    # 주소 줄 끝에 붙은 마침표·따옴표·괄호는 상호가 아니다(`주소 : 광주 북구 … 1층 차즈카".`).
    # 남겨 두면 `_looks_like_sentence`가 문장으로 보고 이름을 버린다(10,000건 오답).
    tail = tail.strip(" \t-–—:·,;")
    for _ in range(2):
        tail = tail.strip(" \t")
        if tail and tail[-1] in "\"'“”‘’.,;:)]}>»":
            tail = tail[:-1]
        else:
            break
    if not tail:
        return None
    # 주소 뒤에 붙은 `번지`·`지하`·`앞` 같은 잔여물을 건너뛰고 상호만 본다.
    tail = re.sub(r"^\s*(?:번지|지번|지하|지상|건물|일대|인근|근처)\s*", "", tail)
    tag = _first_tag_name(tail)
    if tag and not re.sub(r"#\S+", "", tail).strip(" -·/,)"):
        return _plausible_name(tag, max_words=3)
    picked: list[str] = []
    for token in reversed(tail.split()):
        if _is_building_unit(token):
            break
        picked.insert(0, token)
        if len(picked) >= 3:
            break
    if not picked:
        return None
    name = _plausible_name(" ".join(picked), max_words=3)
    if not name or _landmark_only(name) or _ADDRESS_TAIL_WORD.search(name) or _TAIL_SENTENCE.search(name):
        return None
    if _looks_like_sentence(name):
        return None
    if re.fullmatch(r"[\d\s:.,~-]+", name):
        return None
    # 주소 조각을 상호로 올리지 않는다(`가 40-160`·`송파동 51-10`·`지번 85-3`).
    if re.search(r"\d+\s*-\s*\d+", name) or re.match(r"^(?:가|번지|지번|동)\s*\d", name):
        return None
    return name


# 주소 뒤에 오는 위치 설명(`일광역 바로 앞`·`입구 연결`·`골목 안`)은 상호가 아니다.
_ADDRESS_TAIL_WORD = re.compile(
    r"(?:앞|뒤|옆|건너편|맞은편|입구|출구|골목|근처|주변|방면|연결|도보|오거리|사거리|안쪽|직진|주차)"
    r"|에서\s*\d+\s*분"
)
# 주소 뒤에 오는 문장 조각(`만원대에`·`차, 2차 한잔하러`·`먹으면 1접시 공짜`)은 상호가 아니다.
_TAIL_SENTENCE = re.compile(
    r"(?:에|에요|어요|해요|합니다|입니다|하러|공짜|수준|오른쪽|왼쪽|하면|하면|으로|에서|부터|까지)$"
    r"|만원|\d+\s*접시|한\s*잔"
)


# 층·호·동·건물 이름 표기(`b동`·`202호`·`1층`·`킹덤프라자`).
# `1층~3층`·`~2층`처럼 층 범위로 적은 표기도 층 표기라서 상호로 세지 않는다.
_BUILDING_UNIT = re.compile(
    r"^[~≈∼]?[A-Za-z]?\d{1,4}(?:\s*(?:호|동|층|F))?(?:\s*[~≈∼]\s*\d{1,4}(?:\s*(?:호|동|층|F))?)?$"
    r"|^(?:지하|지상|본관|신관)$"
)
_BUILDING_WORD = re.compile(r"(?:빌딩|프라자|플라자|타워|아파트|상가|오피스텔|맨션|백화점|몰|주차장)($|\s)")


def _is_building_unit(token: str) -> bool:
    value = (token or "").strip()
    if not value:
        return True
    if _BUILDING_UNIT.fullmatch(value):
        return True
    if _BUILDING_WORD.search(value):
        return True
    return bool(re.fullmatch(r"[가-힣A-Za-z]{0,6}\s*(?:\d{1,4}\s*)?(?:층|호|동)", value))


def _whole_line_tag_name(body: str) -> str | None:
    """줄 전체가 해시태그 하나뿐일 때(`🍴#한이식당`·`📍#수산물회백화점`) 그 태그를 상호로 본다.

    작성자가 표지 옆에 상호만 해시태그로 단 자리다. `#광주맛집`처럼 지역+업종인 태그는
    여전히 거른다. 업종 말로 끝나는 상호(`한이식당`·`마실계절맛집`·`수산물회백화점`)를
    일반 태그로 오해해 놓치던 자리라, 이 자리에서만 업종 꼬리를 허용한다.
    """
    tags = HASHTAG_PATTERN.findall(body or "")
    if len(tags) != 1:
        return None
    rest = _squash(HASHTAG_PATTERN.sub(" ", body or ""))
    if rest:
        return None
    tag = tags[0].replace("_", "")
    if not 3 <= len(tag) <= 22:
        return None
    if _known_region(tag) or _region_like(tag) or _pure_region_name(tag):
        return None
    head = tag
    for tail in ("백화점", "베이커리", "디저트", "식당", "카페", "맛집", "술집", "분식", "국밥", "정육", "마트"):
        if tag.endswith(tail) and len(tag) > len(tail) + 1:
            head = tag[: -len(tail)]
            break
    if len(head) < 2 or _known_region(head) or _area_token(head) or _pure_region_name(head):
        return None
    if head in GENERIC_NAME_WORDS or _hashtag_fragment(head) and head == tag:
        return None
    return _valid_name(tag)


def _marker_places(text: str) -> Iterator[tuple[str | None, str | None, str | None]]:
    """📍 같은 마커로 시작하는 줄에서 (가게명, 지역, 주소).

    주소가 줄에 함께 있으면 주소를 떼어 내고 남은 글자를 가게명으로 본다.
    `📍성수동 어니언 성수 | 서울 성동구 성수이로 78 2층` 같은 표기를 받는다.
    """
    address_hint: str | None = None
    for rank, raw in _marker_bodies(text):
        body = raw
        emoji_line = rank == 3
        # 계정 핸들은 이름 후보에서 뺀다. 핸들이 있는 줄은 계정 소개·크레딧 줄이라
        # 괄호 앞을 이름으로 집는 추측은 하지 않는다(`- 마용중클립(@…) ※팔로우※`).
        had_mention = bool(MENTION_PATTERN.search(body))
        body = MENTION_PATTERN.sub(" ", body)
        body = _squash(body)
        # 줄에 붙은 `#상호`는 후보로만 쓴다(지역·업종 태그는 `_tag_candidate`가 거른다).
        # 줄 전체가 태그 하나뿐이면 작성자가 상호를 그렇게 적은 자리라 그 태그를 쓴다.
        tag_only_name = _whole_line_tag_name(body)
        tag_name = _first_tag_name(body)
        body = _squash(HASHTAG_PATTERN.sub(" ", body))
        # 따옴표로 감싼 이름: `📍'카페 할아버지공장' 성수`
        quoted = re.match(r"^[\"'“”‘’]([^\"'“”‘’]{2,24})[\"'“”‘’]\s*(.*)$", body)
        quoted_name = _plausible_name(quoted.group(1)) if quoted else None
        if quoted:
            body = _squash(quoted.group(2))
        # 줄 끝의 괄호 지역: `어니언 성수 (성수동)`
        paren_region = None
        paren = re.search(r"[\[\(]([^\)\]]{1,12})[\]\)]\s*$", body)
        if paren:
            paren_region = _known_region(paren.group(1))
            body = _squash(body[: paren.start()])

        rest, found_address = _address_split(body)
        if found_address:
            address_hint = address_hint or found_address
        tail_name = _name_after_address(body, found_address) if found_address else None
        body = _squash(rest)

        bracket = re.match(r"^\[([^\]]{1,12})\]\s*(.+)$", body)
        region_hint = paren_region
        if bracket:
            region_hint = region_hint or _known_region(bracket.group(1))
            body = bracket.group(2)
        # "성수동 어니언" 처럼 지역이 앞에 붙은 경우 분리
        for district, _pos in geocode.find_districts(body):
            if body.startswith(district):
                region_hint = region_hint or normalize_region(district)
                body = body[len(district) :].strip(" -·/|,")
                # 사전 이름이 `하남`인데 글은 `하남동 메종드프렛즐`이면 `동`이 남는다.
                body = re.sub(r"^(?:동|읍|면|가)\s+", "", body)
                break
        # `🏡용봉동 독구`·`🏡하남동 메종드프렛즐`처럼 상권 사전에 없는 동네 이름이 앞에 붙은 줄.
        # 동네 이름 + 나머지가 아니라 한 덩어리로 상호다운 줄(`명동 돈까스`)은 건드리지 않는다.
        if not region_hint:
            lead = re.match(r"^([가-힣]{2,6}(?:동|읍|면|가))\s+(.+)$", body)
            if lead and (
                _pure_region_name(lead.group(1))
                or lead.group(1) in AREA_NAME_TOKENS
                or lead.group(1) in geocode.DISTRICTS
            ):
                rest_body = lead.group(2)
                known_area = lead.group(1) in AREA_NAME_TOKENS or lead.group(1) in geocode.DISTRICTS
                if _plausible_name(rest_body, max_words=3) and (known_area or not _plausible_name(body, max_words=3)):
                    region_hint = normalize_region(lead.group(1))
                    body = rest_body
        # `오라이 (논현점)`·`서울 … 204호` 처럼 이름 뒤에 붙은 괄호·층·호 조각을 뗀다.
        body = re.sub(r"[\(\[]\s*[^\)\]]{0,20}\s*[\)\]]", " ", body)  # (주차불가) 같은 메모
        body = _strip_address_tail(_squash(body).strip(" -·/|,"))
        body = re.sub(r"\s*\([^()]{0,12}\)\s*$", "", body).strip(" -·/|,")
        if quoted_name and not body:
            yield quoted_name, region_hint, address_hint
            continue
        if body in MARKER_BODY_STOPWORDS:
            if tag_name:
                yield tag_name, region_hint, address_hint
            continue
        name = _plausible_name(body, max_words=3)
        if name and emoji_line and not _emoji_body_ok(name):
            name = None
        if (
            name
            and tag_name
            and any(word in name for word in ("카페", "식당", "맛집", "디저트", "베이커리", "술집"))
            and len(name.split()) >= 2
        ):
            # `📌첨단 고양이카페 #냥스테이`처럼 동네+업종만 남은 줄은 줄 끝 `#상호`가 이름이다.
            name = tag_name
        if not name:
            name = tail_name
        if not name:
            name = tag_only_name
        if name:
            yield name, region_hint, address_hint
        else:
            # `🔎 마유유마라탕 (인천롯백 지하1층 푸드에비뉴) 롯데시네마 바로 옆`처럼
            # 이름 뒤에 괄호 설명이 이어지는 줄은 괄호 앞까지만 이름으로 본다.
            head = (
                _plausible_name(_strip_address_tail(body.split("(")[0]), max_words=3)
                if "(" in body and not had_mention
                else None
            )
            if head:
                yield head, region_hint, address_hint
            elif tag_name:
                # `📍잠실 #미스틱래빗`·`📍 #모멘트커피 2호점`처럼 태그가 상호인 경우.
                yield tag_name, region_hint, address_hint
    yield None, None, address_hint


def _name_from_marker(text: str) -> tuple[str | None, str | None, str | None]:
    return next(_marker_places(text))


def _name_from_address_line(text: str) -> str | None:
    """주소가 적힌 줄에서 주소 뒤에 붙은 상어(`위치` 줄 `광주 서구 마륵동 619-4 오리온`).

    주소만 적힌 줄인데 글쓴이가 같은 줄 끝에 상호를 붙여 쓰는 경우가 많다.
    표지·라벨이 없을 때만 쓴다(다른 후보가 있으면 그쪽이 더 확실하다).
    """
    for raw_line in (text or "").splitlines():
        line = _squash(_clean_emoji(raw_line))
        if not line or len(line) < 10:
            continue
        if not re.search(r"(?:로|길)\s*\d|[가-힣]동\s*\d+(-\d+)?", line):
            continue
        address = _address_from(line)
        if not address:
            continue
        name = _name_after_address(line, address)
        if name:
            return name
    return None


def _name_from_label(text: str) -> str | None:
    for pattern in NAME_LABEL_PATTERNS:
        match = pattern.search(text)
        if match:
            value = _squash((match.group(1) or "").strip())
            if value in MARKER_BODY_STOPWORDS:
                continue
            # `상호명: 인천 서구 담지로… 1층 준식당`처럼 상호 앞에 주소가 온 경우도 받는다.
            head = _strip_address_tail(_address_split(value)[0]).strip(" -–—·,/→>")
            name = _plausible_name(head)
            if name:
                return name
    return None


def _region_from_label(text: str) -> str | None:
    """`위치: 성수동` · `지역: 연남동` 같은 라벨에서 동네를 집는다."""
    for match in LABEL_REGION_PATTERN.finditer(text or ""):
        value = _squash(LABEL_STOP_WORDS.split(match.group(1))[0]).strip(" ,-")
        if not value:
            continue
        known = _known_region(value)
        if known:
            return known
        found = geocode.find_districts(value)
        if found:
            return normalize_region(found[0][0])
    return None


BRACKET_PATTERN = re.compile(r"\[\s*([^\]\n]{2,24}?)\s*\]")
BRACKET_LEAD = re.compile(r"^\s*\[\s*([^\]\n]{2,24}?)\s*\]\s*(.*)$")
BRACKET_REGION_ONLY = re.compile(
    r"^(?:[가-힣]{2,7}(?:특별시|광역시|특별자치시|특별자치도|도|시|구|군|동|읍|면|리|[0-9]가))+$"
)


def _name_from_bracket(text: str) -> tuple[str | None, str | None]:
    """괄호로 표시한 상호: `[ 뉴욕베이글 마켓 ]`·`[ #미쁘동 연남본점 ]`·`[ 미스틱래빗 ] 다녀왔는데요?`.

    띄어쓰기가 든 괄호, 줄 중간에 온 괄호, 괄호만 있는 줄을 모두 받는다
    (100건 전수 테스트 #7·#9·#24).
    """
    for raw_line in (text or "").splitlines():
        # 줄머리 괄호가 지역이면 괄호 뒤를 상호로 본다: `[성수동] 어니언`
        lead = BRACKET_LEAD.match(raw_line)
        if lead:
            region = _known_region(lead.group(1))
            rest = _squash(lead.group(2))
            if region and rest:
                name = _plausible_name(rest)
                if name:
                    return name, region
        for match in BRACKET_PATTERN.finditer(raw_line):
            inner = match.group(1)
            if BRACKET_REGION_ONLY.fullmatch(re.sub(r"[\s_]", "", inner) or ""):
                continue  # `[인천서구_당하동]` 처럼 지역만 적은 괄호
            candidate = _strip_address_tail(_squash(inner))
            name = _plausible_name(candidate, max_words=3) or _first_tag_name(inner)
            if name:
                return name, None
    return None, None


def _name_from_quote(text: str) -> str | None:
    for match in QUOTED_PATTERN.finditer(text):
        candidate = _valid_name(match.group(1))
        if not candidate:
            continue
        window = text[max(0, match.start() - 14): match.end() + 14]
        if any(word in window for word in ("카페", "식당", "맛집", "디저트", "바", "술집", "베이커리")):
            return candidate
    return None


def _name_after_region(text: str) -> tuple[str | None, str | None]:
    """"성수동 어니언 성수 오늘도 팡도르" 처럼 지역명으로 시작하는 한 줄 캡션용."""
    stop_words = ("오늘도", "오늘", "영업", "주소", "위치", "메뉴", "예약", "주차", "문의", "가격", "여기", "이곳")
    for raw_line in text.splitlines():
        line = _squash(_clean_emoji(HASHTAG_PATTERN.sub(" ", raw_line)))
        if not line:
            continue
        match = re.match(r"^([가-힣]{2,10}(?:동|로|리|가))\s+(.+)$", line)
        if not match:
            continue
        region = normalize_region(match.group(1))
        if region not in geocode.DISTRICTS:
            continue
        remainder = match.group(2)
        remainder = re.split(r"\d|원|#|\||/", remainder)[0]
        for stop in stop_words:
            idx = remainder.find(stop)
            if idx > 1:
                remainder = remainder[:idx]
        remainder = re.sub(r"^(?:맛집|맛집추천|술집|핫플)\s+", "", remainder).strip()
        remainder = TITLE_TAIL_NOISE.sub("", remainder).strip(" -,:·")
        name = _valid_name(remainder)
        if name and not _looks_like_sentence(name):
            return name, region
    return None, None


# 여러 지역·주제를 나열한 계정 소개 줄(상호가 아니다).
_BIO_LINE = re.compile(
    r"(?:[•·/|]|,\s*).*(?:맛집|핫플|노포|데이트코스|카페투어|맛스타그램)|"
    r"(?:맛집|핫플|노포|데이트코스)\s*(?:[•·/|]|,)"
)


def _ends_with_generic_word(line: str) -> bool:
    """`성수 맛집`·`카페`처럼 업종·수식어로 끝나는 줄은 가게명이 아니다(`카페 노티드`는 통과)."""
    words = (line or "").split()
    return bool(words) and words[-1] in GENERIC_NAME_WORDS


def _name_from_first_line(text: str) -> str | None:
    """첫 줄에서 가게명을 짐작한다. 상호가 아닌 문장·소개 줄은 `_looks_like_sentence`/`_looks_like_intro`가 거른다."""
    for raw_line in text.splitlines():
        line = _squash(_clean_emoji(raw_line))
        if len(line) < 2:
            continue
        if line.startswith(("http", "#")):
            continue
        if _looks_like_sentence(line) or _looks_like_intro(line):
            continue
        if _ends_with_generic_word(line):
            continue
        # 계정 소개 줄(`서울•인천•경기 맛집/핫플/노포/데이트코스`)은 상호가 아니다.
        if _BIO_LINE.search(line):
            continue
        # 주소만 있는 줄(예: 마커에 주소만 적힌 경우)은 가게명이 아니다.
        if _address_from(line) or _loose_address(line):
            continue
        name = _plausible_name(line, max_words=3)
        if name:
            return name
    return None


def _name_compare_key(name: str | None) -> str:
    """상호 비교용 키: 공백과 `&`·`·` 같은 기호를 지우고 소문자로 맞춘다.

    `대왕꽈배기&호떡`(캡션 표기)과 `대왕꽈배기호떡`(지도 표기)처럼 기호만 다른 같은 가게를
    다른 후보로 세지 않는다(2026-12-25 Dg2Km0cRDNL).
    """
    return re.sub(r"[\W_]+", "", unicodedata.normalize("NFKC", str(name or "")).casefold())


# 상호 앞뒤·중간에 붙어도 같은 가게로 보는 흔한 업종어·수식어(2026-12-25 자동저장률 점검).
# 주소·지도 장소 id가 정확히 같은 확정 초안에서만 쓴다(`_same_store_name_variant`).
STORE_NAME_AFFIXES = (
    "종합", "식당", "카페", "베이커리", "제과점", "제과", "마트", "약국", "분식",
    "본점", "지점", "직영점", "직영",
)


def _same_store_name_variant(candidate: str, name: str | None) -> bool:
    """캡션 표기와 지도 공식명이 업종어·지점명만 다른 같은 가게인가.

    `토방` ↔ `토방식당`(업종 접미), `대원물류` ↔ `대원종합물류`(중간 수식어),
    `어니언` ↔ `어니언 성수점`(지점 접미)처럼 한쪽이 다른 쪽에 업종어·지점명만
    덧붙인 모양이면 같은 가게로 본다. 지도에서 확정된 단일 장소(주소·장소 id·
    exact 좌표)일 때만 후보 차단을 풀어 잘못된 자동저장이 생기지 않게 한다.
    """
    left = _name_compare_key(candidate)
    right = _name_compare_key(name)
    if not left or not right or left == right:
        return False
    short, long = (left, right) if len(left) < len(right) else (right, left)
    if len(short) < 2:
        return False
    # 업종어 접두/접미: 토방 + 식당, 카페 + 어니언
    for affix in STORE_NAME_AFFIXES:
        if long == affix + short or long == short + affix:
            return True
    # 지점명 접미: 토방 + 중구점 · 어니언 + 성수점
    if long.startswith(short):
        tail = long[len(short):]
        if 1 <= len(tail) <= 6 and tail.endswith("점"):
            return True
    # 같은 브랜드 + 둘 다 본점: `맛고 본점` ↔ `맛고 연산시청본점` (지도·플랫폼 표기 차이)
    if left.endswith("본점") and right.endswith("본점"):
        head = 0
        for a, b in zip(left, right, strict=False):
            if a != b:
                break
            head += 1
        if head >= 2:
            return True
    # 중간 수식어: 대원 + 종합 + 물류
    for cut in range(2, len(short) - 1):
        head, tail = short[:cut], short[cut:]
        if len(head) >= 2 and len(tail) >= 2 and long.startswith(head) and long.endswith(tail):
            middle = long[cut: len(long) - len(tail)]
            if middle in STORE_NAME_AFFIXES:
                return True
    return False


def _same_place_name(candidate: str, name: str | None, region: str | None) -> bool:
    """지역만 붙은 같은 이름(`성수동 어니언 성수` vs `어니언 성수`)을 후보에서 걸러 낸다.

    한쪽이 다른 쪽을 품는 경우(`테스트 카페 156e80` vs `테스트 카페`)도 같은 곳으로 본다.
    `&`·공백 같은 기호 차이(`대왕꽈배기&호떡` vs `대왕꽈배기호떡`)도 같은 이름으로 본다.
    이런 후보가 남으면 앱이 '다른 후보'로 보여 주고 자동 저장도 막힌다.
    """
    if not name:
        return False
    left = _name_compare_key(candidate)
    right = _name_compare_key(name)
    if not left or not right:
        return False
    if left == right:
        return True
    if region and left == _name_compare_key(f"{region} {name}"):
        return True
    if len(left) >= 3 and len(right) >= 3 and (left in right or right in left):
        return True
    return False


def _name_corroborated(name: str, text: str) -> bool:
    """캡션 안에서 같은 이름이 해시태그·본문으로 **한 번 더** 확인되는가.

    상호라면 주소 줄·소개 문장·해시태그에 같은 이름이 다시 나온다. `정기휴무`·`지층`처럼
    한 줄에서만 나온 말은 다시 나오지 않는다(5,000건 표지 오답 분석).
    """
    compact = re.sub(r"\s+", "", name or "")
    if len(compact) < 2:
        return False
    if re.sub(r"\s+", "", text or "").count(compact) >= 2:
        return True
    return any(tag.replace("_", "") == compact for tag in _hashtags(text or ""))


def _suspicious_caption_name(name: str) -> bool:
    """확인되지 않는 표지 이름 중 문장·숫자가 섞인 의심 후보인가.

    `같이 갈 사람 태그해서 댓글`·`~2026년 5월 25일 까지`·`주물럭 반마리 2인`처럼 여러
    낱말이나 숫자가 든 줄은 상호보다 안내문·메뉴일 확률이 높다(확인되지 않은 표지 이름
    중 세 낱말 이상은 75%, 숫자가 든 이름은 70%가 오답이었다).
    """
    text = (name or "").strip()
    return len(text.split()) >= 3 or bool(re.search(r"\d", text))


def _is_road_only_name(name: str | None, address: str | None) -> bool:
    """상호명이 **주소에 나오는 도로명 하나**인가(12차 F — 거리 이름 오탐 방지).

    `퇴계로`·`성수이로`처럼 도로 접미사로 끝나고, 그 말이 초안 주소의 도로명과 같으면
    거리 이름을 상호로 읽은 것이다. `육회로`처럼 주소의 도로명과 다른 상호는 건드리지 않는다.
    """
    compact = str(name or "").replace(" ", "")
    if not compact or compact == "이름 미확인":
        return False
    if not re.fullmatch(r"[가-힣0-9]{2,12}(?:대로|로|길)", compact):
        return False
    road = re.search(r"[가-힣0-9]+(?:대로|로|길)", str(address or ""))
    return bool(road and road.group(0).replace(" ", "") == compact)


# --- 메뉴명 오인 가드 (13차 P0, 구름이 승인 2026-12-18) ---
# 12차 #21(`용용선생 마라도원`) 릴스: 캡션 마지막 줄
# `✔️직화마라탕 19,900원 / 버터깐풍기 16,900원`이 표지(✔️)로 시작해, 표지 줄을 믿는
# 규칙(신뢰도 0.95)이 **메뉴 이름**을 상호로 확정했다. 이름이 메뉴·레시피 사전 단어와
# 정확히 같고 메뉴 문맥(가격 붙은 줄·대표 메뉴 목록)에서만 나오면 상호 확정을 취소한다.
# 반대로 캡션 상호와 지도 상호가 같고 주소까지 맞으면 실제 상호가 메뉴명인 가게다.
MENU_NAME_WARNING = "가게 이름이 메뉴로 보여요. 이 이름이 맞는지 확인해 주세요."
_MENU_PRICE_LINE = re.compile(r"\d[\d,]*\s*(?:원|₩|won|KRW)", re.I)


def _menu_key(value: Any) -> str:
    """메뉴·상호 비교용 키: 공백·괄호·구두점을 지우고 소문자로 맞춘다."""
    text = unicodedata.normalize("NFKC", str(value or "")).casefold()
    return re.sub(r"[\s()\[\]{}·,./\-~'\"\u2018\u2019\u201c\u201d]", "", text)


def _menu_dictionary_names() -> frozenset[str]:
    """공공 메뉴판 스냅숏의 메뉴 이름 집합(지연 로딩·캐시)."""
    from . import venue_menus

    return venue_menus.menu_name_keys()


def _menu_context(name: str | None, text: str | None, menus: list[dict[str, Any]] | None) -> str | None:
    """이 이름이 **메뉴로 쓰인** 근거. 없으면 `None`.

    - `caption_menu`: 캡션에서 가격과 함께 읽어 낸 대표 메뉴 목록에 같은 이름이 있다.
    - `price_line`: 이름이 가격이 붙은 줄에 있다(`직화마라탕 19,900원`).
    - `menu_dictionary`: 이름이 공공 메뉴판의 메뉴 이름과 같고, 캡션에 가격 줄이 둘 이상이다.
    """
    key = _menu_key(name)
    if len(key) < 2:
        return None
    for menu in menus or []:
        if isinstance(menu, dict) and _menu_key(menu.get("name")) == key:
            return "caption_menu"
    price_lines = 0
    matched_price_line = False
    for line in str(text or "").splitlines():
        if not _MENU_PRICE_LINE.search(line):
            continue
        price_lines += 1
        if key in _menu_key(line):
            matched_price_line = True
    if matched_price_line:
        return "price_line"
    if price_lines >= 2 and key in _menu_dictionary_names():
        return "menu_dictionary"
    return None


def _menu_name_review(
    name: str | None,
    name_source: str,
    *,
    text: str | None,
    menus: list[dict[str, Any]] | None,
    candidates: list[dict[str, Any]],
    resolved: dict[str, Any] | None,
    address: str | None,
) -> dict[str, Any] | None:
    """확정된 상호가 메뉴명 오인인지 판정한다(13차 P0).

    취소 대상이면 `{"kind": ..., "alternative": str|None}`을, 아니면 `None`을 돌려준다.
    `alternative`는 캡션의 **다른 상호 후보**(메뉴 이름이 아닌 것)다. 있으면 그 이름으로
    바꾸되 `확인 필요`로 내리고, 없으면 이름은 그대로 두고 확정만 취소한다.
    """
    if not name or name == "이름 미확인":
        return None
    kind = _menu_context(name, text, menus)
    if not kind:
        return None
    # 실제 상호가 메뉴명인 가게: 캡션 상호와 지도 상호가 같고 주소까지 맞으면 확정 유지.
    map_name = str((resolved or {}).get("name") or "")
    if (
        resolved
        and address
        and map_name
        and _name_similarity(name, map_name) >= 0.85
        and matches_place_address(address, resolved)
    ):
        return None
    key = _menu_key(name)
    # 대체 후보는 근거가 더 나은 것부터 고른다. `first_line`은 "투도우펀 토핑이 출시됨"
    # 같은 문장 조각이 올라오는 자리라, 캡션 다른 곳에서 읽은 상호(표지·라벨·해시태그)를 먼저 본다.
    source_rank = {
        "label": 0, "marker": 1, "bracket": 2, "account": 3, "platform_hint": 4,
        "hashtag": 5, "address_tail": 6, "address": 7, "region_first": 8,
        "quote": 9, "first_line": 10,
    }
    ordered = sorted(candidates, key=lambda item: source_rank.get(str(item.get("source") or ""), 11))
    alternative = next(
        (
            str(item.get("name"))
            for item in ordered
            if item.get("source") != name_source
            and _menu_key(item.get("name")) != key
            and len(_menu_key(item.get("name"))) >= 2
            and not _looks_like_sentence(str(item.get("name") or ""))
            and not re.search(r"\d", str(item.get("name") or ""))
            and not _menu_context(str(item.get("name") or ""), text, menus)
        ),
        None,
    )
    return {"kind": kind, "alternative": alternative}


def _name_strength(name: str | None, source: str, text: str) -> tuple[float, bool]:
    """(이름 근거의 세기, 의심 후보 여부).

    의심 후보는 AI·지도 검색을 막지 않는다. 작성자가 `상호명:`·`매장:`으로 밝힌 이름과
    캡션 다른 자리에서 확인되는 표지 이름만 확정으로 본다.
    """
    base = NAME_CONFIDENCE.get(source, 0.2)
    if (
        source in {"marker", "bracket"}
        and name
        and name != "이름 미확인"
        and not _name_corroborated(name, text)
        and _suspicious_caption_name(name)
    ):
        return 0.5, True
    return base, False


def _collect_name_candidates(
    body: str,
    raw_text: str,
    hashtag_hints: dict[str, Any],
    platform_hint: tuple[str | None, str | None, str | None],
) -> list[dict[str, Any]]:
    """추출 체인이 찾은 가게명 후보들. 모호할 때 사용자에게 함께 보여 준다."""
    found: list[dict[str, Any]] = []

    def add(name: str | None, region: str | None, source: str, confidence: float) -> None:
        valid = _valid_name(name)
        if not valid or _looks_like_sentence(valid) or _name_noise(valid):
            return
        if any(item["name"] == valid for item in found):
            return
        found.append({"name": valid, "region": region, "source": source, "confidence": confidence})

    hint_name, hint_region, _hint_source = platform_hint
    add(hint_name, hint_region, "platform_hint", 0.7)
    for marker_name, marker_region, _marker_address in _marker_places(raw_text):
        add(marker_name, marker_region, "marker", 0.95)
    add(_name_from_label(body), None, "label", 0.9)
    add(_name_from_address_line(body), None, "address_tail", 0.68)
    bracket_name, bracket_region = _name_from_bracket(body)
    add(bracket_name, bracket_region, "bracket", 0.85)
    add(_name_from_quote(body), None, "quote", 0.8)
    region_name, region_first = _name_after_region(body)
    add(region_name, region_first, "region_first", 0.72)
    add(_name_from_first_line(body), None, "first_line", 0.55)
    hashtag_region = (hashtag_hints.get("regions") or [None])[0]
    for candidate in hashtag_hints.get("names") or []:
        add(candidate, hashtag_region, "hashtag", 0.45)
    return found[:5]


def _region_from_text(text: str, name: str | None = None) -> str | None:
    if name:
        for district, _pos in geocode.find_districts(name):
            return district
    found = geocode.find_districts(text)
    if found:
        return found[0][0]
    # 상권 사전에 없는 광역 지명만 있는 본문(`부산돼지국밥대전`)은 시·도로 채운다.
    return geocode.find_sido(text)


# 시·도 단위 이름. 주소 없이 이 이름만으로 찾은 좌표는 '정확'으로 보지 않는다.
BROAD_REGION_NAMES = {
    "서울", "부산", "대구", "인천", "광주", "대전", "울산", "세종",
    "경기", "강원", "충북", "충남", "전북", "전남", "경북", "경남", "제주",
}


def _broad_region(region: str | None) -> bool:
    return not region or region in BROAD_REGION_NAMES or region.endswith("시")


def _distance_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    """두 좌표 사이 거리(km). 힌트 동네와 동떨어진 좌표를 걸러 낼 때만 쓴다."""
    radius = 6371.0
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lng2 - lng1)
    a = math.sin(dphi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2) ** 2
    return 2 * radius * math.asin(math.sqrt(a))


_MULTI_PLACE_HEADLINE = re.compile(
    r"TOP\s*\d+|\d{1,2}\s*(?:곳|군데)|모음|모아\s*봤|모아\s*놓|총정리|리스트|BEST\s*\d*", re.I
)
# `수변최고돼지국밥 (민락동)` 처럼 상호 뒤에 동네를 붙인 목록 줄.
_STORE_LINE_WITH_DISTRICT = re.compile(r"\([가-힣]{2,8}(?:동|읍|면|가)\)\s*$")


def _multiple_marker_places(text: str) -> bool:
    """표지 줄이 서로 다른 곳을 가리키는가(모음·TOP 게시물).

    표본 100건 중 포지(📍)를 두 번 이상 쓴 글은 18건이지만, 그중 16건은 `상호 줄 +
    주소 줄`이나 영문 병기 줄이라 한 곳이다. 그래서 **줄 수가 아니라 이름과 위치가
    실제로 갈라지는지**로 본다 — 주소나 동네가 둘 이상일 때만 여러 곳이다.
    """
    found: list[tuple[str, str | None, str | None]] = []
    for name, region, address in _marker_places(text):
        if not name or re.fullmatch(r"[A-Za-z0-9 .&'\-]+", name):
            continue  # `Nakwon Station`·`ULU ULU` 같은 영문 병기 줄은 같은 곳이다
        key = re.sub(r"\s+", "", name)
        if any(key in re.sub(r"\s+", "", other) or re.sub(r"\s+", "", other) in key for other, _r, _a in found):
            continue
        found.append((name, region, "".join((address or "").split()) or None))
    if len(found) < 2:
        return False
    addresses = {address for _name, _region, address in found if address}
    districts = {
        district
        for name, region, _address in found
        for district, _pos in ([*geocode.find_districts(name)] + ([*geocode.find_districts(region)] if region else []))
    }
    return len(addresses) >= 2 or len(districts) >= 2


def _looks_like_multi_place(text: str) -> bool:
    """한 게시물에 여러 장소를 나열했는지(TOP3·모음) 가늘히 본다.

    머리글만으로는 단정하지 않고, 동네를 두 곳 이상 말하거나 `상호 (동네)` 줄이
    두 개 이상일 때만 여러 곳으로 본다(7차 추출 보완 5).

    11차 B(2026-12-18): 실측 #2(`대전 맛집 5개 소개합니다` + `1.토미야 … 5.버거베이트`)처럼
    `N개` 머리글에 번호 목록(`1.이름`, 띄어쓰기 없음)이 붙은 글과, `🐓 상호` 줄 아래
    `📍 주소` 줄이 이어지는 여행·모음 글(#14)을 놓쳐 1곳만 뽑고 다중 경고조차 없었다.
    번호 목록·`N곳/N개` 머리글·이모지+주소 줄·동네 두 곳 이상을 함께 본다.
    """
    if not text:
        return False
    if len(_emoji_address_place_names(text)) >= 2:
        return True
    numbered = _numbered_place_lines(text)
    areas = _distinct_area_names(text)
    store_lines = sum(1 for line in text.splitlines() if _STORE_LINE_WITH_DISTRICT.search(line.strip()))
    count_phrase = _multi_place_count_phrase(text)
    if len(numbered) >= 2 and (len(areas) >= 2 or count_phrase >= 2 or store_lines >= 2):
        return True
    if (_MULTI_PLACE_HEADLINE.search(text) or count_phrase >= 2) and (len(areas) >= 2 or store_lines >= 2):
        return True
    return False


# `대전 맛집 5개 소개합니다`·`제주 맛집 9곳` 같은 머리글의 개수. 금액(`5,000원`)은 빼려고
# 뒤에 `원`이 붙는 경우를 걸러 낸다.
_MULTI_PLACE_COUNT = re.compile(r"(\d{1,2})\s*(?:곳|군데)(?!\s*(?:원|당|\s*[0-9,]+\s*원))")
# `개`는 물건 개수(`의자 4개`)에도 쓰여 맛집·카페 같은 장소 낱말 뒤일 때만 센다(2026-12-25 가구 패키지 글).
_MULTI_PLACE_COUNT_EA = re.compile(r"(\d{1,2})\s*개(?!\s*(?:원|당|\s*[0-9,]+\s*원))")
_MULTI_PLACE_NOUN = re.compile(r"맛집|카페|식당|가게|장소|스팟|핫플|브런치|술집|디저트|베이커리|명소|여행지")
# `1.토미야`·`2) 피제리아`·`① 숯골원냉면`처럼 번호로 시작하는 짧은 상호 줄.
_NUMBERED_PLACE_LINE = re.compile(r"^\s*(?:(\d{1,2})\s*[.)]|([①-⑳❶-❿➀-➓]))\s*(\S.{0,39})$")
# 목록의 상호 줄 아래 주소 줄에 오는 표지(핀·태그·불릿).
_ADDRESS_LINE_MARKER = re.compile(
    rf"^\s*(?:[{PIN_MARKER_SYMBOLS}🏷▪▫•·▶►➤]|[-–—]\s*)\s*"
)
_NUMBERED_NOISE = ("준비물", "재료", "만드는", "방법", "주차", "예약", "영업", "가격", "할인", "이벤트")

# 13차 38건 #37: 한 글에 같은 장소 목록을 한국어로 적고 다시 영어로 번역해 반복하면
# (`① …` 목록이 끝나고 다시 `① …`로 시작) 같은 장소가 두 번씩 세어져 7곳이 16곳이 되고
# 후보도 중복으로 불어났다.
# 14차 P0: 반대로 번호가 다시 시작한다는 이유만으로 뒤 목록을 버리면 `1. 식당가 2. 식당나`
# 아래 `1. 카페가 2. 카페나`처럼 서로 다른 곳을 새 번호로 매긴 목록이 앞 두 곳만 남는다.
# 재시작 목록은 이름·주소가 실질적으로 같은 목록(반복·영문 번역/음역)일 때만 중복으로 본다.
def _number_marker_key(digits: str | None, circled: str | None) -> str | None:
    if digits:
        return str(int(digits))
    if not circled:
        return None
    code = ord(circled)
    if 0x2460 <= code <= 0x2473:  # ①~⑳
        return str(code - 0x2460 + 1)
    if 0x2776 <= code <= 0x277F:  # ❶~❿
        return str(code - 0x2776 + 1)
    if 0x2780 <= code <= 0x278A:  # ➀~➓
        return str(code - 0x2780 + 1)
    return None


def _name_dedupe_key(name: str | None) -> str:
    return re.sub(r"\s+", "", name or "").casefold()


def _numbered_address_text(lines: list[str], start: int, scan: int = 3) -> str | None:
    """`start` 줄 다음 몇 줄 안에 적은 주소 줄(한국 주소·영문 병기 주소)을 찾는다."""
    for raw in lines[start + 1 : start + 1 + scan]:
        line = _squash(raw)
        if not line:
            continue
        if _NUMBERED_PLACE_LINE.match(line):
            break
        _rank, body, _marked = _block_line(line)
        if not body:
            continue
        if _english_address_only_line(body) or _cited_address(body):
            return body
    return None


def _numbered_place_blocks(text: str) -> list[dict[str, Any]]:
    """번호 목록을 번호가 다시 시작하는(같은 번호가 다시 나오는) 블록으로 나눈다."""
    raw_lines = (text or "").splitlines()
    blocks: list[dict[str, Any]] = []
    current: dict[str, Any] | None = None
    previous_number: int | None = None
    for index, raw in enumerate(raw_lines):
        line = _squash(raw)
        match = _NUMBERED_PLACE_LINE.match(line)
        if not match:
            continue
        marker = _number_marker_key(match.group(1), match.group(2))
        marker_number = int(marker) if marker and marker.isdigit() else None
        restarts = (
            current is None
            or marker is None
            or marker in current["markers"]
            or (previous_number is not None and marker_number is not None and marker_number <= previous_number)
        )
        if restarts or current is None:
            current = {"markers": set(), "count": 0, "names": [], "addresses": []}
            blocks.append(current)
        if marker is not None:
            current["markers"].add(marker)
        previous_number = marker_number
        current["count"] += 1
        address_text = _numbered_address_text(raw_lines, index)
        if address_text:
            current["addresses"].append(address_text)
        body = _clean_emoji(match.group(3)).strip(" -·/,;")
        if not (2 <= len(body) <= 24):
            continue
        if _looks_like_sentence(body) or _address_from(body):
            continue
        if re.search(r"\d[\d,]*\s*원", body) or len(body.split()) > 4:
            continue
        if body in NAME_JUNK_WHOLE or any(word in body for word in _NUMBERED_NOISE):
            continue
        current["names"].append(body)
    return blocks


def _number_block_script(names: list[str]) -> str:
    value = " ".join(names)
    hangul = len(re.findall(r"[가-힣]", value))
    latin = len(re.findall(r"[A-Za-z]", value))
    if hangul and hangul >= latin * 2:
        return "hangul"
    if latin and latin >= hangul * 2:
        return "latin"
    return "mixed"


def _address_number_set(addresses: list[str]) -> set[str]:
    return {str(int(token)) for token in re.findall(r"\d+", " ".join(addresses))}


def _address_number_overlap(left: set[str], right: set[str]) -> float | None:
    if not left or not right:
        return None
    shared = left & right
    if len(shared) < 2:
        return None
    return len(shared) / min(len(left), len(right))


def _is_repeated_numbered_block(block: dict[str, Any], earlier: dict[str, Any]) -> bool:
    names, earlier_names = block["names"], earlier["names"]
    if names and earlier_names:
        keys = {_name_dedupe_key(name) for name in names if name}
        earlier_keys = {_name_dedupe_key(name) for name in earlier_names if name}
        if keys and earlier_keys and len(keys & earlier_keys) / len(keys) >= 0.5:
            return True
    if not names or not earlier_names:
        return False
    overlap = _address_number_overlap(
        _address_number_set(block["addresses"]), _address_number_set(earlier["addresses"])
    )
    script, earlier_script = _number_block_script(names), _number_block_script(earlier_names)
    if script != "mixed" and earlier_script != "mixed" and script != earlier_script:
        # 영문 번역·음역처럼 표기 체계가 바뀐 재시작 목록: 번지 숫자가 겹치거나, 주소가
        # 없을 때 두 목록의 항목 수가 같으면 같은 목록을 다시 적은 것으로 본다.
        if overlap is not None and overlap >= 0.5:
            return True
        return overlap is None and block["count"] == earlier["count"]
    # 같은 표기 체계의 반복 목록은 이름이 겹치지 않아도 번지 숫자가 거의 모두 겹치고
    # 항목 수가 같을 때만 반복으로 본다(서로 다른 번호 목록의 누락 방지).
    return overlap is not None and overlap >= 0.7 and block["count"] == earlier["count"]


def _numbered_place_lines(text: str) -> list[str]:
    """`1.상호` 번호 목록에서 상호처럼 짧은 줄만 고른다(문장·가격·안내 줄은 뺀다).

    같은 번호로 다시 시작하는 목록은 이름·주소가 실질적으로 같은 반복·번역 목록일 때만
    건너뛰고, 서로 다른 식당·카페를 번호만 새로 매긴 목록은 모두 남긴다.
    """
    names: list[str] = []
    accepted_blocks: list[dict[str, Any]] = []
    for block in _numbered_place_blocks(text):
        if not block["names"]:
            continue
        if any(_is_repeated_numbered_block(block, earlier) for earlier in accepted_blocks):
            continue
        for body in block["names"]:
            if body not in names:
                names.append(body)
        accepted_blocks.append(block)
    return names


def _emoji_address_place_names(text: str) -> list[str]:
    """`🐓 상호` 다음 줄 `📍 주소`가 이어지는 목록에서 상호만 고른다(#14).

    마지막 `📸 최자로드` 뒤에는 주소가 없어(`-`) 자동으로 빠진다.
    """
    lines = [
        re.sub(r"^\d{1,2}:\d{2}(?::\d{2})?\s*", "", _squash(raw))
        for raw in (text or "").splitlines()
    ]
    lines = [line for line in lines if line]
    names: list[str] = []
    for index in range(len(lines) - 1):
        name_line, next_line = lines[index], lines[index + 1]
        if not _ADDRESS_LINE_MARKER.match(next_line):
            continue
        address_body = _ADDRESS_LINE_MARKER.sub("", next_line)
        if not _address_from(address_body):
            continue
        candidate = _clean_emoji(name_line).strip(" -·/,;")
        # `① 현대백화점`·`1. 식당`처럼 번호가 붙은 이름은 번호를 떼어
        # 번호 목록(`_numbered_place_lines`)과 같은 이름으로 맞춘다(중복 후보 방지).
        candidate = _BLOCK_HEADER_NUMBER.sub("", candidate).strip(" -·/,;")
        if not (2 <= len(candidate) <= 24) or _looks_like_sentence(candidate) or _address_from(candidate):
            continue
        if candidate.startswith("#") or candidate in NAME_JUNK_WHOLE:
            continue
        if candidate not in names:
            names.append(candidate)
    return names


def _distinct_area_names(text: str) -> set[str]:
    """본문에 나온 동네·법정동 이름 집합(상권 사전 + 전국 법정동)."""
    areas = {name for name, _pos in geocode.find_districts(text or "")}
    for token in re.findall(r"[가-힣]{2,6}(?:동|읍|면)", text or ""):
        if token in area_lexicon.LEGAL_DONGS or token in geocode.DISTRICTS:
            areas.add(token)
    return areas


def _multi_place_count_phrase(text: str) -> int:
    value = text or ""
    counts = [int(match.group(1)) for match in _MULTI_PLACE_COUNT.finditer(value)]
    for match in _MULTI_PLACE_COUNT_EA.finditer(value):
        line_start = value.rfind("\n", 0, match.start()) + 1
        before = value[max(line_start, match.start() - 12) : match.start()]
        if _MULTI_PLACE_NOUN.search(before):
            counts.append(int(match.group(1)))
    counts = [count for count in counts if 2 <= count <= 30]
    return max(counts) if counts else 0


# 축제·행사장은 가게가 아니라 저장할 장소 후보로 내리지 않는다(13차 #37 `서울빛초롱축제`).
_EVENT_PLACE_NAME = re.compile(
    r"축제|페스티벌|festival|불꽃\s*(?:쇼|놀이|축제)|빛초롱|행사장|박람회|전시회",
    re.I,
)


def _is_event_place_name(name: str | None) -> bool:
    return bool(name and _EVENT_PLACE_NAME.search(name))


def _multi_place_names_raw(text: str) -> list[str]:
    """번호·이모지 목록에서 읽은 모든 상호(축제 포함, 중복 제거)."""
    names: list[str] = []
    seen: set[str] = set()
    for candidate in [*_emoji_address_place_names(text), *_numbered_place_lines(text)]:
        key = _name_dedupe_key(candidate)
        if candidate and key not in seen:
            seen.add(key)
            names.append(candidate)
    return names


def _multi_place_event_names(text: str) -> list[str]:
    return [name for name in _multi_place_names_raw(text) if _is_event_place_name(name)]


def _multi_place_names(text: str) -> list[str]:
    """여러 곳 글에서 상호 후보를 글 순서대로 모은다(이모지+주소 목록 → 번호 목록).

    번호가 같은 목록을 두 번(원문·번역) 적은 글은 한 번만 세고, 축제·행사장 이름은 뺀다.
    """
    return [name for name in _multi_place_names_raw(text) if not _is_event_place_name(name)]


def _event_place_addresses(text: str) -> set[str]:
    """축제·행사장 줄에 붙은 주소(장소 수에 세지 않기 위해 뺀다)."""
    lines = [
        re.sub(r"^\d{1,2}:\d{2}(?::\d{2})?\s*", "", _squash(raw))
        for raw in (text or "").splitlines()
    ]
    found: set[str] = set()
    for index, line in enumerate(lines):
        if not line:
            continue
        _rank, body, _marked = _block_line(line)
        if not body or not _is_event_place_name(_block_header_name(body)):
            continue
        for nxt in lines[index + 1 : index + 4]:
            if not nxt:
                continue
            _rank2, body2, _marked2 = _block_line(nxt)
            address = _cited_address(body2) if body2 else None
            if address:
                found.add("".join(address.split()))
                break
            if _NUMBERED_PLACE_LINE.match(nxt) or PIN_MARKER_PATTERN.match(nxt) or NUMBER_MARKER_PATTERN.match(nxt):
                break
    return found


# --- 여러 곳 글의 상호·주소 같은 블록 짝짓기 (13차 #36, 2026-12-18) ---
# 38건 재측정 #36에서 `1️⃣ 푸드떼` 아래에 1번 주소가 아니라 3번째 장소(`… 71 3층`) 주소가
# 대표 초안에 붙었다. `_full_address`가 글 순서가 아니라 ADDRESS_PATTERNS 순서대로 찾아
# `층`이 붙은 뒤쪽 주소를 먼저 고른 데다, 대표 상호가 어느 장소 블록에 속하는지 보지 않았기
# 때문이다. 여러 곳 글이면 상호와 주소를 같은 블록 안에서만 짝짓고, 블록 주소가 없거나
# 둘 이상이면 주소를 비워 `확인 필요`로 내린다.
_ADDRESS_REST_NOISE = re.compile(r"[\s,·/()\[\]{}<>'\"~!?+:;*※\-]+")


# 주소 뒤에 건물명·상가·층·호가 이어 붙은 주소 줄을 주소 줄로 보는 표지.
_ADDRESS_SUFFIX_HINT = re.compile(r"(?:지하\s*)?\d{1,3}\s*(?:층|호)|상가|빌딩|타워|아파트|오피스텔|프라자")


def _address_only_line(body: str) -> str | None:
    """줄이 주소만 적은 줄이면 그 주소를, 상호·설명이 붙어 있으면 None."""
    address = _cited_address(body)
    if not address:
        return None
    rest = _squash(body.replace(address, " "))
    rest = re.sub(r"[\(\[][^\)\]]*[\)\]]", " ", rest)  # 주소 뒤 괄호 메모
    if len(_ADDRESS_REST_NOISE.sub("", rest)) <= 2:
        return address
    # `… 78 해운대메트로하이츠 상가 1층 7호`처럼 주소 뒤에 건물명·층·호가 붙은 줄도
    # 주소 줄이다. 이런 줄을 새 블록으로 열면 앞 상호 블록이 자기 주소를 잃는다(#38).
    if len(rest) <= 30 and _ADDRESS_SUFFIX_HINT.search(rest) and not _looks_like_sentence(rest):
        return address
    return None


def _english_address_only_line(body: str) -> bool:
    """`40-37, Yulgok-ro 1-gil, Jongno-gu, Seoul` 같은 영문 병기 주소 줄."""
    value = _squash(body)
    if not value or not re.fullmatch(r"[0-9A-Za-z\s,.'&/#\-()]+", value):
        return False
    return bool(re.match(r"^\d", value) and "," in value and re.search(r"[A-Za-z]", value))


def _mention_only(body: str) -> bool:
    if not MENTION_PATTERN.search(body):
        return False
    return not _squash(MENTION_PATTERN.sub(" ", body)).strip(" -·/|,")


def _block_line(text_line: str) -> tuple[int, str, bool]:
    """블록 나누기용으로 줄 앞 표지를 떼고 (세기, 본문, 표지 여부)를 돌려준다."""
    line = _squash(text_line)
    line = re.sub(r"^\d{1,2}:\d{2}(?::\d{2})?\s*", "", line)
    if not line:
        return 3, "", False
    if PIN_MARKER_PATTERN.match(line):
        return 0, _squash(_clean_emoji(PIN_MARKER_PATTERN.sub("", line))), True
    if NUMBER_MARKER_PATTERN.match(line):
        return 1, _squash(_clean_emoji(NUMBER_MARKER_PATTERN.sub("", line))), True
    if LIST_MARKER_PATTERN.match(line):
        return 2, _squash(_clean_emoji(LIST_MARKER_PATTERN.sub("", line))), True
    if EMOJI_PATTERN.match(line):
        stripped = _squash(EMOJI_PATTERN.sub("", line))
        body = _squash(_clean_emoji(stripped)) if 0 < len(stripped) <= 40 else ""
        return 3, body, bool(body)
    return 3, _squash(_clean_emoji(line)), False


# 블록 대표 상호 줄 앞에 붙은 번호(`1.동백횟집`·`① …`·`1️⃣ …`)를 떼는 데 쓴다.
_BLOCK_HEADER_NUMBER = re.compile(r"^(?:\d{1,2}\s*[.)]|[①-⑳❶-❿➀-➓]|[0-9]\ufe0f?\u20e3)\s*")


def _block_header_name(body: str) -> str:
    """블록을 연 줄에서 번호를 뗀 대표 상호 줄."""
    return _squash(_BLOCK_HEADER_NUMBER.sub("", body or ""))


# `3층`·`지하 1층 2호`처럼 층·호만 적은 줄. 상호 줄도 주소 줄도 아니라 블록을 열지 않는다.
_FLOOR_ONLY_LINE = re.compile(r"^(?:지하\s*)?\d{1,3}\s*(?:층|호)(?:\s+\d{1,3}\s*호)?$")


def _name_like_block_line(body: str) -> bool:
    """다음 줄이 주소일 때 새 블록을 열 자격이 있는 짧은 상호 줄인지 본다.

    #38 `1.동백횟집 / 파도소리 들리는 … / 📍 부산광역시 …`처럼 상호와 주소 사이에
    설명문·영업시간·층 표시가 있어도 그 줄이 새 블록을 열어 상호 블록이 주소를 잃지 않게
    한다. 상호다운 줄인지는 표지 이름에 쓰는 `_plausible_name` 기준을 그대로 따른다.
    """
    if not body or body.startswith("#") or _FLOOR_ONLY_LINE.fullmatch(body):
        return False
    return bool(_plausible_name(body, max_words=4))


def _place_block_spans(text: str) -> list[tuple[int, int, str]]:
    """장소 블록의 (시작 줄, 끝 줄, 대표 상호 줄) 목록.

    블록은 상호 줄에서 시작해 다음 상호 줄 전까지다. 주소만 적은 줄과 영문 병기 주소 줄·
    계정 핸들 줄은 새 블록을 시작하지 않는다.
    """
    lines = (text or "").splitlines()
    entries: list[tuple[int, str, bool]] = []
    for index, raw in enumerate(lines):
        line = re.sub(r"^\d{1,2}:\d{2}(?::\d{2})?\s*", "", _squash(raw))
        if not line:
            continue
        _rank, body, marked = _block_line(line)
        if body:
            entries.append((index, body, marked))

    starts: list[tuple[int, str]] = []
    for position, (index, body, marked) in enumerate(entries):
        if _mention_only(body) or _address_only_line(body) or _english_address_only_line(body):
            continue
        if _FLOOR_ONLY_LINE.fullmatch(body):
            continue  # `📍3층`·`• 2층` 같은 층·호 줄은 새 블록이 아니다
        if not marked:
            inline = _cited_address(body)
            numbered = bool(_NUMBERED_PLACE_LINE.match(body))
            next_is_address = (
                position + 1 < len(entries) and bool(_address_only_line(entries[position + 1][1]))
            )
            if not (inline or numbered or (next_is_address and _name_like_block_line(body))):
                continue
        starts.append((index, _block_header_name(body)))

    spans: list[tuple[int, int, str]] = []
    for order, (start, header) in enumerate(starts):
        end = starts[order + 1][0] if order + 1 < len(starts) else len(lines)
        spans.append((start, end, header))
    return spans


def _block_cited_addresses(lines: list[str], start: int, end: int) -> list[str]:
    """블록 안에서 주소로 적은 줄의 주소 목록.

    같은 블록에 도로명 주소와 함께 적은 `지번: …`은 같은 매장의 다른 표기라 도로명 주소
    하나로 합친다(#28 예커피). 지번만 적은 블록은 그 지번 주소가 이 장소의 주소다.

    주소 바로 다음 줄에 독립으로 적은 층·호(`3층`)는 그 주소에 이어 붙여 보존한다.
    주소 앞이나 설명 뒤처럼 소속이 분명하지 않으면 어느 주소에도 붙이지 않는다(P1).
    """
    entries: list[list] = []  # [주소, 지번 표기 여부]
    seen: set[str] = set()
    previous_was_address = False
    for raw in lines[start:end]:
        line = re.sub(r"^\d{1,2}:\d{2}(?::\d{2})?\s*", "", _squash(raw))
        if not line:
            continue
        _rank, body, _marked = _block_line(line)
        if not body:
            previous_was_address = False
            continue
        if _FLOOR_ONLY_LINE.fullmatch(body) or (
            not _marked and body == line and re.fullmatch(r"B[1-9]|[1-9]\d?F", body)
        ):
            # 같은 블록에서 주소 바로 뒤에 붙은 층·호만 그 주소에 연결한다.
            if previous_was_address and entries and not entries[-1][0].endswith(f" {body}"):
                entries[-1][0] = f"{entries[-1][0]} {body}"
            previous_was_address = False
            continue
        address = _cited_address(body)
        if not address:
            previous_was_address = False
            continue
        key = _address_key(address)
        if not key or key in seen:
            previous_was_address = True
            continue
        seen.add(key)
        entries.append([address, "지번" in body])
        previous_was_address = True
    primary = [address for address, is_lot in entries if not is_lot]
    lot_only = [address for address, is_lot in entries if is_lot]
    return primary or lot_only


def _place_blocks(text: str) -> list[tuple[str, list[str], str]]:
    """여러 곳 글을 장소 블록으로 나눈다.

    돌려주는 것은 (블록 원문, 블록의 주소 목록, 블록을 연 대표 상호 줄). 주소만 적은 줄과
    영문 병기 주소 줄·계정 핸들 줄은 새 블록을 시작하지 않는다.
    """
    lines = (text or "").splitlines()
    blocks: list[tuple[str, list[str], str]] = []
    for start, end, header in _place_block_spans(text):
        blocks.append((
            "\n".join(lines[start:end]),
            _block_cited_addresses(lines, start, end),
            header,
        ))
    return blocks


def _cited_address_set(text: str) -> set[str]:
    """여러 곳 글 판정에 셀, 주소로 적은 줄들의 주소 집합(공백 제거).

    `지번: …` 표기 자체를 버리지 않는다. 한 장소 블록 안에서 도로명 주소와 함께 병기된
    지번(`( 지번: … )`)만 같은 매장의 다른 표기로 보고 한 주소로 합치고, 📍상호 아래에
    지번만 적힌 블록은 그 지번을 따로 센다(지번 합성 사례).
    """
    lines = (text or "").splitlines()
    spans = _place_block_spans(text)
    values: set[str] = set()
    covered: set[int] = set()
    for start, end, _header in spans:
        covered.update(range(start, end))
        for address in _block_cited_addresses(lines, start, end):
            values.add("".join(address.split()))
    for index, raw in enumerate(lines):
        if index in covered:
            continue
        line = _squash(raw)
        if "지번" in line:
            continue
        address = _cited_address(line)
        if address:
            values.add("".join(address.split()))
    return values


def _paired_block(text: str, name: str | None) -> tuple[str, list[str]] | None:
    """대표 상호와 같은 장소 블록 하나(블록 원문, 주소 목록). 없거나 둘 이상이면 None.

    상호 근거는 블록을 연 대표 상호 줄만 본다. 블록 끝에 붙은 해시태그(`#부산로드`)나
    설명문까지 상호로 인정하면 어느 장소도 아닌 대표명이 마지막 블록 주소와 붙는다(#38).
    """
    if not text or not name or name == "이름 미확인":
        return None
    key = re.sub(r"\s+", "", name).casefold()
    if len(key) < 2:
        return None
    matches: list[tuple[str, list[str]]] = []
    for block_text, block_addresses, header in _place_blocks(text):
        header_key = re.sub(r"\s+", "", header).casefold()
        if header_key and key in header_key:
            matches.append((block_text, block_addresses))
    if len(matches) != 1:
        return None
    return matches[0]


def _paired_block_address(text: str, name: str | None) -> str | None:
    """대표 상호와 같은 장소 블록의 주소 하나. 블록을 못 찾거나 주소가 0·2개 이상이면 None."""
    matched = _paired_block(text, name)
    if matched is None or len(matched[1]) != 1:
        return None
    return matched[1][0]


def _paired_block_text(text: str, name: str | None) -> str | None:
    """대표 상호와 같은 장소 블록의 문장 원문. 여러 곳 글에서 요약·역이 다른 장소를 섞지 않게 한다."""
    matched = _paired_block(text, name)
    return matched[0] if matched else None


# --- 비장소 게시물 가드 (11차 A, 2026-12-18) ---
# 실측 #8(에그타르트 만드는 과정): 캡션에 `빵만드는 영상`이 있고 주소가 없는데도
# 해시태그 `#몽스베이커리 #분당맛집`으로 이름·지역·exact 좌표가 만들어져, 확인 없이 저장하면
# 가장 위험한 오인(장소 아닌데 장소로 저장)이 될 수 있었다. 레시피·제작 과정·제품 홍보
# 신호가 있고 명시 주소·지도 매칭이 없으면 해시태그만으로 확정하지 않는다.
_RECIPE_PROCESS_SIGNAL = re.compile(
    r"레시피|빵\s*만드는|만드는\s*(?:법|과정|영상|방법)|만들기\s*(?:과정|영상)?|만드는\s*중|"
    r"홈\s*베이킹|베이킹\s*(?:영상|과정|레시피|클래스)|반죽\s*(?:과정|영상)?|재료\s*(?:준비|소개|목록)|"
    r"오븐에?\s*굽|굽는\s*(?:법|과정|영상)|제조\s*(?:과정|영상|법)|조리\s*(?:과정|법|영상)|"
    r"how\s*to\s*make|\brecipe\b|\bno[- ]?bake|\bbaking\b",
    re.I,
)
_PRODUCT_PROMO_SIGNAL = re.compile(
    r"신제품|신상\s*(?:출시|품목)|제품\s*(?:소개|홍보|출시)|출시\s*(?:기념|예정)|한정\s*판매|"
    r"판매\s*(?:시작|개시)|구매\s*(?:처|문의)|택배\s*(?:발송|주문)|협찬|광고|제공\s*받|"
    r"증정|할인\s*(?:코드|쿠폰)|쿠폰\s*코드|프로모션\s*코드|\bpromo\s*code\b",
    re.I,
)
# 14차 P0: 캡션에 `레시피`라는 낱말이 없어도 `재료 : …` 줄이나 `1. … 볶는다/굽는다` 같은
# 조리 순서가 있으면 레시피 글이다. 이름이 같다는 이유만으로 비장소 가드를 풀지 않도록
# `_non_place_signal`이 이 신호도 `recipe`로 본다.
_RECIPE_INGREDIENT_SIGNAL = re.compile(
    r"(?:^|\n)\s*[^\w\s]{0,3}\s*재료\s*(?::|：|\n)",
)
_RECIPE_STEP_SIGNAL = re.compile(
    r"(?:^|\n)\s*(?:[①-⑳❶-❿➀-➓]|\d{1,2}\s*[.)])\s*[^\n]{0,40}"
    r"(?:굽는다|굽기|볶는다|볶기|볶아|끓인다|끓이|끓여|섞는다|섞어|넣고|넣어|삶아|익힌다|익혀|"
    r"약불|중불|강불|향을\s*내|에멀젼|유화|플레이팅|만들기|먹기|드세요)",
    re.I,
)
NON_PLACE_WARNING = "레시피·제품 소개 게시물이에요. 가게로 저장할 곳인지 확인해 주세요."


def _has_recipe_content_signal(caption: str) -> bool:
    return bool(_RECIPE_INGREDIENT_SIGNAL.search(caption) or _RECIPE_STEP_SIGNAL.search(caption))


def _non_place_signal(text: str | None) -> str | None:
    """레시피·제작 과정(`recipe`)이나 제품 홍보(`promo`) 신호. 없으면 None.

    레시피 신호는 해시태그를 뗀 본문에서만 본다("#불닭볶음면레시피" 같은 메뉴 태그가
    정상 식당 게시물을 레시피 글로 오인하지 않게). 재료 목록·조리 순서도 레시피 신호다.
    """
    value = text or ""
    if not value:
        return None
    caption = HASHTAG_PATTERN.sub(" ", value)
    if _RECIPE_PROCESS_SIGNAL.search(caption) or _has_recipe_content_signal(caption):
        return "recipe"
    if _PRODUCT_PROMO_SIGNAL.search(value):
        return "promo"
    return None


def _address_region_compatible(
    guess: str | None,
    address: str | None,
    address_region: str | None,
    *,
    lat: float | None = None,
    lng: float | None = None,
) -> bool:
    """캡션·해시태그의 지역 추정이 검증된 주소의 행정구역과 충돌하는가(11차 C).

    시·도 이름(`대전`)이 주소 안에 있거나, `중리동`·`봉명동` 같은 법정동이거나,
    같은 구·동이면 충돌이 아니다. 상권 사전의 동네 이름(`성수동`·`광안리`)은 좌표로
    확인한다 — 검증된 좌표에서 15km 안이면 같은 동네이고(광안리 ↔ 부산 수영구),
    멀면 충돌이다(성수동 ↔ 대전 대덕구). 그 밖에 서로 다른 동네를 가리키면 충돌로 본다.
    """
    if not guess:
        return True
    value = normalize_region(guess) or guess
    if not address_region:
        return True
    if value == address_region:
        return True
    body = address or ""
    if value in body:
        return True
    if value in area_lexicon.LEGAL_DONGS:
        return True
    guess_core = re.sub(r"(?:동|읍|면|가)$", "", value)
    region_core = re.sub(r"(?:구|시|군|동|읍|면)$", "", address_region)
    if guess_core == region_core:
        return True
    if value in geocode.DISTRICTS:
        if lat is not None and lng is not None:
            center = geocode.district_coords(value)
            if center and _distance_km(lat, lng, center[0], center[1]) <= 15.0:
                return True
            if center:
                return False
        # 좌표가 없어 거리를 확인하지 못하면(오프라인 등) 충돌로 단정하지 않는다 — 주소 라벨을 쓴다.
        return True
    if re.search(r"(?:구|시|군)$", value):
        # 구·시급 행정구역이 주소와 다르면 충돌이다.
        return False
    # 사전에 없는 동네 별칭은 충돌로 단정하지 않는다.
    return True


def _specific_neighborhood(value: str | None) -> bool:
    """시·도보다 좁은 동네 라벨 후보인가(`연남동`·`성수동`). `대전`·`제주시`는 아니다."""
    if not value or _broad_region(value):
        return False
    if value in area_lexicon.LEGAL_DONGS:
        return True
    return bool(re.search(r"(?:동|읍|면|가)$", value)) and value in geocode.DISTRICTS


def _category_from(text: str) -> tuple[str, float]:
    scores: dict[str, int] = {}
    for category, words in CATEGORY_RULES:
        score = sum(_keyword_count(text, word) for word in words)
        if score:
            scores[category] = score
    if not scores:
        return "기타", 0.0
    ranked = sorted(scores.items(), key=lambda item: item[1], reverse=True)
    best, best_score = ranked[0]
    confidence = min(1.0, 0.35 + 0.2 * best_score)
    return best, confidence


def _keyword_count(text: str, word: str) -> int:
    """키워드 등장 횟수. 한 글자 키워드(`바`)는 조각과 정확히 같을 때만 센다.

    `text.count("바")`는 `바다뷰`·`바닐라라떼`·`쿠바`를 술집으로 오분류했다(5차 점검 F5).
    `categories.py`의 "한 글자 키워드는 조각과 같을 때만" 규칙과 맞춘다. 다만 `빵`은
    `소금빵`·`단팥빵`처럼 음식 이름 안에서도 베이커리 신호라 그대로 센다.
    """
    if len(word) > 1 or word in _SINGLE_CHAR_SUBSTRING_WORDS:
        return text.count(word)
    return len(re.findall(rf"(?<![가-힣A-Za-z]){re.escape(word)}(?![가-힣A-Za-z])", text))


# 음식 복합어 안에서도 의미가 바뀌지 않는 한 글자 키워드.
_SINGLE_CHAR_SUBSTRING_WORDS = {"빵"}


def _category_detail_from(text: str, hashtag_details: list[str] | None = None) -> str | None:
    """표준 카테고리 아래의 세부 업종(술집·베이커리·브런치·전시·팝업 등).

    `category` 값은 그대로 두고 보조 힌트로만 쓴다.
    """
    counts: dict[str, int] = {}
    for detail, _category, words in CATEGORY_DETAIL_RULES:
        score = sum(text.count(word) for word in words)
        if score:
            counts[detail] = counts.get(detail, 0) + score
    for detail in hashtag_details or []:
        counts[detail] = counts.get(detail, 0) + 2
    if not counts:
        return None
    return sorted(counts.items(), key=lambda item: (-item[1], CATEGORY_DETAIL_ORDER.index(item[0])))[0][0]


def _category_for_detail(detail: str | None) -> str | None:
    for name, category, _words in CATEGORY_DETAIL_RULES:
        if name == detail:
            return category
    return None


MENU_NAME_PREFIX = re.compile(r"^(?:가격|금액|판매가|메뉴|대표\s*메뉴|추천\s*메뉴|시그니처)\s*[:：\-]?\s*")
MENU_PRICE_NO_WON = re.compile(
    r"([가-힣A-Za-z][가-힣A-Za-z0-9·&+() ]{1,18}?)\s+(\d{1,3}(?:,\d{3})+)"
    r"(?!\s*(?:원|명|개|번|년|월|일|시|분|km|g|ml))"
)
# 캡션 문장이 가격 패턴에 걸려 메뉴 이름 자리에 들어오는 조각(2026-12-24 T6 실서버:
# `여수에서 인사되는곳 장어구이 2인 40,000원` / `도 일단 안주값이 식사와 함께 둘이 40,000원`).
# 짧은 명사구인 진짜 메뉴 이름은 건드리지 않도록, 두 단어 이상이면서 문장 연결·부사의
# 흔적이 있는 후보만 버린다.
MENU_FRAGMENT_WORDS = frozenset({
    "일단", "약", "정도", "함께", "같이", "그냥", "먼저", "진짜", "너무", "완전", "대박",
    "여기", "이곳", "저기", "이제", "다시", "그리고", "하지만", "그래서",
})
MENU_PARTICLE_WORDS = frozenset({
    "도", "이", "가", "은", "는", "을", "를", "와", "과", "의", "에", "로", "만", "또", "더", "및",
})
MENU_FRAGMENT_SUFFIX = re.compile(
    r"(?:에서|으로|에게|한테|부터|까지|처럼|같이|해서|하면|되는곳|하는곳)$"
)
MENU_QUOTES = "\"'“”‘’`"


def looks_like_menu_fragment(name: str) -> bool:
    """메뉴 이름 자리에 들어온 문장 조각인지 본다(두 단어 이상일 때만)."""
    tokens = (name or "").split()
    if len(tokens) < 2:
        return False
    return any(
        token in MENU_FRAGMENT_WORDS
        or token in MENU_PARTICLE_WORDS
        or MENU_FRAGMENT_SUFFIX.search(token)
        for token in tokens
    )


def _menus_from(text: str, *, priced_only: bool = False) -> list[dict[str, Any]]:
    menus: list[dict[str, Any]] = []
    seen: set[str] = set()
    conflicting: set[str] = set()

    def add(raw_name: str, price: int | None) -> None:
        if priced_only and price is None:
            return
        name = MENU_NAME_PREFIX.sub("", _squash(raw_name)).strip(f" ·-/|:,{MENU_QUOTES}")
        if not name or len(name) < 2:
            return
        if looks_like_menu_fragment(name):
            return
        if re.search(r"(?:likes|comments|좋아요|댓글|팔로우|할인|쿠폰|배송비|입장료|영업시간|웨이팅|예약금)", name, re.I):
            return
        if re.search(r"\d+\s*(?:년|월|일|시|분|명|개)(?:\s|$)", name):
            return
        if re.fullmatch(r"[\d\-\s.,]+", name):  # 전화번호/날짜/좋아요 수
            return
        if name in ("가격", "메뉴", "금액", "판매가", "대표", "추천", "시그니처", "영업시간", "영업", "주소", "위치"):
            return
        if priced_only and (name.endswith(("예요", "이에요", "입니다", "했어요", "있어요", "합니다")) or
                            re.search(r"(?:할인|쿠폰|이벤트|총액|이상 구매)", name)):
            return
        key = name.casefold()
        if key in seen:
            if priced_only and any(menu["name"].casefold() == key and menu["price"] != price for menu in menus):
                conflicting.add(key)
            return
        seen.add(key)
        menus.append({"name": name, "price": price})

    # (a) "이름 12,000원" 패턴
    for match in PRICE_PATTERN.finditer(text):
        if not re.search(r"(?:₩|￦|원\s*$|won\s*$|KRW\s*$)", match.group(), re.I):
            continue
        raw_price = int(match.group(2).replace(",", ""))
        if not 1_000 <= raw_price <= 300_000:
            continue
        # "영업 3,000일째"·"3,000명 한정"처럼 가격이 아닌 숫자
        tail = text[match.end():]
        if tail[:1] in ("일", "월", "년", "시", "분", "명", "개", "번", "째") or (
            priced_only and re.match(r"\s*(?:부터|이상|이하|대\b|~|～)", tail)
        ):
            continue
        add(match.group(1), raw_price)

    # (b) 메뉴 라벨 아래 목록 ("아메리카노 · 크림라떼" 처럼 가격 없는 나열도 허용)
    label = re.search(r"^[\s>·\-]*(?:추천\s*메뉴|대표\s*메뉴|오늘의\s*메뉴|메뉴|시그니처|MENU)\s*[:：]\s*(.+)$", text, re.I | re.M)
    if label:
        chunk = label.group(1)
        # 천 단위 쉼표를 메뉴 구분자로 쓰지 않는다.
        for part in re.split(r"[·/|\n]|(?<!\d),|,(?!\d)", chunk):
            candidate = _squash(part)
            priced = PRICE_PATTERN.fullmatch(candidate) if priced_only else PRICE_PATTERN.search(candidate)
            if priced:
                price = int(priced.group(2).replace(",", ""))
                if 1_000 <= price <= 300_000:
                    add(candidate[: priced.start(2)], price)
                    continue
            candidate = re.sub(r"\s*\d[\d,]*\s*원?$", "", candidate).strip()
            if not 2 <= len(candidate) <= 18:
                continue
            if any(word in candidate for word in ("메뉴", "추천", "영업", "위치", "주소", "예약", "예요", "입니다", "이에요", "원이")):
                continue
            if candidate.endswith(("요", "다", "까", "죠")):
                continue
            add(candidate, None)

    # (c) 메뉴 라벨이 있을 때만 `아메리카노 5,500`처럼 "원"을 뺀 가격을 받는다.
    if label and not priced_only:
        for match in MENU_PRICE_NO_WON.finditer(text):
            price = int(match.group(2).replace(",", ""))
            if 1_000 <= price <= 300_000:
                add(match.group(1), price)

    return [menu for menu in menus if menu["name"].casefold() not in conflicting][:5]


def stored_post_menus(place: dict[str, Any]) -> list[dict[str, Any]]:
    """예전 저장본도 게시물 텍스트에 같은 이름·가격이 있는 메뉴만 보여 준다."""
    menus = place.get("menus") or []
    if detect_source_platform(place.get("source_url")) not in _POST_IMAGE_DOMAINS:
        return menus
    evidence = _menus_from(place.get("source_text") or "", priced_only=True)
    confirmed = {(menu["name"].casefold(), menu["price"]) for menu in evidence}
    return [menu for menu in menus if isinstance(menu, dict) and isinstance(menu.get("name"), str)
            and (menu["name"].strip().casefold(), menu.get("price")) in confirmed]


def _tags_from(text: str, hashtags: list[str], category: str) -> list[str]:
    tags: list[str] = []
    haystacks = hashtags + [text]
    for tag in TAG_VOCAB:
        for token, mapped in TAG_KEYWORDS.items():
            if mapped != tag:
                continue
            if any(token in h for h in haystacks):
                tags.append(tag)
                break
    if not tags:
        default = {"카페": "커피", "술집": "술집"}.get(category)
        if default:
            tags.append(default)
    # 해시태그에 정확히 표준 태그가 있는 경우 우선
    for tag in TAG_VOCAB:
        if any(h == tag for h in hashtags) and tag not in tags:
            tags.insert(0, tag)
    deduped = list(dict.fromkeys(tags))
    return deduped[:5]


def _summary_from(
    text: str, name: str | None, region: str | None, category: str, source_label: str | None = None
) -> str:
    sentences = re.split(r"[.。!?\n]", _strip_noise(text))
    best = ""
    for sentence in sentences:
        candidate = _squash(sentence)
        if not 10 <= len(candidate) <= 80:
            continue
        if any(word in candidate for word in ("메뉴", "가격", "영업", "주차", "예약", "문의", "주소", "위치")):
            continue
        if _address_from(candidate):
            continue
        if re.search(r"\d[\d,]*\s*원", candidate):  # 가격 나열 문장은 소개로 쓰지 않는다
            continue
        if len(candidate) > len(best):
            best = candidate
    if best:
        return best
    parts = [part for part in (region, category) if part]
    if parts:
        return f"{' '.join(parts)}에서 발견한 장소"
    return f"{source_label}에서 저장한 장소" if source_label else "인스타에서 저장한 장소"


LABEL_ADDRESS_PATTERN = re.compile(r"(?:주소|위치|오시는\s*길|주소지)\s*[:：]?\s*([^\n|]{6,60})", re.M)
LABEL_STOP_WORDS = re.compile(r"(?:영업|전화|연락|문의|휴무|주차|예약|메뉴|가격|시간|☎|T\.)")


# `댓글로 2026`처럼 문장 조각을 도로명으로 읽지 않게 하는 흔한 단어(7차 추출 보완 5).
ROAD_NAME_STOPWORDS = {
    "댓글로", "바로", "서로", "따로", "우리", "이런", "그런", "저런", "하러", "오러", "가러",
    "이러", "저러", "모두", "다시", "빨리", "많이", "같이", "제대로",
}


def _loose_address(text: str) -> str | None:
    """시·도가 빠진 도로명/지번 주소도 받는다. `성수이로 78 2층`, `성수동2가 272-1`.

    "을지로2가"·"성수동 3번 출구"처럼 주소가 아닌 숫자를 붙잡지 않도록 뒤를 막는다.
    다만 `해맞이해안로 486 월정에비뉴`처럼 다음 단어가 `월`로 시작하면 486을 48로
    자르지 않는다. `월`·`년` 같은 글자는 뒤에 한글이 이어지면 단위가 아니라 단어의
    첫 글자이기 때문이다(7차 추출 보완 1).
    """
    # 가격(`세트로 31,000원`)·수량(`2층에`·`62가지`·`1년을`) 뒤의 숫자를 번지로 보지 않는다.
    tail = (
        r"(?!\d)(?![층호원개년월가지])(?!\s*[,.]\s*\d)"
        # 메뉴 수량은 주소가 아니다. '78 피스빌딩'처럼 건물명이 이어질 때는 유지한다.
        r"(?![ \t]*피스(?:에|를|로|씩|만|가|도|와|는|부터|짜리)?(?![가-힣]))"
        r"(?!\s*(?:원|가|번|층|개|명|분|시|일|년|월|호선)(?![가-힣]))"
    )
    road = re.search(
        rf"((?:[가-힣]{{2,10}}(?:구|시|군)\s+)?[가-힣]{{1,10}}[가-힣0-9]{{0,6}}(?:로|길)\s*\d{{1,5}}(?:-\d{{1,5}})?{tail}(?:\s*\d{{1,3}}층)?)",
        text or "",
    )
    if road:
        value = _squash(road.group(1)).strip(" ,")
        if len(value) >= 5 and value.split()[0] not in ROAD_NAME_STOPWORDS:
            return value
    lot = re.search(
        rf"([가-힣]{{2,10}}\d{{0,2}}(?:동|읍|면|리)\s*(?:\d{{1,4}}가\s*)?\d{{1,5}}(?:-\d{{1,5}})?{tail})",
        text or "",
    )
    if lot:
        value = _squash(lot.group(1)).strip(" ,")
        if len(value) >= 6:
            return value
    return None


def _full_address(text: str) -> str | None:
    """시·도로 시작하는 정식 도로명·지번 주소만."""
    for pattern in ADDRESS_PATTERNS:
        match = pattern.search(text or "")
        if not match:
            continue
        address = _squash(match.group(1)).strip(" ,")
        if len(address) >= 8:
            return address
    return None


def _labeled_address(text: str) -> str | None:
    """`주소: 성동구 성수이로 78` 처럼 라벨 뒤에 온 주소."""
    match = LABEL_ADDRESS_PATTERN.search(text or "")
    if not match:
        return None
    value = _squash(LABEL_STOP_WORDS.split(match.group(1))[0]).strip(" ,-·/")
    if len(value) < 6:
        return None
    return _full_address(value) or _loose_address(value)


def _address_split(text: str) -> tuple[str, str | None]:
    """한 줄에서 주소를 떼어 낸다. (주소 뺀 나머지, 주소)"""
    address = _full_address(text)
    if address:
        return _squash(text.replace(address, " ")), address
    for match in re.finditer(r"[\(\[]([^\)\]]{6,40})[\)\]]", text or ""):
        inner = _full_address(match.group(1)) or _loose_address(match.group(1))
        if inner:
            rest = _squash(f"{text[: match.start()]} {text[match.end():]}")
            return rest, inner
    loose = _loose_address(text)
    if loose:
        return _squash(text.replace(loose, " ")), loose
    return text, None


def _address_from(text: str) -> str | None:
    """정식 주소 → 라벨 주소 → 시·도가 빠진 주소 순으로 찾는다.

    인스타 캡션은 `성수이로 78 2층`처럼 시·도를 생략하는 경우가 흔하다.
    """
    return _full_address(text) or _labeled_address(text) or _loose_address(text)


def _cited_address(line: str) -> str | None:
    """본문이 **주소로 적은 줄**의 주소만 돌려준다(여러 곳 글 판정용).

    실측 #8(`나랑가`) 첫 줄 `오도로 10피스에 4만원망원동 인생 참치초밥집`에서
    `_loose_address`가 `오도로 10`을 주소로 읽었다. 진짜 주소를 적은 `📍 서울 마포구
    성미산로 71 1층` 줄과 함께 두 곳으로 세어져, 한 곳뿐인 게시물이 `여러 곳(2곳)`으로
    오인되고 exact 좌표가 approx로 떨어졌다(12차 #8). 문장 속에서 우연히 걸린 주소는
    주소를 적은 줄이 아니므로 세지 않는다.

    - 시·도로 시작하는 정식 주소, `주소:`·`📍` 라벨 주소는 그대로 인정한다.
    - 시·도를 생략한 주소는 그 줄이 주소만으로 이루어졌을 때만(`서울` 없이
      `성수이로 78 2층`) 인정한다. 상호가 붙어 있어도 `상호 성수이로 78`처럼 짧으면 인정한다.
    """
    stripped = _ADDRESS_LINE_MARKER.sub("", line or "").strip()
    full = _full_address(stripped) or _labeled_address(stripped)
    if full:
        return full
    loose = _loose_address(stripped)
    if not loose:
        return None
    # 주소를 뺀 나머지가 짧은 꼬리(상호·층수·이모지)면 주소 줄로 본다.
    rest = re.sub(r"[\s,·/()\[\]{}<>'\"~!?+:;*※-]+", "", _squash(stripped.replace(loose, " ")))
    return loose if len(rest) <= 6 else None


def _station_from(text: str) -> dict[str, str | None]:
    """"2호선 성수역 3번 출구" 같은 지하철 정보를 찾는다."""
    for match in STATION_PATTERN.finditer(text):
        name = match.group(1)
        if name in STATION_BLACKLIST or len(name) < 2:
            continue
        # `부산광역시`·`강남지역`처럼 역으로 끝나는 행정구역·일반 명사 조각은 역이 아니다(#38).
        if name.endswith(("광역", "지역", "무역", "번역", "업무영역", "출입구역")):
            continue
        # 구역 안내는 건너뛰되 대구 역명과 '홍대입구역' 같은 입구역은 보존한다.
        if name.endswith("구역") and name not in {"대구역", "동대구역", "서대구역"}:
            if not (len(name) > 3 and name.endswith("입구역")):
                continue
        prefix = text[max(0, match.start(1) - 2): match.start(1)]
        if prefix.endswith("지하철") or prefix.endswith("기차"):
            continue
        # "판교역로"처럼 도로명에 섞인 "역"은 역이 아니다.
        if text[match.end(): match.end() + 1] in ("로", "길"):
            continue
        window = text[max(0, match.start() - 12): match.start()]
        line_match = LINE_PATTERN.search(window) or LINE_PATTERN.search(text[max(0, match.start() - 2): match.end() + 12])
        exit_number = match.group(2)
        return {
            "station": name,
            "line": line_match.group(1) if line_match else None,
            "exit": f"{exit_number}번 출구" if exit_number else None,
        }
    return {"station": None, "line": None, "exit": None}


def _station_label(info: dict[str, str | None]) -> str | None:
    parts = [part for part in (info.get("line"), info.get("station"), info.get("exit")) if part]
    return " ".join(parts) or None


def _confidence_score(
    *,
    name_source: str,
    region: str | None,
    category_conf: float,
    menus: list[dict[str, Any]],
    tags: list[str],
    lat: float | None,
    seek_text: bool,
    name_confidence: float | None = None,
) -> tuple[float, float]:
    """(가게명 신뢰도, 전체 confidence). AI 보완 전후에 같은 식으로 다시 계산한다.

    `name_confidence`는 `_name_strength`가 낸 값(의심 표지 이름은 0.5)이다. 넘기지 않으면
    근거별 표를 그대로 쓴다.
    """
    name_conf = NAME_CONFIDENCE.get(name_source, 0.2) if name_confidence is None else name_confidence
    score = 0.0
    score += 0.35 * name_conf
    score += 0.15 * (1.0 if region else 0.0)
    score += 0.2 * category_conf
    score += 0.15 * (1.0 if menus else 0.0)
    score += 0.1 * (min(len(tags), 3) / 3)
    score += 0.05 * (1.0 if lat is not None else 0.0)
    if seek_text:
        score *= 0.75
    return name_conf, round(min(0.99, score), 2)


def _price_range_from(menus: list[dict[str, Any]]) -> dict[str, Any] | None:
    prices = [item["price"] for item in menus if isinstance(item.get("price"), int)]
    if not prices:
        return None
    low, high = min(prices), max(prices)
    label = f"{low:,}원" if low == high else f"{low:,}~{high:,}원"
    return {
        "min": low,
        "max": high,
        "avg": round(sum(prices) / len(prices)),
        "count": len(prices),
        "label": label,
    }


# --------------------------------------------------------------------------- #
# 3. 공개 API
# --------------------------------------------------------------------------- #
def extract_place(
    url: str | None = None,
    text: str | None = None,
    fetcher: MetaFetcher | None = None,
    allow_network: bool | None = None,
    searcher: PlaceSearcher | None = None,
    oembed_fetcher: OEmbedFetcher | None = None,
    instagram_oembed_fetcher: OEmbedFetcher | None = None,
    allow_ai: bool | None = None,
    before_ai: Callable[[], None] | None = None,
) -> dict[str, Any]:
    """링크/본문 -> 장소 초안.

    출처(인스타·유튜브·블로그·지도·일반 웹)를 먼저 판별하고, 그 출처에 맞는
    메타·본문·구조화 데이터(JSON-LD)에서 가게 정보를 모은다. 지도 공유 링크는
    장소 id로 장소 검색 API를 한 번 거쳐 이름·주소·좌표를 확정한다.
    유튜브는 HTML 메타가 비면 공식 oEmbed로 제목·설명을 보충한다.
    애매한 결과(이름 미확인·confidence < 0.75·exact 좌표 없음)만 `OPENAI_API_KEY`가
    있을 때 `ai_extractor`로 한 번 보완한다(확실하면 AI 미호출로 비용 0).
    `allow_ai=False`면 보완하지 않는다(이미 비전으로 읽은 캡처 등).
    `before_ai`는 OpenAI를 실제로 부르기 **직전**에 부르는 콜백이다(수익화: AI 일일 한도).
    콜백이 예외를 던지면 그대로 전파되어 호출부가 한도 초과(429)로 답한다.
    """
    fetcher = fetcher or fetch_page_meta
    searcher = searcher or geocode.search_places
    # 13차 P1: 단계별 소요 시간(링크 수집 / 지도 검색 / AI)을 응답에 남긴다. 화면 문구에는
    # 쓰지 않고, 재측정·병목 분석에만 쓴다(측정하려고 따로 계측 빌드를 만들지 않게).
    stage_ms: dict[str, float] = {"fetch": 0.0, "map": 0.0, "ai": 0.0}
    _started_at = time.perf_counter()

    def _timed_map_call(fn: Any) -> Any:
        def timed(*args: Any, **kwargs: Any) -> Any:
            _started = time.perf_counter()
            try:
                return fn(*args, **kwargs)
            finally:
                stage_ms["map"] += (time.perf_counter() - _started) * 1000

        return timed

    searcher = _timed_map_call(searcher)
    # oEmbed는 직접 주입한 함수가 있거나, 네트워크가 허용된 설정에서만 부른다.
    # `GEOCODE_PROVIDER=offline`(테스트·CI)이면 메타 요청조차도 하지 않는 규칙을 지킨다.
    oembed_allowed = oembed_fetcher is not None or (
        allow_network is not False and geocode.provider_setting() != "offline"
    )
    oembed_fetcher = oembed_fetcher or fetch_youtube_oembed
    instagram_oembed = instagram_oembed_fetcher or fetch_instagram_oembed
    # 인스타 oEmbed 도 같은 규칙으로 허용 여부를 따진다(직접 주입했거나 네트워크가 허용된 설정).
    instagram_oembed_allowed = oembed_allowed or instagram_oembed_fetcher is not None
    warnings: list[str] = []

    raw_url = (url or "").strip() or None
    source_url = normalize_source_url(raw_url) if raw_url else None
    platform = detect_source_platform(source_url or raw_url)
    source_label = SOURCE_LABELS.get(platform, SOURCE_LABELS["web"])
    # 좌표는 원본 링크의 쿼리에만 있을 수 있으므로 정규화 전 링크도 함께 본다.
    reference = _merge_reference(place_reference(raw_url), place_reference(source_url))
    raw_text = (text or "").strip()

    fetched_source = "none"
    meta: dict[str, str] = {}
    json_ld: dict[str, Any] | None = None
    resolved: dict[str, Any] | None = None
    oembed: dict[str, Any] | None = None

    if source_url:
        fetch_result = fetcher(source_url) or {}
        meta = fetch_result.get("meta") or {}
        page = fetch_result.get("html") or ""
        final_url = (fetch_result.get("final_url") or "").strip()
        if final_url:
            # 지도 단축 링크는 같은 플랫폼으로 풀려도 최종 링크의 장소 ID를 읽는다.
            expanded = detect_source_platform(final_url)
            expanded_map = expanded in ("kakao_map", "naver_map", "google_map") and not reference.get("canonical_place_key")
            expanded_tiktok = expanded == "tiktok" and _tiktok_post_path(final_url)
            if expanded not in ("none", "web") and (expanded != platform or expanded_map or expanded_tiktok):
                platform = expanded
                source_label = SOURCE_LABELS.get(platform, SOURCE_LABELS["web"])
                source_url = normalize_source_url(final_url)
                reference = _merge_reference(reference, place_reference(final_url))
        ok = bool(fetch_result.get("ok"))
        description = meta.get("og:description") or meta.get("twitter:description") or meta.get("description") or ""
        title = meta.get("og:title") or meta.get("title") or ""
        json_ld = parse_json_ld(page)

        if platform == "instagram":
            caption, fetched_source, oembed = _instagram_caption_from_fetch(
                fetch_result,
                source_url,
                oembed_allowed=instagram_oembed_allowed,
                oembed_fetcher=instagram_oembed,
            )
            if caption:
                raw_text = (raw_text + "\n" + caption).strip()
            else:
                warnings.append(INSTAGRAM_BLOCKED_WARNING)
        elif platform == "youtube":
            video_text = _youtube_text(title, page, description)
            # HTML 메타가 비었거나 제한(로그인·봇 차단)이면 공식 oEmbed로 제목을 보충한다.
            meta_missing = not ok or not _squash(title) or not _squash(description) or not video_text
            if meta_missing and oembed_allowed:
                video_id = youtube_video_id(source_url or raw_url)
                if video_id:
                    oembed = oembed_fetcher(f"https://www.youtube.com/watch?v={video_id}") or {}
                    if oembed.get("ok") and oembed.get("title"):
                        title = str(oembed["title"])
                        meta = {**meta, "og:title": title}
                        video_text = _youtube_text(title, page, description)
            if video_text:
                raw_text = (raw_text + "\n" + video_text).strip()
                if oembed and oembed.get("ok"):
                    fetched_source = "youtube_oembed"
                else:
                    fetched_source = "youtube_og" if ok else "youtube_partial"
            else:
                fetched_source = "youtube_failed"
                warnings.append("유튜브 영상 설명을 읽지 못했어요. 영상 제목이나 설명을 붙여넣으면 더 정확해져요.")
        elif platform == "naver_blog":
            blog_text = _blog_text(title, description, page)
            if blog_text:
                raw_text = (raw_text + "\n" + blog_text).strip()
                fetched_source = "naver_blog_og" if ok else "naver_blog_partial"
            else:
                fetched_source = "naver_blog_blocked"
                warnings.append("네이버 블로그 본문을 읽지 못했어요. 글 제목이나 본문을 붙여넣으면 더 정확해져요.")
        elif platform in ("tiktok", "facebook", "threads", "x"):
            # 프로필 제목·작성자 이름을 장소로 쓰지 않고 게시물의 공개 설명만 분석한다.
            post_available = ok and (platform != "tiktok" or _tiktok_post_path(source_url))
            social_text = _caption_from_description(description) if post_available and description else ""
            if platform == "tiktok":
                social_text = re.sub(r"^[^\n]{0,100}?\bon TikTok\s*[:：]\s*", "", social_text, flags=re.I)
            if re.match(
                r"^(?:watch the latest (?:videos?|posts?)|log in or sign up|join (?:tiktok|facebook)\b)",
                social_text,
                re.I,
            ):
                social_text = ""
            if social_text:
                raw_text = (raw_text + "\n" + social_text).strip()
                fetched_source = f"{platform}_og"
            else:
                fetched_source = f"{platform}_blocked"
                warnings.append(f"{source_label} 게시물 설명을 읽지 못했어요. 캡션이나 가게 주소를 붙여넣어 주세요.")
        elif platform == "google_map":
            map_name = re.sub(r"\s*[-–|]\s*Google\s+(?:Maps|지도)\s*$", "", title, flags=re.I)
            if not ok or not _valid_name(map_name):
                place = re.search(r"/maps/place/([^/?#]+)", source_url)
                map_name = unquote_plus(place.group(1)) if place else ""
            if _valid_name(map_name):
                raw_text = "\n".join(part for part in (raw_text, f"상호: {map_name}", description if ok else "") if part)
                fetched_source = "google_map_og"
            else:
                fetched_source = "google_map_blocked"
                warnings.append("구글 지도에서 장소 정보를 확인하지 못했어요. 가게 이름이나 주소를 붙여넣어 주세요.")
        elif platform in ("kakao_map", "naver_map"):
            map_hint = "\n".join(part for part in (_clean_map_title(title), description) if part)
            if not map_hint and reference.get("name_hint"):
                map_hint = str(reference["name_hint"])
            if map_hint:
                raw_text = (raw_text + "\n" + map_hint).strip()
            fetched_source = "map_page" if ok else "map_page_partial"
        else:  # web
            web_text = _web_text(title, description, page, json_ld)
            if json_ld or web_text:
                raw_text = (raw_text + "\n" + web_text).strip()
                fetched_source = "web_jsonld" if json_ld else ("web_og" if ok else "web_partial")
            else:
                fetched_source = "web_blocked"
                if fetch_result.get("reason") == "network":
                    warnings.append("링크를 여는 데 실패했어요. 본문을 붙여넣어 주세요.")
                else:
                    warnings.append("링크에서 장소 정보를 찾지 못했어요. 본문을 붙여넣어 주세요.")

    if platform == "youtube":
        raw_text = _strip_video_noise(raw_text)

    stage_ms["fetch"] = (time.perf_counter() - _started_at) * 1000
    place_text = "\n".join(line for line in raw_text.splitlines() if not _PROMOTION_LINE.search(line))
    body = _strip_noise(place_text)
    hashtags = _hashtags(raw_text)
    hashtag_hints = _hashtag_hints(hashtags)

    # 여러 곳 글 판정은 상호·주소 짝짓기와 뒤쪽 신호 계산에 모두 쓰이므로 먼저 한 번만 계산한다.
    # `지번: …`은 같은 매장 병기(한 블록)일 때만 합치고, 다른 블록의 지번 주소는 따로 센다.
    cited_addresses = _cited_address_set(place_text)
    multiple_addresses = len(cited_addresses) > 1
    multiple_names = _multi_place_names(place_text)
    multiple_places = (
        multiple_addresses
        or _looks_like_multi_place(place_text)
        or _multiple_marker_places(place_text)
    )

    # --- 가게명 ---
    hint_name, hint_region, hint_source = _platform_name_hint(platform, meta, json_ld, None)
    name: str | None = None
    region_hint: str | None = None
    address_hint: str | None = None
    name_source = "fallback"
    # 작성자가 캡션에 직접 적은 상호(라벨·괄호·📍#태그). 지도 검색이 이것을 덮어쓰지 못한다(②).
    explicit_name: str | None = None
    explicit_source: str | None = None

    # `상호명:`·`매장: #X` 라벨은 작성자가 상호를 직접 밝힌 자리다. 가장 먼저 본다.
    label_name = _name_from_label(place_text)
    if label_name:
        name, name_source = label_name, "label"
        explicit_name, explicit_source = label_name, "label"

    # `위치:`·`매장:` 라벨에 상호를 같이 적은 줄을 본다(이름+주소를 한 줄에 쓰는 표기).
    if not name:
        label_place_name = _name_from_place_label(place_text)
        if label_place_name:
            name, name_source = label_place_name, "label"
            explicit_name, explicit_source = label_place_name, "label"

    # 첫 줄이 문장이면 줄 끝 `#상호`가 작성자가 단 가게 태그다(#26 숲길정육점).
    if not name:
        headline_name = _name_from_headline_tag(place_text)
        if headline_name:
            name, name_source = headline_name, "headline_tag"
            explicit_name, explicit_source = headline_name, "headline_tag"

    # 본문에 📍·🏠·▪️ 같은 명시적 마커가 있으면 제목보다 그 줄을 믿는다(캡션·영상 설명·블로그 공통).
    marker_name, marker_region, marker_address = _name_from_marker(place_text)
    address_hint = marker_address
    # 첫 줄 등에 적힌 `@동네, 상호` 머리줄(협찬 글이 흔히 쓰는 표기)은 표지보다 먼저 본다.
    # `@운암동, 국일현방` 아래 `- 주소ㅣ광주 북구 대자로 54` 같은 불릿이 이름으로 올라오던 자리다.
    if not name:
        header_name, header_region = _name_from_handle_header(place_text)
        if header_name:
            name, name_source = header_name, "header"
            region_hint = region_hint or header_region
    if not name and marker_name:
        name, name_source = marker_name, "marker"
        region_hint = marker_region
        explicit_name, explicit_source = marker_name, "marker"

    # `건대📍#우규`·`용산점📍#필앳홈스테이크하우스`처럼 표지가 줄 가운데에 오는 표기.
    if not name:
        pin_name, pin_region = _name_from_pin_tag(place_text)
        if pin_name:
            name, name_source = pin_name, "marker"
            region_hint = region_hint or pin_region
            explicit_name, explicit_source = pin_name, "marker"

    # 첫 줄 등에 적힌 `@동네, 상호` 머리줄은 위에서 이미 본다(표지보다 먼저).

    if not name and hint_name:
        name, name_source, region_hint = hint_name, hint_source or "fallback", hint_region

    # 본문에 상호가 없을 때를 대비해 인스타 계정 표시명을 후보로 기억해 둔다(7차 추출 보완 4).
    account_name = _instagram_account_name(meta.get("og:title")) if platform == "instagram" else None

    # 지도 링크: 이름을 먼저 알아야 검색으로 확정할 수 있다.
    if platform in ("kakao_map", "naver_map"):
        hint_name = _valid_name(reference["name_hint"]) if reference.get("name_hint") else None
        if not name and hint_name:
            name, name_source = hint_name, "map_link"
        if name:
            resolved = _confirm_place(name, region_hint, reference, searcher)
            if resolved and resolved.get("name"):
                name = _valid_name(str(resolved["name"])) or name
                name_source = "map_search"
        if not resolved and name and not reference.get("canonical_place_key"):
            warnings.append("지도 링크의 장소를 검색으로 확정하지 못했어요. 이름과 주소를 확인해 주세요.")

    if not name:
        address_tail_name = _name_from_address_line(place_text)
        if address_tail_name:
            name, name_source = address_tail_name, "address_tail"
    if not name:
        name, bracket_region = _name_from_bracket(place_text)
        if name:
            name_source = "bracket"
            region_hint = region_hint or bracket_region
            explicit_name, explicit_source = name, "bracket"
    if not name:
        name = _name_from_quote(body)
        if name:
            name_source = "quote"
    if not name:
        name, region_hint = _name_after_region(body)
        if name:
            name_source = "region_first"
    if not name:
        name = _name_from_first_line(body)
        if name:
            name_source = "first_line"
    if not name:
        # 본문이 해시태그뿐일 때: `#대전성심당` → 지역 대전 · 이름 성심당
        hashtag_name = (hashtag_hints.get("names") or [None])[0]
        if hashtag_name:
            name, name_source = hashtag_name, "hashtag"
            region_hint = region_hint or (hashtag_hints.get("regions") or [None])[0]
    # 줄에서 짐작한 이름(첫 줄·지역 앞·따옴표)보다 작성자가 해시태그로 명시한 상호가 낫다:
    # `연남동 필쑤 고기집 ,,`보다 `#숲길정육점`(#26), `만드는데 40시간…`보다 `#예커피`(#44).
    if name_source in {"first_line", "region_first", "quote"}:
        # 태그를 줄이지 않은 `#상호`를 먼저 본다(`#윤멘` > `#츠케멘맛집`).
        tag_name = (hashtag_hints.get("tag_names") or hashtag_hints.get("names") or [None])[0]
        if tag_name and not _same_place_name(tag_name, name, region_hint):
            name, name_source = tag_name, "hashtag"
            region_hint = region_hint or (hashtag_hints.get("regions") or [None])[0]
    # 첫 줄이 메뉴·기간 헤드라인이고 본문에 상호가 없으면 계정 표시명을 쓴다.
    # 해시태그가 지역만 붙인 짧은 이름(`물결`)을 내면, 계정 표시명(`카페물결`)이 더 정확하다.
    if (
        account_name
        and name
        and name != account_name
        and name_source in {"first_line", "hashtag", "region_first", "quote"}
    ):
        if (name_source == "first_line" and _MENU_HEADLINE.search(name)) or (
            name in account_name and len(account_name) <= 15
        ):
            name, name_source = account_name, "account"
    if not name:
        name = "이름 미확인"
        name_source = "fallback"

    # --- 이름 근거의 세기: 의심 후보는 AI·지도 검색을 막지 않는다 ---
    # 표지 한 줄에서만 나왔고 문장·숫자가 섯인 이름은 상호가 아닐 수 있다. 작성자가
    # `상호명:`으로 밝힌 이름만큼 확실하지 않으므로 `explicit_name`에서 빼고,
    # 이름 근거도 0.5로 낮춰 AI가 다시 읽게 한다(실서버 100건에서 AI 답이 표지에
    # 문혀 오답이 된 25건의 직접 원인).
    name_conf, weak_name = _name_strength(name, name_source, place_text)
    # 지도 검색·AI가 이름을 바꾸기 전의 캡션 이름을 기억해 둔다. 의심 후보(숫자가 든
    # `또와순대국 5호점`)는 AI를 막지 않으려고 `explicit_name`에서 빼지만, 같은 주소의
    # 공식명을 고를 때는 캡션에 적힌 이 이름과 비교해야 한다.
    caption_name_hint = name if name != "이름 미확인" else None
    caption_name_source = name_source if caption_name_hint else None
    if weak_name and explicit_source in {"marker", "bracket"}:
        explicit_name, explicit_source = None, None

    # --- 지역 ---
    region = region_hint or _region_from_text(body, name)
    if not region:
        region = _region_from_label(raw_text)
    if not region:
        region = (hashtag_hints.get("regions") or [None])[0]
    if not region and json_ld and json_ld.get("region"):
        region = json_ld["region"]
    if not region and resolved and resolved.get("address"):
        region = geocode.region_from_address(str(resolved.get("address")))
    region = normalize_region(region) if region else None
    # 11차 C: 캡션·해시태그가 추정한 지역(이름 안의 브랜드 낱말은 뺀다). 나중에 검증된 주소의
    # 행정구역과 충돌하면 이 라벨을 숨긴다.
    caption_region_guesses: list[str] = []
    for guess in (
        region_hint,
        _region_from_text(body),
        _region_from_label(raw_text),
        *(hashtag_hints.get("regions") or []),
        (json_ld or {}).get("region"),
    ):
        normalized = normalize_region(guess) if guess else None
        if normalized and normalized not in caption_region_guesses:
            caption_region_guesses.append(normalized)

    # --- 주소 ---
    address = address_hint or _address_from(body)
    if multiple_places and _is_event_place_name(name) and multiple_names:
        # 대표 이름이 축제·행사장으로 잡히면 저장할 가게가 아니다. 같은 목록의 첫 장소로 바꾼다.
        non_event_name = next((item for item in multiple_names if not _is_event_place_name(item)), None)
        if non_event_name:
            name, name_source = non_event_name, "multi"
    if multiple_places:
        # 여러 곳 글에서는 대표 상호와 같은 장소 블록의 주소만 쓴다(#36).
        # 해시태그로만 뽑힌 대표명은 상호 근거가 아니므로 짝짓지 않는다(#38).
        address = _paired_block_address(place_text, name) if name_source != "hashtag" else None
        if address:
            # 다른 장소에서 얻은 지역명이 대표 주소의 검색·근사 좌표에 섞이지 않게 한다.
            region = normalize_region(geocode.region_from_address(address))
    if not address and platform in ("kakao_map", "naver_map") and resolved:
        address = resolved.get("road_address") or resolved.get("address")
    if not address and json_ld and json_ld.get("address"):
        address = json_ld["address"]
    if not address and resolved:
        address = resolved.get("road_address") or resolved.get("address")
    address = _squash(address).strip(" ,") if address else None
    # 13차 #32·#35: 비장소 가드는 지도·AI가 나중에 채운 주소가 아니라 **캡션에 직접 적은**
    # 주소가 있는지로 판단해야 한다. 지도 검색이 요리 이름으로 식당을 찾아 주소를 붙였다고
    # 레시피 글을 장소로 인정하면 안 된다(틀린 좌표보다 빈 값이 낫다).
    caption_has_address = bool(address)
    caption_explicit_name = explicit_name
    if not region and address:
        region = normalize_region(geocode.region_from_address(address))
    elif address and _broad_region(region):
        # 본문에서 얻은 지역이 시·도뿐이면(`서울`) 주소의 구·시로 좁힌다.
        region = normalize_region(geocode.region_from_address(address)) or region

    # --- 상호가 불확실하고 캡션에 주소가 있으면 그 주소로 장소를 찾는다 ---
    # 인스타 캡션은 `📍` 없이 주소만 적는 경우가 많다. 이름을 문장에서 짐작하는 대신
    # 주소(같은 건물)로 지도 검색을 한 번 해 상호·좌표를 가져온다.
    address_candidates: list[dict[str, Any]] = []
    name_conflict = False
    address_probed = False
    # 캡션에 상호로 볼 수 있는 토큰(라벨·괄호·📍 태그, 없으면 `#상호` 태그).
    caption_token = explicit_name or (hashtag_hints.get("tag_names") or [None])[0]
    caption_token_source = explicit_source if explicit_name else ("hashtag" if caption_token else None)
    # 캡션·해시태그가 가리키는 지점·역·동네·호점 힌트(지도 검색 질의·후보 점수·덮어쓰기 방지에 쓴다).
    hints = _place_hints(place_text, hashtags, name, region) if name and name != "이름 미확인" else []
    if address and name_conf < 0.6:
        address_probed = True
        address_place, address_candidates = place_from_address(
            address, searcher, place_text=place_text, name=name,
            name_cited=_name_confirmed(name, place_text, explicit_name),
        )
        address_name = _valid_name(str(address_place.get("name"))) if address_place else None
        if address_place and address_name:
            # 캡션에 작성자가 명시한 상호(라벨·확인된 표지)나 해시태그 상호가 있으면
            # 지도 검색 이름이 그 토큰과 일치할 때만 채택한다. 불일치면 상호는 캡션 것을
            # 남기고 좌표·주소만 지도에서 받는다(같은 건물의 다른 업체명으로 덮어쓰던 #52·#92·#97).
            # 같은 건물에서 지도가 돌려준 이름이 표기만 다른 같은 가게면(`CAP`↔`캡`) 그 표기를 쓴다.
            if (
                caption_token
                and not (caption_token_source == "hashtag" and _hashtag_account_tag(caption_token))
                and not _same_caption_name(caption_token, address_name)
                and not _map_name_preferred(caption_token, address_name, address, address_place, place_text, hints=hints)
            ):
                name, name_source = caption_token, caption_token_source or name_source
                resolved = address_place
                name_conflict = True
            else:
                name, name_source, resolved = address_name, "address_search", address_place

    # --- 지점 힌트(역·동네·호점)로 같은 브랜드의 **맞는 지점**을 지도에서 확정한다 ---
    # `#성심당대전역맛집`처럼 해시태그에서 상호만 뽑고 지점 힌트를 버리면, 지도 검색이
    # `성심당`만 보고 `성심당 본점`을 골라 저장한다(본점 좌표·사진). 캡션·해시태그에
    # `대전역`·`안국`·`2호점` 같은 힌트가 있으면 질의에 붙이고, 그 힌트를 담은 후보만
    # 받는다(힌트가 붙은 후보가 없으면 이름을 바꾸지 않는다). AI가 없어도 같은 규칙으로
    # 동작하도록 AI 단계 앞에서 한 번만 본다 — 지도 검색은 이미 하던 한 번과 같다.
    hinted_place: dict[str, Any] | None = None
    if (
        hints
        and allow_network is not False
        and platform not in ("kakao_map", "naver_map")
        and not address
        and not name_conflict
        and not (resolved and resolved.get("lat") is not None)
    ):
        hinted_place = ai_extractor.match_place(
            name, region, searcher=searcher, hints=hints, min_similarity=0.4
        )
        hinted_name = _valid_name(str(hinted_place.get("name") or ""), min_len=1) if hinted_place else None
        if hinted_place:
            resolved = hinted_place
            if (
                hinted_name
                and hinted_name != name
                and _map_name_preferred(name, hinted_name, None, hinted_place, place_text, hints=hints)
            ):
                if _name_overwrite_blocked(name, hinted_name, place_text, name_conf):
                    name_conflict = True
                else:
                    name, name_source = hinted_name, "map_search"

    # --- 카테고리(표준 5종) + 세부 업종(술집·베이커리·브런치·전시·팝업) ---
    # 해시태그의 "맛집/카페"는 뭉뚱그린 말이라 본문·제목만으로 먼저 판단한다.
    category, category_conf = _category_from(HASHTAG_PATTERN.sub(" ", raw_text))
    if category == "기타" and hashtag_hints.get("category"):
        category, category_conf = hashtag_hints["category"], max(category_conf, 0.6)
    category_detail = _category_detail_from(body, hashtag_hints.get("details"))
    if category == "기타" and category_detail:
        mapped = _category_for_detail(category_detail)
        if mapped and mapped != "기타":
            category, category_conf = mapped, max(category_conf, 0.55)
    if json_ld and json_ld.get("category") and json_ld["category"] != "기타":
        category, category_conf = json_ld["category"], 0.8
    elif resolved and resolved.get("category"):
        mapped, _mapped_conf = _category_from(str(resolved["category"]))
        if mapped != "기타":
            category, category_conf = mapped, max(category_conf, 0.7)

    post_source = platform in _POST_IMAGE_DOMAINS and bool(source_url)
    menus = _menus_from(raw_text, priced_only=post_source)
    if not menus and not post_source and json_ld and json_ld.get("menus"):
        menus = list(json_ld["menus"])[:5]
    tags = _tags_from(raw_text, hashtags, category)
    summary = _summary_from(place_text, name, region, category, source_label=source_label)
    # AI 핵심 요약: 추천 메뉴·분위기·방문 팁을 한 줄 + 불릿으로(오프라인 규칙 기반).
    ai_summary = build_ai_summary(
        place_text, name=name, region=region, category=category, menus=menus, summary=summary
    )
    station_info = _station_from(raw_text)
    station = _station_label(station_info)
    price_range = _price_range_from(menus)

    # --- 좌표: 링크에 찍힌 좌표 > 지도 검색 확정 > JSON-LD geo > 지오코딩 ---
    lat: float | None = None
    lng: float | None = None
    accuracy: str | None = None
    coord_source: str | None = None
    if reference.get("lat") is not None and reference.get("lng") is not None:
        lat, lng, accuracy, coord_source = float(reference["lat"]), float(reference["lng"]), "exact", "link"
    elif resolved and resolved.get("lat") is not None:
        lat, lng, accuracy, coord_source = float(resolved["lat"]), float(resolved["lng"]), "exact", "resolved"
    elif json_ld and json_ld.get("lat") is not None:
        lat, lng, accuracy, coord_source = float(json_ld["lat"]), float(json_ld["lng"]), "exact", "json_ld"
    if lat is None:
        _map_started = time.perf_counter()
        lat, lng, accuracy = geocode.geocode(name, region, address, allow_network=allow_network)
        stage_ms["map"] += (time.perf_counter() - _map_started) * 1000
        coord_source = "geocode"
        # 지점 힌트가 있는데 힌트를 담은 후보를 못 찾았다면, 이름만으로 찾은 **다른 동네**의
        # 가게를 '정확'으로 붙이지 않는다(`#땀땀서면`이 서울의 같은 이름 가게를 322km 떨어진
        # 곳에서 집어왔다). 동네 안에서 찾은 결과는 그대로 쓴다.
        if hints and accuracy == "exact" and not address:
            center = geocode.district_coords(region) if region else None
            if center is None:
                # 지역이 아직 없을 때(해시태그만 있는 글)는 힌트가 가리키는 동네를 기준으로 본다.
                for hint in hints:
                    center = geocode.district_coords(hint)
                    if center:
                        break
            if center and _distance_km(lat, lng, center[0], center[1]) > 15.0:
                lat, lng, accuracy = center[0], center[1], "approx"

    # --- 장소 키: 지도 링크의 id를 저장해 랭킹 집계(#3)와 이어진다 ---
    provider_place_id = reference.get("canonical_place_key")
    if not provider_place_id and resolved:
        provider_place_id = place_reference(str(resolved.get("place_url") or "")).get("canonical_place_key")

    has_source_facts = bool(json_ld) or bool(resolved) or reference.get("lat") is not None
    seek_text = len(body) < 20 and not has_source_facts
    if seek_text:
        seek_hint = {
            "youtube": "영상 설명을 붙여넣으면 가게명·메뉴를 훨씬 정확하게 뽑아낼 수 있어요.",
            "naver_blog": "글 본문을 붙여넣으면 가게명·메뉴를 훨씬 정확하게 뽑아낼 수 있어요.",
            "kakao_map": "가게명이나 주소를 함께 넣으면 위치를 더 정확하게 잡을 수 있어요.",
            "naver_map": "가게명이나 주소를 함께 넣으면 위치를 더 정확하게 잡을 수 있어요.",
            "google_map": "가게명이나 주소를 함께 넣으면 위치를 더 정확하게 잡을 수 있어요.",
        }.get(platform)
        already = any("캡션을 붙여넣" in warning for warning in warnings)
        if not (seek_hint and already):
            warnings.append(seek_hint or "캡션을 붙여넣으면 가게명·메뉴를 훨씬 정확하게 뽑아낼 수 있어요.")

    # --- AI 하이브리드 보완: 규칙 결과가 확실하면 부르지 않는다(0원) ---
    name_conf, rule_confidence = _confidence_score(
        name_source=name_source,
        region=region,
        category_conf=category_conf,
        menus=menus,
        tags=tags,
        lat=lat,
        seek_text=seek_text,
        name_confidence=name_conf,
    )
    ai_attempted = False
    ai_used = False
    ai_matched: dict[str, Any] | None = None
    ai_address_matches = True
    ai_verified = False
    location_review_reason = None
    ai_model: str | None = None
    if (
        allow_ai is not False
        and ai_extractor.available(allow_network)
        and ai_extractor.needs_refinement(
            name=name,
            confidence=rule_confidence,
            accuracy=accuracy,
            text=place_text,
            # 전체 confidence가 높아도 이름 근거가 약하면(첫 줄·해시태그) AI에 넘긴다.
            name_confidence=name_conf,
        )
    ):
        ai_attempted = True
        if before_ai is not None:
            before_ai()
        # 의심 표지 이름을 AI 힌트로 넘기면 모델이 그 말을 그대로 답할 수 있다. 근거가
        # 약할 때는 이름 없이 본문만 주고 다시 읽게 한다.
        # 규칙 후보들은 '정답'이 아니라 '참고'로 따로 넘긴다(모델이 1번 줄 이름을 그대로
        # 되풀이하던 실서버 오답 21·49를 줄이기 위해).
        ai_candidates = [name] + [
            item["name"]
            for item in _collect_name_candidates(
                place_text, raw_text, hashtag_hints, (hint_name, hint_region, hint_source)
            )
        ]
        _ai_started = time.perf_counter()
        try:
            fields = ai_extractor.extract_fields(
                place_text,
                name=None if weak_name else name,
                region=region,
                category=category,
                candidates=ai_candidates,
                tag_vocab=TAG_VOCAB,
            )
        finally:
            # 실패·빈 응답도 시간을 쓴다 — 단계 breakdown 에서 빠지면 안 된다.
            stage_ms["ai"] += (time.perf_counter() - _ai_started) * 1000
        if fields:
            ai_used, ai_model = True, ai_extractor.model_name()
            ai_name = _valid_name(fields.get("name"))
            if ai_name:
                # 캡션에 작성자가 명시한 상호와 AI가 다른 이름을 내면 캡션 것을 남긴다.
                # 같은 이유(오매칭 덮어쓰기 금지)로 지도 검색에도 같은 규칙을 뒀다(②).
                # 다만 `📍`·괄호로 줍은 의심스러운 표지 이름은 AI를 막지 않는다.
                if _caption_name_blocks_ai(explicit_name, explicit_source, place_text) and not _same_caption_name(
                    explicit_name or "", ai_name
                ):
                    name_conflict = True
                elif _name_overwrite_blocked(caption_name_hint or name, ai_name, place_text, name_conf):
                    # 5차 B: AI가 전혀 다른 가게 이름을 내면 원본(캡션) 이름을 남기고 확인 필요로 표시한다.
                    name, name_source = caption_name_hint or name, caption_name_source or name_source
                    name_conflict = True
                else:
                    name, name_source = ai_name, "ai"
            if fields.get("region"):
                region = fields["region"]
            if not address and fields.get("address"):
                quoted_address = _address_from(fields["address"])
                if quoted_address and re.search(rf"{re.escape(quoted_address)}(?![\d-])", place_text):
                    address = quoted_address
            if fields.get("category") and (fields["category"] != "기타" or category == "기타"):
                category, category_conf = fields["category"], max(category_conf, 0.85)
                if category_detail and _category_for_detail(category_detail) not in (None, category):
                    category_detail = None  # AI가 고친 표준 카테고리와 어긋나는 세부 업종은 버린다
            if fields.get("menus") and not post_source:
                menus = [dict(item) for item in fields["menus"]]
            if fields.get("summary"):
                summary = fields["summary"]
            tags = fields.get("tags") or tags
            ai_matched = match_shared_place(name, region, address, searcher=searcher, hints=hints)
            if ai_matched is None and address and _latin_name(name):
                # 한글↔영문 표기(`CAP`↔`캡`)는 이름 유사도로 잇지 못한다. 이름+주소로 같은
                # 건물을 한 번 더 찾아보고, 주소가 같으면 그 공식 표기를 쓴다.
                address_hit = ai_extractor.match_place(
                    name,
                    address,
                    searcher=searcher,
                    accept=lambda item: matches_place_address(address, item),
                    min_similarity=0.0,
                )
                if address_hit:
                    ai_matched = {**address_hit, "verified_for_auto_save": False, "ambiguous": False}
            if ai_matched:
                ai_address_matches = not address or matches_place_address(address, ai_matched)
                matched_key = ai_extractor.place_key(ai_matched.get("place_url"))
                if ai_matched.get("ambiguous"):
                    location_review_reason = "multiple_matches"
                elif not ai_address_matches:
                    location_review_reason = "address_conflict"
                elif reference.get("canonical_place_key") and matched_key != reference["canonical_place_key"]:
                    location_review_reason = "map_conflict"
            if ai_matched and not location_review_reason:
                # AI가 보완한 상호와 지역은 게시물과 지도 양쪽에서 확인한다.
                evidence = re.sub(r"[#@][^\s#@]+", "", place_text)
                normalized_name = re.sub(r"\s+", "", name).casefold()
                name_cited = bool(normalized_name and any(
                    normalized_name in re.sub(r"\s+", "", line).casefold() for line in evidence.splitlines()
                ))
                map_regions = {
                    normalize_region(district)
                    for field in ("road_address", "address", "region")
                    for district, _ in geocode.find_districts(str(ai_matched.get(field) or ""))
                }
                cited_regions = {normalize_region(district) for district, _ in geocode.find_districts(evidence)}
                ai_verified = bool(
                    ai_matched.get("verified_for_auto_save") and name_cited
                    and ((address and ai_address_matches) or (region and region in cited_regions and region in map_regions))
                )
                next_lat, next_lng = float(ai_matched["lat"]), float(ai_matched["lng"])
                if hinted_place is not None and (next_lat, next_lng) != (lat, lng):
                    # 재매칭 좌표가 바뀌면 앞서 찾은 지점의 키를 물려받지 않는다.
                    provider_place_id = None
                lat, lng, accuracy = next_lat, next_lng, "exact"
                address = ai_matched.get("road_address") or ai_matched.get("address") or address
                provider_place_id = ai_extractor.place_key(ai_matched.get("place_url")) or provider_place_id
                if not region and address:
                    region = normalize_region(geocode.region_from_address(str(address))) or region
            ai_summary = build_ai_summary(
                place_text, name=name, region=region, category=category, menus=menus, summary=summary
            )
            price_range = _price_range_from(menus)
            if seek_text:
                # AI가 읽어 준 정보가 있으면 "캡션을 붙여넣어라" 안내는 소음이다.
                warnings = [warning for warning in warnings if "붙여넣" not in warning]
                if ai_verified:
                    seek_text = False

    # --- 지도가 찾은 공식 상호로 표기 맞추기 ---
    # 같은 가게인데 표기만 다를 때(`CAP`↔`캡`, `금나연손칼국수`↔`금나연손수제비`,
    # `유성백송`↔`백송한우 대전점`) 지도 이름을 쓴다. AI가 찾은 장소와 주소 검색이
    # 찾은 장소를 함께 본다(주소가 같은데 유사도가 낮아 버려지던 자리).
    map_place = ai_matched or resolved
    if map_place and name and name != "이름 미확인":
        map_name_value = _valid_name(str(map_place.get("name") or ""), min_len=1)
        if (
            map_name_value
            and map_name_value != name
            and _map_name_preferred(name, map_name_value, address, map_place, place_text, hints=hints)
        ):
            original_conf = max(name_conf, NAME_CONFIDENCE.get(name_source, 0.0))
            if _name_overwrite_blocked(name, map_name_value, place_text, original_conf):
                # 5차 B: 같은 주소의 다른 업소 이름(`꼬꼬랜드`→`CAFE AZ`)으로 바뀌지 않게 이름을 남긴다.
                name_conflict = True
            else:
                name, name_source = map_name_value, "map_search"

    # --- 같은 주소의 공식 상호로 표기·지점 보강 (인스타) ---
    # 본문이 상호를 확인했는데 지도 공식명이 지점·표기만 다르거나(`오징어청춘 상무지구점`
    # →`오징어청춘 광주상무점`, `No Words`→`노워즈 경주점`), 본문에 상호가 없어 지도만
    # 아는 경우, 같은 건물에서 같은 가게로 보이는 후보가 **하나뿐일 때만** 그 이름을 쓴다.
    # 여러 곳이면 `place_from_address`가 None을 내 이름을 덮지 않는다(오탐 0건 기준).
    if (
        platform == "instagram"
        and address
        and not address_probed
        and not name_conflict
        and name and name != "이름 미확인"
    ):
        # 같은 가게인지 비교할 때는 AI·지도가 바꿔 놓은 이름이 아니라 작성자가 캡션에 적은
        # 이름을 쓴다. `또와순대국 5호점`(캡션) → 지도 검색이 `영종또와 순대국 5호점`으로 바꾼
        # 뒤에도 같은 주소의 공식명(`또와돌솥밥순대국 5호점`)을 찾을 수 있어야 한다.
        caption_name = explicit_name or caption_name_hint or name
        official_place, official_others = place_from_address(
            address, searcher, place_text=place_text, name=caption_name,
            name_cited=_name_confirmed(caption_name, place_text, explicit_name),
        )
        address_candidates = address_candidates or official_others
        official_name = _valid_name(str(official_place.get("name") or ""), min_len=1) if official_place else None
        if official_name and _squash(official_name) != _squash(name) and _name_overwrite_blocked(
            name, official_name, place_text, max(name_conf, NAME_CONFIDENCE.get(name_source, 0.0))
        ):
            # 5차 B: 같은 주소의 다른 업소 이름으로 덮지 않는다.
            name_conflict = True
        elif official_name and _squash(official_name) != _squash(name):
            name, name_source = official_name, "address_search"
            resolved = official_place
            if official_place.get("lat") is not None and official_place.get("lng") is not None:
                lat, lng, accuracy = float(official_place["lat"]), float(official_place["lng"]), "exact"
                coord_source = "resolved"
            official_address = str(official_place.get("road_address") or official_place.get("address") or "").strip()
            if official_address:
                address = _squash(official_address)
                if not region:
                    region = normalize_region(geocode.region_from_address(address)) or region
            provider_place_id = (
                place_reference(str(official_place.get("place_url") or "")).get("canonical_place_key")
                or provider_place_id
            )

    # 지점 힌트 검색은 첫 주소 추출보다 늦다. 이미 선택한 지점의 주소만 보완한다.
    # 주소를 근거로 다시 검색하거나, 모호한 다른 지점의 주소를 붙이지 않는다.
    if (
        not address
        and hinted_place is not None
        and resolved is hinted_place
        and not location_review_reason
        and coord_source == "resolved"
        and accuracy == "exact"
        and (lat, lng) == (float(hinted_place["lat"]), float(hinted_place["lng"]))
        and not name_conflict
        and hinted_place.get("ambiguous") is False
        and provider_place_id
        and provider_place_id == place_reference(str(hinted_place.get("place_url") or "")).get("canonical_place_key")
        and name
        and _name_similarity(name, str(hinted_place.get("name") or "")) == 1.0
    ):
        hinted_address = hinted_place.get("road_address") or hinted_place.get("address")
        if hinted_address:
            address = _squash(str(hinted_address)).strip(" ,") or None

    if multiple_places:
        # AI·지도가 상호를 바꾼 뒤에도 다른 블록의 주소가 섞이지 않게 한 번 더 맞춘다.
        # 해시태그만으로 뽑힌 이름(name_source=hashtag)은 상호 근거로 인정하지 않는다.
        paired_address = _paired_block_address(place_text, name) if name_source != "hashtag" else None
        block_uncertain = paired_address is None
        if paired_address is None:
            address = None
        elif address is None:
            address = paired_address
        elif not matches_place_address(address, {"road_address": paired_address, "address": paired_address}):
            # 다른 블록에서 얻은 주소·좌표·장소 키는 믿을 수 없다.
            address = paired_address
            block_uncertain = True
        if block_uncertain:
            # 어느 블록의 장소인지 확정할 수 없으면 주소만이 아니라 좌표·장소 키도 비워
            # 자동 저장·핀 표시로 이어지지 않게 한다(확인 필요).
            lat, lng, accuracy = None, None, None
            coord_source = "block_uncertain"
            provider_place_id = None
            resolved = None
            ai_matched = None
            location_review_reason = location_review_reason or "multiple_place_block_uncertain"

    # --- 지역 라벨은 검증된 주소의 행정구역에서 파생한다 (11차 C) ---
    # 실측 #6(`왕가장충동왕족발`, 주소 대전 대덕구)은 상호 안의 `장충동`이, #9(`광주서울곱창 대전봉명점`,
    # 주소 대전 유성구)은 AI가 고른 `명동`이 라벨을 덮어 썼다. 주소가 있으면 그 주소의 구·시를 쓰고,
    # 캡션·해시태그 추정과 충돌하면 라벨을 숨긴다(라벨 오류 0건).
    region_hidden = False
    if address:
        address_region = normalize_region(geocode.region_from_address(address))
        if address_region:
            conflict = any(
                not _address_region_compatible(guess, address, address_region, lat=lat, lng=lng)
                for guess in caption_region_guesses
            )
            if conflict:
                region = None
                region_hidden = True
            else:
                # 주소의 구·시가 기본 라벨이다. 캡션이·해시태그가 추정한 동네가 충돌하지 않고
                # 더 구체적인 법정동이면(연남동 vs 마포구) 그 동네를 유지한다.
                specific = next(
                    (
                        guess for guess in caption_region_guesses
                        if _specific_neighborhood(guess) and guess != address_region
                    ),
                    None,
                )
                region = specific or address_region

    # 영문으로만 적힌 이름은 캡션의 한글 표기로 바꾼다(`mijo`→`미조`, `CAP`→`캡`).
    if platform == "instagram" and name and name != "이름 미확인":
        alias = _korean_alias(name, place_text)
        if alias:
            name, name_source = alias, name_source or "marker"

    if name == "이름 미확인":
        seek_text = True

    # 주소 없이 넓은 지역(시·도)만으로 찾은 좌표는 같은 이름의 다른 지점일 수 있다.
    # 12건 실서버 검증에서 `카페물결`+`제주` 검색이 10.9km 떨어진 다른 가게를 exact 로
    # 표시했다. 그런 좌표를 정확하다고 보여 주지 않는다(7차 추출 보완 5).
    if accuracy == "exact" and not address and coord_source == "geocode" and _broad_region(region):
        accuracy = "approx"

    # --- 여러 곳을 나열한 게시물(TOP3·모음) ---
    # 주소로 적은 줄만 센다(`_cited_address`). 문장 속에서 우연히 걸린 주소까지 세면
    # 한 곳뿐인 글이 여러 곳으로 오인되어 exact 좌표가 approx로 떨어진다(12차 #8).
    # (판정 자체는 앞쪽 상호·주소 짝짓기를 위해 이미 계산해 두었다.)
    # 게시물이 말하는 장소 수(번호 목록·이모지+주소 목록·N곳/N개 머리글·주소 목록 중 가장 큰 값).
    multiple_place_count = 0
    if multiple_places:
        # 13차 #37: 축제·행사장과 같은 장소를 두 번 적은 번역 목록(영문 등)은 장소 수에서 뺀다.
        event_names = _multi_place_event_names(place_text)
        event_addresses = _event_place_addresses(place_text)
        place_address_count = len(cited_addresses - event_addresses)
        phrase_count = max(0, _multi_place_count_phrase(place_text) - len(event_names))
        multiple_place_count = max(
            multiple_place_count,
            place_address_count,
            len(multiple_names),
            phrase_count,
        )
        if multiple_places and not multiple_place_count:
            multiple_place_count = max(2, 1 + sum(
                1 for item in _collect_name_candidates(body, place_text, hashtag_hints, (hint_name, hint_region, hint_source))
                if not _same_place_name(item["name"], name, region)
            ))
    if multiple_places:
        # 여러 곳 글의 요약·역·메뉴는 대표 상호의 블록 안 문장만 쓴다. 다른 블록의 분위기·팁·역·
        # 가격 메뉴가 초안에 섞이지 않게 하고(#37·#38), 블록을 특정할 수 없으면 비운다.
        block_text = _paired_block_text(place_text, name) if name_source != "hashtag" else None
        menus = _menus_from(block_text, priced_only=post_source) if block_text else []
        price_range = _price_range_from(menus)
        ai_summary = build_ai_summary(
            block_text or "", name=name, region=region, category=category, menus=menus, summary=summary
        )
        station_info = _station_from(block_text or "")
        station = _station_label(station_info)
        # 여러 곳 글은 대표 좌표가 어느 장소인지 가리킬 수 없으므로 좌표를 비운다(구름이 기준:
        # 다중은 경고와 좌표 공란). '정확'만 '근사'로 낮추던 이전 규칙은 한 곳의 핀을
        # 그대로 보여 줄 수 있어 남기지 않는다.
        if lat is not None or lng is not None or accuracy is not None:
            lat, lng, accuracy = None, None, None
            if coord_source != "block_uncertain":
                coord_source = "multiple_places_blocked"

    # --- 해외 오배치 안전장치(3차 A → 5차 A) ---
    # 캡션에 시부야·도톤보리 같은 **강한** 해외 신호가 있는데 지도 검색이 같은 이름의 국내
    # 가게를 찾아왔다면 좌표를 확정하지 않는다(D-4: 시부야점 → 서울 성수, exact 오표시).
    # 5차 A: 도시 이름(뉴욕·도쿄·파리…)만 걸린 경우는 국내 주소로 확인되면 좌표를 유지하고
    # 신뢰도만 감점한다(`뉴욕베이글마켓`·`성수온실` 오탐). 이름·메뉴는 그대로 둔다.
    overseas_signal = None
    overseas_city_hint = None
    if lat is not None and accuracy is not None:
        candidate = overseas.classify(place_text)
        if candidate and overseas.in_korea(lat, lng):
            candidate_signal, signal_kind = candidate
            # 초안에 주소가 없어도 지도 검색이 같은 이름으로 국내 주소를 찾아왔으면 그게
            # 확인 근거다(`런던베이글뮤지엄 안국점` → 서울 종로구 계동길 57).
            map_address = address
            if not map_address:
                for found_place in (ai_matched, resolved):
                    if found_place:
                        map_address = (
                            str(found_place.get("road_address") or found_place.get("address") or "").strip()
                            or None
                        )
                    if map_address:
                        break
            draft_view = {
                "lat": lat, "lng": lng, "address": map_address, "region": region, "name": name,
            }
            if signal_kind == "city":
                # 도시 이름만으로는 좌표를 비우지 않는다(5차 A). 국내 주소로 확인되면 그대로,
                # 확인되지 않으면 핀은 살리고 `exact`를 `approx`로 낮뙤다(감점).
                overseas_city_hint = candidate_signal
                if overseas.domestic_confirmed(draft_view, place_text):
                    if not address and map_address:
                        address = map_address
                        if not region:
                            region = normalize_region(geocode.region_from_address(address)) or region
                elif accuracy == "exact":
                    accuracy = "approx"
            else:
                overseas_signal = candidate_signal
                lat, lng, accuracy = None, None, None
                # 지도 검색이 찾은 다른 가게의 주소·지역·id도 함께 비운다.
                if address and not overseas.detect(address):
                    address = None
                if region and not overseas.detect(region):
                    region = None
                provider_place_id = None
                resolved = None
                coord_source = "overseas_blocked"
                location_review_reason = location_review_reason or "overseas_signal"
                warnings.append(overseas.OVERSEAS_COORD_WARNING)

    # --- 비장소 게시물 가드 (11차 A → 13차 #32·#35 → 14차 P0) ---
    # 레시피·제작 과정·제품 홍보 글이면, 캡션에 직접 적은 주소가 없을 때 지도 검색이
    # 요리 이름으로 비슷한 식당을 찾아 주소·좌표를 붙이더라도 장소로 확정하지 않는다
    # (실측 #8 `몽스 에그타르트`, 13차 #32 소시지야채볶음·#35 알리오 올리오).
    # 다만 캡션에 작성자가 밝힌 상호(📍·라벨·괄호)가 지도 검색의 상호와 같은 가게면
    # 광고(#광고) 글이라도 정상 장소로 본다(12차 #4 `우나 용산본점` 유지).
    # 14차 P0: 레시피 신호(재료·조리 순서 포함)가 있으면 `📍+요리명`처럼 이름만 같다는
    # 이유로 가드를 풀지 않는다. 요리명은 상호가 아니므로 초안 이름도 비운다.
    non_place_guard = False
    non_place_signal: str | None = None
    non_place_kind = _non_place_signal(place_text) if not caption_has_address else None
    matched_place = ai_matched or resolved or hinted_place
    caption_name_corroborated = bool(
        caption_explicit_name
        and matched_place
        and non_place_kind != "recipe"
        and _same_caption_name(caption_explicit_name, str(matched_place.get("name") or ""))
        and (matched_place.get("road_address") or matched_place.get("address") or matched_place.get("lat") is not None)
    )
    if non_place_kind and not caption_name_corroborated and name != "이름 미확인":
        non_place_guard = True
        non_place_signal = non_place_kind
        # 지도·AI 검색이 채워 넣은 주소·좌표·장소 키를 모두 비운다(캡션 주소가 없으므로
        # 남아 있는 address 는 지도·AI 유래다).
        if not caption_has_address:
            address = None
        # 장소가 아닌 레시피 글의 요리명·해시태그 이름을 상호로 남기지 않는다(장소 없음·확인 필요).
        # 제품 홍보(#광고) 글은 작성자가 밝힌 실제 상호가 남아 있어야 하므로 레시피 신호일 때만 비운다.
        if non_place_kind == "recipe":
            name, name_source = "이름 미확인", "fallback"
        lat, lng, accuracy = None, None, None
        coord_source = "non_place_blocked"
        provider_place_id = None
        resolved = None
        ai_matched = None
        location_review_reason = location_review_reason or "non_place_content"

    # --- 신뢰도 ---
    # 12차 F: 도로명 하나만 상호명으로 잡힌 경우(예: `퇴계로`)는 상호가 아니다.
    # 주소 안의 같은 도로명이면 거리 이름을 상호로 읽은 오탐이므로 이름을 비운다.
    if _is_road_only_name(name, address):
        name, name_source = "이름 미확인", "fallback"
    # --- 메뉴명 오인 가드 (13차 P0) ---
    # 상호로 확정된 이름이 메뉴·레시피 사전 단어와 같고 메뉴 문맥에서만 나오면 확정을 취소한다.
    all_candidates = _collect_name_candidates(
        body, place_text, hashtag_hints, (hint_name, hint_region, hint_source)
    )
    menu_guard: dict[str, Any] | None = None
    menu_guard_from: str | None = None
    if name and name != "이름 미확인" and not non_place_guard:
        menu_guard = _menu_name_review(
            name,
            name_source,
            text=place_text,
            menus=menus,
            candidates=all_candidates,
            resolved=resolved,
            address=address,
        )
        if menu_guard:
            menu_guard_from = name
            alternative = menu_guard.get("alternative")
            if alternative:
                # 캡션의 다른 상호 후보가 있으면 그 이름으로 바꾸되 확정은 하지 않는다.
                name, name_source = str(alternative), "menu_guard"
    # AI·지도 검색이 이름을 바꿨을 수 있으니 근거 세기를 다시 계산한다(바뀌지 않았다면
    # 의심 후보 0.5가 그대로 남아 검토 플래그가 붙는다).
    name_conf, weak_name = _name_strength(name, name_source, place_text)
    if non_place_guard:
        # 해시태그·AI만으로 만든 이름을 확정으로 보여 주지 않는다.
        name_conf = min(name_conf, 0.5)
    if menu_guard:
        # 메뉴명이 상호로 올라온 이름은 확정으로 보지 않는다(자동 저장·자동 확정 금지).
        name_conf = min(name_conf, 0.5)
    name_conf, confidence = _confidence_score(
        name_source=name_source,
        region=region,
        category_conf=category_conf,
        menus=menus,
        tags=tags,
        lat=lat,
        seek_text=seek_text,
        name_confidence=name_conf,
    )

    needs_review: list[str] = []
    # 주소로 상호를 찾았는데 같은 주소에 다른 상호가 있으면 앱에서 고르게 한다.
    # 본문이 그 상호를 확인한 경우(공식 표기 보강)에는 고르게 하지 않는다.
    if (
        name_conf < 0.6
        or name_conflict
        or non_place_guard
        or menu_guard
        or (
            name_source == "address_search"
            and address_candidates
            and not _name_cited_in_text(name, place_text)
        )
    ):
        needs_review.append("name")
    if not region and not region_hidden:
        needs_review.append("region")
    if not address or multiple_addresses:
        needs_review.append("address")
    if multiple_places and "name" not in needs_review:
        needs_review.append("name")
    if not menus:
        needs_review.append("menus")
    if accuracy != "exact":
        needs_review.append("coords")

    confidence_breakdown = {
        "name": round(0.35 * name_conf, 2),
        "region": 0.15 if region else 0.0,
        "category": round(0.2 * category_conf, 2),
        "menus": 0.15 if menus else 0.0,
        "tags": round(0.1 * (min(len(tags), 3) / 3), 2),
        "coords": 0.05 if lat is not None else 0.0,
        "text_penalty": 0.75 if seek_text else 1.0,
    }

    if name_conf < 0.6:
        warnings.append("가게명을 확신하기 어려워요. 초안을 확인하고 고쳐 주세요.")
    if not region and not region_hidden:
        warnings.append("지역을 찾지 못했어요. 동네를 직접 골라 주세요.")
    if multiple_places:
        if multiple_place_count > 1:
            warnings.append(
                f"여러 곳({multiple_place_count}곳)이 담긴 글이에요. 한 곳씩 저장하거나 ‘여러 곳 담기’로 나눠 담아 주세요."
            )
        else:
            warnings.append("여러 곳이 담긴 글이에요. 한 곳씩 저장하거나 ‘여러 곳 담기’로 나눠 담아 주세요.")
    if non_place_guard:
        warnings.append(NON_PLACE_WARNING)
    if menu_guard and MENU_NAME_WARNING not in warnings:
        warnings.append(MENU_NAME_WARNING)
    # 부분 성공(로그인 벽·본문 차단)이면 캡션 붙여넣기를 한 번 더 권한다.
    if (
        not seek_text
        and platform in ("instagram", "youtube", "naver_blog")
        and fetched_source.endswith(("blocked", "partial", "failed"))
    ):
        warnings.append("캡션(본문)도 같이 붙여넣으면 더 정확해요.")

    # --- 다른 후보: 모호할 때만 상위 후보를 함께 내린다 ---
    # 11차 B: 여러 곳 글은 후보 3개 제한을 풀어 목록 전체(최대 12곳)를 체크리스트로 내린다.
    candidate_limit = 12 if multiple_places else 3
    if menu_guard:
        # 메뉴 줄에서 올라온 이름을 다시 후보로 보여 주지 않는다(같은 오인을 고르게 된다).
        all_candidates = [
            item for item in all_candidates
            if not _menu_context(str(item.get("name") or ""), place_text, menus)
            and not _looks_like_sentence(str(item.get("name") or ""))
            and not re.search(r"\d", str(item.get("name") or ""))
        ]
    candidates: list[dict[str, Any]] = []
    if multiple_places and multiple_names:
        # 번호·이모지+주소 목록에서 읽은 상호를 먼저 내린다(해시태그 단어 같은 잡음 제외).
        for multi_name in multiple_names:
            if not multi_name or _same_place_name(multi_name, name, region):
                continue
            if any(_same_place_name(multi_name, row["name"], row.get("region")) for row in candidates):
                continue
            candidates.append({
                "name": multi_name,
                "region": None,
                "source": "multi",
                "confidence": 0.7,
            })
            if len(candidates) >= candidate_limit:
                break
    else:
        candidates = [
            {
                "name": item["name"],
                "region": item.get("region"),
                "source": item["source"],
                "confidence": item["confidence"],
            }
            for item in all_candidates
            if not _same_place_name(item["name"], name, region)
        ][:candidate_limit]
    # 같은 주소에서 찾은 다른 상호도 고를 수 있게 후보로 올린다(주소로 이름을 찾은 경우).
    # 여러 곳 글에서는 캡션이 나열한 장소만 후보로 내린다 — 대표 주소의 같은 건물 상가는
    # 캡션 목록 밖의 잡음 후보다(13차 #37 후보 과다).
    if not multiple_places:
        for item in address_candidates:
            extra = str(item.get("name") or "").strip()
            if (
                extra
                and len(candidates) < candidate_limit
                and not _same_place_name(extra, name, region)
                and all(extra != row["name"] for row in candidates)
            ):
                candidates.append({
                    "name": extra,
                    "region": item.get("region") or region,
                    "source": "address",
                    "confidence": 0.6,
                })
    candidates = candidates[:candidate_limit]

    source_photo_url = None
    if is_public_post_reference(source_url, platform):
        if fetched_source.endswith("_og") or (fetch_result.get("reason") == "thin_meta" and
                                               is_public_post_reference(final_url or source_url, platform)):
            source_photo_url = public_post_photo(meta.get("og:image"), platform)
        if platform == "youtube" and oembed and oembed.get("ok"):
            source_photo_url = source_photo_url or public_post_photo(oembed.get("thumbnail_url"), platform)
        # 인스타 oEmbed 로 읽은 경우 썸네일도 그 게시물 사진이다(2026-12-13).
        if platform == "instagram" and fetched_source == "instagram_oembed" and oembed:
            source_photo_url = source_photo_url or public_post_photo(oembed.get("thumbnail_url"), platform)

    draft = {
        "name": name,
        "region": region,
        "address": address,
        "category": category,
        "category_detail": category_detail,
        "menus": menus,
        "summary": summary,
        "ai_summary": ai_summary,
        "tags": tags,
        "lat": lat,
        "lng": lng,
        "coord_accuracy": accuracy,
        "station": station,
        "price_range": price_range,
        "source_url": source_url,
        "source_photo_url": source_photo_url,
        "source_text": raw_text or None,
        "source_platform": platform,
        "source_label": source_label,
        "provider_place_id": provider_place_id,
        "canonical_place_key": provider_place_id,
    }

    return {
        "draft": draft,
        "confidence": confidence,
        "candidates": candidates,
        "warnings": list(dict.fromkeys(warnings)),
        "source_platform": platform,
        "source_label": source_label,
        "signals": {
            "has_url": bool(source_url),
            "source_platform": platform,
            "source_label": source_label,
            "is_instagram": platform == "instagram",
            "is_youtube": platform == "youtube",
            "is_naver_blog": platform == "naver_blog",
            "is_map": platform in ("kakao_map", "naver_map"),
            "has_json_ld": bool(json_ld),
            "fetched_source": fetched_source,
            "text_length": len(raw_text),
            "name_source": name_source,
            "matched_district": region,
            "multiple_places": multiple_places,
            "coord_source": coord_source,
            "hashtags": hashtags[:10],
            "ai_summary_bullets": len(ai_summary["bullets"]),
            "ai_summary_tip": ai_summary["signals"].get("tip_kind"),
            "ai_attempted": ai_attempted,
            "ai_used": ai_used,
            "ai_model": ai_model,
            **({"overseas_signal": overseas_signal} if overseas_signal else {}),
            **({"overseas_city_hint": overseas_city_hint} if overseas_city_hint else {}),
            **({"non_place_guard": True, "non_place_signal": non_place_signal} if non_place_guard else {}),
            **({"region_label_hidden": True} if region_hidden else {}),
            "ai_matched_place": bool(ai_matched),
            "auto_save_match": False if (non_place_guard or multiple_places) else bool(
                ai_verified if ai_matched else (
                    resolved and resolved.get("precision") == "exact" and reference.get("canonical_place_key")
                    and reference["canonical_place_key"] == place_reference(str(resolved.get("place_url") or "")).get("canonical_place_key")
                    and bool(address and matches_place_address(address, resolved))
                    and abs(lat - float(resolved["lat"])) < 0.0002 and abs(lng - float(resolved["lng"])) < 0.0002
                )
            ),
            "hashtag_regions": hashtag_hints.get("regions") or [],
            "category_detail": category_detail,
            "candidate_count": len(candidates),
            "multiple_addresses": multiple_addresses,
            "multiple_place_count": multiple_place_count,
            **({"location_review_reason": location_review_reason} if location_review_reason else {}),
            "oembed_used": bool(oembed and oembed.get("ok")),
            "youtube_channel": (oembed or {}).get("author_name"),
            "og_title": meta.get("og:title"),
            "station_line": station_info.get("line"),
            "station_exit": station_info.get("exit"),
            "provider_place_id": provider_place_id,
            "canonical_place_key": provider_place_id,
            "resolved_provider": (resolved or {}).get("source"),
            "confidence_breakdown": confidence_breakdown,
            **({"menu_name_guard": menu_guard["kind"], "menu_name_replaced_from": menu_guard_from} if menu_guard else {}),
            # 13차 P1: 단계별 소요 시간(ms). 화면에는 쓰지 않고 재측정·병목 분석에만 쓴다.
            "durations_ms": {
                "fetch": round(stage_ms["fetch"], 1),
                "map": round(stage_ms["map"], 1),
                "ai": round(stage_ms["ai"], 1),
                "total": round((time.perf_counter() - _started_at) * 1000, 1),
            },
        },
        "needs_review": needs_review,
        "seek_text": seek_text,
    }
