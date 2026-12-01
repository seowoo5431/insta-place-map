"""인스타그램 링크/캡션 -> 장소 초안 추출기.

실제 인스타그램은 로그인 벽이 자주 내려오기 때문에, "링크만으로 100% 추출"을
약속하지 않는다. 대신 (1) 공개 메타(og:description)를 시도하고, (2) 실패하면
사용자가 붙여넣은 캡션을 근거로 최대한 정리한 뒤, 부족한 필드는
`needs_review`로 표시해 사용자가 한 번에 고칠 수 있게 한다.
"""

from __future__ import annotations

import html
import re
from collections.abc import Callable
from typing import Any
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from . import geocode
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
    ("바", ["바", "술집", "와인", "칵테일", "이자카야", "호프", "맥주", "위스키", "하이볼", "포차", "주점"]),
    ("디저트", ["디저트", "케이크", "빙수", "베이커리", "도넛", "마카롱", "아이스크림", "쿠키", "타르트", "젤라또"]),
    ("카페", ["카페", "커피", "라떼", "에스프레소", "아메리카노", "브런치", "로스터리", "coffee"]),
    ("식당", ["식당", "맛집", "파스타", "국밥", "고기", "스시", "초밥", "라멘", "우동", "냉면",
            "갈비", "삼겹", "찌개", "덮밥", "정식", "스키야키", "쌀국수", "포차", "분식"]),
]

EMOJI_PATTERN = re.compile(
    "[" "\U0001F300-\U0001FAFF" "\U00002600-\U000027BF" "\U0001F1E6-\U0001F1FF"
    "\U00002B00-\U00002BFF" "\U0000FE0F" "\U0000200D" "]+"
)
MARKER_PATTERN = re.compile(r"^\s*(?:[📍📌⭐🌟✔✅🔹🔸▫▪•※▶]|-\s)\s*")
HASHTAG_PATTERN = re.compile(r"#([0-9A-Za-z가-힣_]+)")
MENTION_PATTERN = re.compile(r"@[A-Za-z0-9._]+")
URL_PATTERN = re.compile(r"https?://\S+")

INSTAGRAM_URL_PATTERN = re.compile(
    r"https?://(?:www\.)?instagram\.com/(?:p|reel|reels|tv)/([A-Za-z0-9_-]+)", re.I
)

# 공유·추적용 쿼리. 인스타 링크에서는 통째로 버리고, 다른 링크에서는 이 키만 지운다.
TRACKING_PARAMS = {
    "igsh", "igshid", "utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content",
    "hl", "img_index", "fbclid", "gclid", "si", "ref", "ref_src", "feature",
}

# 지하철역 추출. "지역/무역/번역" 처럼 역으로 끝나는 일반 단어는 제외한다.
LINE_PATTERN = re.compile(
    r"([1-9]호선|경의중앙선|수인분당선|신분당선|경춘선|공항철도|서해선|신림선|우이신설선|김포골드라인)"
)
STATION_PATTERN = re.compile(r"([가-힣][가-힣0-9]{1,8}역)(?:\s*([1-9]\d?)\s*번\s*출구)?")
STATION_BLACKLIST = {
    "지역", "무역", "번역", "교육", "광역", "전역", "하역", "본역", "업역",
    "지하철역", "기차역", "버스역", "환승역", "정류장",
}

NAME_LABEL_PATTERNS = [
    re.compile(r"(?:상호명|상호|가게\s*이름|가게명|매장명|업체명|이름)\s*[:：\-]\s*(.+)$", re.M),
    re.compile(r"(?:상호명|상호|가게\s*이름|가게명|매장명|업체명)\s+(.{2,25})$", re.M),
]
QUOTED_PATTERN = re.compile(r"['\"“”‘’]([^'\"“”‘’\n]{2,24})['\"“”‘’]")
_SIDO = "서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충북|충남|전북|전남|경북|경남|제주"
_DISTRICT_PART = r"(?:\s+[가-힣]{1,10}(?:시|군|구)){0,3}"
ADDRESS_PATTERNS = [
    # 도로명 + 층: "서울 성동구 성수이로 78 2층"
    re.compile(
        rf"((?:{_SIDO}){_DISTRICT_PART}\s+[가-힣0-9]{{2,15}}(?:로|길)\s*\d{{1,5}}(?:-\d{{1,5}})?\s*\d{{1,3}}층)"
    ),
    # 도로명 주소: "서울 성동구 성수이로 78", "경기 성남시 분당구 판교역로 235"
    re.compile(rf"((?:{_SIDO}){_DISTRICT_PART}\s+[가-힣0-9]{{2,15}}(?:로|길)\s*\d{{1,5}}(?:-\d{{1,5}})?)"),
    # 지번 주소: "서울 마포구 연남동 123-4"
    re.compile(rf"((?:{_SIDO}){_DISTRICT_PART}\s+[가-힣]{{1,10}}(?:동|읍|면)\s*\d{{1,5}}(?:-\d{{1,5}})?)"),
]
PRICE_PATTERN = re.compile(
    r"([가-힣A-Za-z0-9][가-힣A-Za-z0-9 \t·&+()]{0,18}?)[ \t]*[:·\-]?[ \t]*"
    r"(?:₩|￦)?[ \t]*(\d{1,3}(?:,\d{3})+|\d{3,7})[ \t]*(?:원|won|KRW)?",
    re.I,
)

SENTENCE_END = ("요", "다", "까", "죠", "네요", "어요", "아요", "습니다")
GENERIC_NAME_WORDS = ("맛집", "카페", "식당", "디저트", "핫플", "신상", "추천", "리뷰", "후기")


def _clean_emoji(text: str) -> str:
    return EMOJI_PATTERN.sub("", text).strip()


def _squash(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip()


# --------------------------------------------------------------------------- #
# 0. 링크 정규화
# --------------------------------------------------------------------------- #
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

    match = re.match(r"^/(p|reel|reels|tv)/([A-Za-z0-9_-]+)", parts.path or "")
    if match:
        kind = "reel" if match.group(1).lower() == "reels" else match.group(1).lower()
        return f"https://www.instagram.com/{kind}/{match.group(2)}/"

    clean_path = "/" + (parts.path or "").strip("/")
    if clean_path != "/" and not clean_path.endswith("/"):
        clean_path += "/"
    return f"https://www.instagram.com{clean_path}"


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


def fetch_page_meta(url: str) -> dict[str, Any]:
    """공개 페이지 메타를 가져온다. 실패해도 예외를 던지지 않는다."""
    try:
        import httpx

        resp = httpx.get(
            url,
            headers={
                "User-Agent": (
                    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) "
                    "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1"
                ),
                "Accept-Language": "ko-KR,ko;q=0.9",
            },
            timeout=6.0,
            follow_redirects=True,
        )
    except Exception as exc:  # noqa: BLE001 - 네트워크 실패는 정상 흐름의 일부
        return {"ok": False, "reason": "network", "detail": str(exc)[:120], "meta": {}, "html": ""}

    page = resp.text or ""
    meta = _parse_meta_tags(page)
    description = meta.get("og:description") or meta.get("description") or meta.get("twitter:description") or ""
    title = meta.get("og:title") or meta.get("title") or ""

    login_wall = (
        "loginform" in page.lower()
        or "log in to instagram" in page.lower()
        or "로그인" in title and "인스타그램" in title and not description
        or "instagram" in title.lower() and "• instagram" in title.lower() and not description
    )
    thin = len(description) < 20
    if resp.status_code >= 400:
        return {"ok": False, "reason": "http", "status": resp.status_code, "meta": meta, "html": page}
    if thin or login_wall:
        return {
            "ok": False,
            "reason": "login_wall" if login_wall else "thin_meta",
            "status": resp.status_code,
            "meta": meta,
            "html": page,
        }
    return {"ok": True, "status": resp.status_code, "meta": meta, "html": page}


def _caption_from_description(description: str) -> str:
    """"1,234 likes, 56 comments - user (@id) on Instagram: "캡션"" 형태를 벗겨낸다."""
    text = description.strip()
    marker = re.search(r"on Instagram[^:]*:\s*", text, re.I)
    if marker:
        text = text[marker.end():]
    text = text.strip().strip('"').strip("“”")
    return text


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
        line = line.replace("|", "/")
        cleaned.append(line.rstrip())
    return "\n".join(cleaned)


def _hashtags(text: str) -> list[str]:
    return [match.group(1) for match in HASHTAG_PATTERN.finditer(text)]


def _looks_like_sentence(line: str) -> bool:
    stripped = line.strip()
    if len(stripped) > 26:
        return True
    if stripped.endswith((".", "!", "?", "~", "…")):
        return True
    if any(stripped.endswith(end) for end in SENTENCE_END) and len(stripped) > 8:
        return True
    return False


def _valid_name(candidate: str | None) -> str | None:
    if not candidate:
        return None
    name = _squash(_clean_emoji(candidate).strip(" -:/[]()<>\"'·•"))
    name = re.sub(r"^(?:가게|매장|상호)\s*", "", name)
    # "카페 어니언" 처럼 업종 단어가 이름의 일부인 경우가 많아, 너무 길 때만 떼어낸다.
    if len(name) > 12:
        name = re.sub(r"\s*(?:카페|식당|맛집)$", "", name).strip()
    if not 2 <= len(name) <= 30:
        return None
    if name.count(" ") > 5:
        return None
    if name.lower() in {"instagram", "인스타그램", "오늘의 맛집"}:
        return None
    return name


def _name_from_marker(text: str) -> tuple[str | None, str | None]:
    """📍 같은 마커로 시작하는 줄은 대부분 가게 소개 첫 줄이라 신뢰도가 높다."""
    for raw_line in text.splitlines():
        line = HASHTAG_PATTERN.sub(" ", raw_line).strip()
        if not line or not MARKER_PATTERN.match(line):
            continue
        body = MARKER_PATTERN.sub("", line)
        body = _squash(_clean_emoji(body))
        bracket = re.match(r"^\[([^\]]{1,12})\]\s*(.+)$", body)
        region_hint = None
        if bracket:
            region_hint = normalize_region(bracket.group(1))
            body = bracket.group(2)
        # "성수동 어니언" 처럼 지역이 앞에 붙은 경우 분리
        for district, _pos in geocode.find_districts(body):
            if body.startswith(district):
                region_hint = region_hint or district
                body = body[len(district):].strip(" -·/|,")
                break
        name = _valid_name(body)
        if name and not _looks_like_sentence(name):
            return name, region_hint
    return None, None


def _name_from_label(text: str) -> str | None:
    for pattern in NAME_LABEL_PATTERNS:
        match = pattern.search(text)
        if match:
            name = _valid_name(match.group(1))
            if name:
                return name
    return None


def _name_from_bracket(text: str) -> tuple[str | None, str | None]:
    match = re.search(r"^\s*\[([^\]]{1,12})\]\s*(.{2,40})$", text, re.M)
    if match:
        name = _valid_name(match.group(2))
        region = normalize_region(match.group(1))
        if name and not _looks_like_sentence(name):
            return name, region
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
        name = _valid_name(remainder)
        if name and not _looks_like_sentence(name):
            return name, region
    return None, None


def _name_from_first_line(text: str) -> str | None:
    for raw_line in text.splitlines():
        line = _squash(_clean_emoji(raw_line))
        if len(line) < 2:
            continue
        if line.startswith(("http", "#")):
            continue
        if _looks_like_sentence(line):
            continue
        if any(word in line for word in GENERIC_NAME_WORDS):
            continue
        name = _valid_name(line)
        if name:
            return name
    return None


def _region_from_text(text: str, name: str | None = None) -> str | None:
    if name:
        for district, _pos in geocode.find_districts(name):
            return district
    found = geocode.find_districts(text)
    return found[0][0] if found else None


def _category_from(text: str) -> tuple[str, float]:
    scores: dict[str, int] = {}
    for category, words in CATEGORY_RULES:
        score = sum(text.count(word) for word in words)
        if score:
            scores[category] = score
    if not scores:
        return "기타", 0.0
    ranked = sorted(scores.items(), key=lambda item: item[1], reverse=True)
    best, best_score = ranked[0]
    confidence = min(1.0, 0.35 + 0.2 * best_score)
    # 카페/디저트가 동시에 나오면 디저트를 우선(더 구체적인 신호)
    if "디저트" in scores and "카페" in scores and best_score - scores["디저트"] <= 1:
        return "디저트", confidence
    return best, confidence


def _menus_from(text: str) -> list[dict[str, Any]]:
    menus: list[dict[str, Any]] = []
    seen: set[str] = set()

    # (a) "이름 12,000원" 패턴
    for match in PRICE_PATTERN.finditer(text):
        raw_name = _squash(match.group(1)).strip(" ·-/|:,")
        raw_price = int(match.group(2).replace(",", ""))
        if not raw_name or len(raw_name) < 2:
            continue
        if re.search(r"(년|월|일|시|분|명|개|likes|comments|좋아요|댓글|팔로우)", raw_name, re.I):
            continue
        if re.fullmatch(r"[\d\-\s.,]+", raw_name):  # 전화번호/날짜/좋아요 수
            continue
        if not 1_000 <= raw_price <= 300_000:
            continue
        key = raw_name.lower()
        if key in seen:
            continue
        seen.add(key)
        menus.append({"name": raw_name, "price": raw_price})

    # (b) 메뉴 라벨 아래 목록 ("아메리카노 · 크림라떼" 처럼 가격 없는 나열도 허용)
    label = re.search(r"^[\s>·\-]*(?:추천\s*메뉴|대표\s*메뉴|오늘의\s*메뉴|메뉴|시그니처|MENU)\s*[:：]\s*(.+)$", text, re.I | re.M)
    if label:
        chunk = label.group(1)
        for part in re.split(r"[·,/|\n]", chunk):
            candidate = _squash(part)
            candidate = re.sub(r"\s*\d[\d,]*\s*원?$", "", candidate).strip()
            if not 2 <= len(candidate) <= 18:
                continue
            if any(word in candidate for word in ("메뉴", "추천", "영업", "위치", "주소", "예약", "예요", "입니다", "이에요", "원이")):
                continue
            if candidate.endswith(("요", "다", "까", "죠")):
                continue
            key = candidate.lower()
            if key in seen:
                continue
            seen.add(key)
            menus.append({"name": candidate, "price": None})

    return menus[:5]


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
        default = {"카페": "커피", "디저트": "디저트", "바": "술집"}.get(category)
        if default:
            tags.append(default)
    # 해시태그에 정확히 표준 태그가 있는 경우 우선
    for tag in TAG_VOCAB:
        if any(h == tag for h in hashtags) and tag not in tags:
            tags.insert(0, tag)
    deduped = list(dict.fromkeys(tags))
    return deduped[:5]


def _summary_from(text: str, name: str | None, region: str | None, category: str) -> str:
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
    return f"{' '.join(parts)}에서 발견한 장소" if parts else "인스타에서 저장한 장소"


def _address_from(text: str) -> str | None:
    for pattern in ADDRESS_PATTERNS:
        match = pattern.search(text)
        if not match:
            continue
        address = _squash(match.group(1)).strip(" ,")
        if len(address) >= 8:
            return address
    return None


def _station_from(text: str) -> dict[str, str | None]:
    """"2호선 성수역 3번 출구" 같은 지하철 정보를 찾는다."""
    for match in STATION_PATTERN.finditer(text):
        name = match.group(1)
        if name in STATION_BLACKLIST or len(name) < 2:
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
) -> dict[str, Any]:
    fetcher = fetcher or fetch_page_meta
    warnings: list[str] = []
    source_url = (normalize_instagram_url(url) or None) if url else None
    raw_text = (text or "").strip()

    fetched_source = "none"
    meta: dict[str, str] = {}

    if source_url:
        result = fetcher(source_url)
        meta = result.get("meta") or {}
        description = meta.get("og:description") or meta.get("twitter:description") or meta.get("description") or ""
        if result.get("ok") and description:
            caption = _caption_from_description(description)
            raw_text = (raw_text + "\n" + caption).strip()
            fetched_source = "instagram_og" if "instagram.com" in source_url else "generic_og"
        else:
            reason = result.get("reason")
            if "instagram.com" in source_url:
                fetched_source = "instagram_blocked"
                warnings.append(
                    "인스타그램이 로그인 벽으로 응답해 캡션을 읽지 못했어요. 캡션을 붙여넣으면 정확도가 크게 올라가요."
                )
            elif reason == "network":
                warnings.append("링크를 여는 데 실패했어요. 캡션을 붙여넣어 주세요.")
            else:
                warnings.append("링크에서 장소 정보를 찾지 못했어요. 캡션을 붙여넣어 주세요.")

    seek_text = len(raw_text) < 20
    if seek_text and not any("캡션을 붙여넣" in warning for warning in warnings):
        warnings.append("캡션을 붙여넣으면 가게명·메뉴를 훨씬 정확하게 뽑아낼 수 있어요.")

    body = _strip_noise(raw_text)
    hashtags = _hashtags(raw_text)

    # --- 가게명 ---
    name: str | None = None
    region_hint: str | None = None
    name_source = "fallback"
    name, region_hint = _name_from_marker(raw_text)
    if name:
        name_source = "marker"
    if not name:
        name = _name_from_label(body)
        if name:
            name_source = "label"
    if not name:
        name, bracket_region = _name_from_bracket(body)
        if name:
            name_source = "bracket"
            region_hint = region_hint or bracket_region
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
        first_line = next((line for line in body.splitlines() if line.strip()), "")
        name = _valid_name(first_line[:22]) or "이름 미확인"

    region = region_hint or _region_from_text(body, name)
    region = normalize_region(region) if region else None
    category, category_conf = _category_from(raw_text)
    menus = _menus_from(raw_text)
    tags = _tags_from(raw_text, hashtags, category)
    summary = _summary_from(raw_text, name, region, category)
    address = _address_from(body)
    station_info = _station_from(raw_text)
    station = _station_label(station_info)
    price_range = _price_range_from(menus)

    lat, lng, accuracy = geocode.geocode(name, region, address, allow_network=allow_network)

    # --- 신뢰도 ---
    score = 0.0
    name_conf = {
        "marker": 0.95, "label": 0.9, "bracket": 0.85, "quote": 0.8,
        "region_first": 0.72, "first_line": 0.55, "fallback": 0.2,
    }.get(name_source, 0.2)
    score += 0.35 * name_conf
    score += 0.15 * (1.0 if region else 0.0)
    score += 0.2 * category_conf
    score += 0.15 * (1.0 if menus else 0.0)
    score += 0.1 * (min(len(tags), 3) / 3)
    score += 0.05 * (1.0 if lat is not None else 0.0)
    if seek_text:
        score *= 0.75
    confidence = round(min(0.99, score), 2)

    needs_review: list[str] = []
    if name_conf < 0.6:
        needs_review.append("name")
    if not region:
        needs_review.append("region")
    if not address:
        needs_review.append("address")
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
    if not region:
        warnings.append("지역을 찾지 못했어요. 동네를 직접 골라 주세요.")

    draft = {
        "name": name,
        "region": region,
        "address": address,
        "category": category,
        "menus": menus,
        "summary": summary,
        "tags": tags,
        "lat": lat,
        "lng": lng,
        "coord_accuracy": accuracy,
        "station": station,
        "price_range": price_range,
        "source_url": source_url,
        "source_text": raw_text or None,
    }

    return {
        "draft": draft,
        "confidence": confidence,
        "warnings": list(dict.fromkeys(warnings)),
        "signals": {
            "has_url": bool(source_url),
            "is_instagram": bool(source_url and "instagram.com" in source_url),
            "fetched_source": fetched_source,
            "text_length": len(raw_text),
            "name_source": name_source,
            "matched_district": region,
            "hashtags": hashtags[:10],
            "og_title": meta.get("og:title"),
            "station_line": station_info.get("line"),
            "station_exit": station_info.get("exit"),
            "confidence_breakdown": confidence_breakdown,
        },
        "needs_review": needs_review,
        "seek_text": seek_text,
    }
