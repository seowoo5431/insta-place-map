"""카카오맵·네이버지도 길찾기 링크 (issue #13).

좌표·가게명만으로 **앱 스킴**과 **웹 폴백** 주소를 함께 만든다. 앱이 없는 기기에서는
웹 주소로 열고, 앱이 있으면 앱으로 넘긴다(클라이언트가 판단).

형식은 각 지도 서비스의 공개 문서를 따른다.

- 카카오맵 앱: `kakaomap://route?ep={위도},{경도}&by=car` (이름 파라미터 없음)
- 카카오맵 웹: `https://map.kakao.com/link/to/{이름},{위도},{경도}`
- 네이버지도 앱: `nmap://route/public?dlat={위도}&dlng={경도}&dname={이름}&appname={앱}`
  (`nmap://` 링크에는 `appname`이 필수다.)
- 네이버지도 웹: `https://map.naver.com/p/directions/-/{경도},{위도},{이름},,/-/transit`
  (경도, 위도 순서다. 예전 `/v5/directions/` 주소는 이 주소로 넘어간다.)
- 티맵 앱: `tmap://route?goalname={이름}&goalx={경도}&goaly={위도}`
  (티맵은 공개 웹 길찾기가 없어, 앱이 없으면 앱스토어·플레이스토어로 보낸다.)

이름은 항상 퍼센트 인코딩하고, 좌표가 없으면 링크를 만들지 않는다(빈 길찾기 방지).
"""

from __future__ import annotations

from typing import Any
from urllib.parse import quote

# 네이버지도 앱 스킴의 `appname`(iOS 번들 ID = Android 패키지명).
NAVER_APP_NAME = "com.seowoo.pinmap"

KAKAO_APP_LABEL = "카카오맵"
NAVER_APP_LABEL = "네이버지도"
TMAP_APP_LABEL = "티맵"

# 티맵은 앱 스킴만 지원한다. 설치돼 있지 않으면 스토어로 보낸다.
TMAP_IOS_STORE = "https://apps.apple.com/kr/app/id431589174"
TMAP_ANDROID_STORE = "https://play.google.com/store/apps/details?id=com.skt.tmap.ku"


def _coords(lat: float | int | None, lng: float | int | None) -> tuple[float, float] | None:
    """좌표가 둘 다 있고 범위 안일 때만 (lat, lng)를 돌려준다."""
    if lat is None or lng is None:
        return None
    try:
        lat_f, lng_f = float(lat), float(lng)
    except (TypeError, ValueError):
        return None
    if not (-90 <= lat_f <= 90 and -180 <= lng_f <= 180):
        return None
    return lat_f, lng_f


def _fmt(value: float) -> str:
    """좌표 문자열. 불필요한 0을 붙이지 않되 소수점은 살린다."""
    text = f"{value:.7f}".rstrip("0").rstrip(".")
    return text or "0"


def kakao_route_links(name: str, lat: float | int | None, lng: float | int | None) -> dict[str, str] | None:
    """카카오맵 길찾기: 앱 스킴 + 웹 폴백."""
    point = _coords(lat, lng)
    if point is None:
        return None
    lat_f, lng_f = point
    coords = f"{_fmt(lat_f)},{_fmt(lng_f)}"
    label = quote((name or "").strip(), safe="")
    web = f"https://map.kakao.com/link/to/{label},{coords}" if label else f"https://map.kakao.com/link/map/{coords}"
    return {
        "provider": "kakao",
        "label": KAKAO_APP_LABEL,
        "app": f"kakaomap://route?ep={coords}&by=car",
        "web": web,
    }


def naver_route_links(name: str, lat: float | int | None, lng: float | int | None) -> dict[str, str] | None:
    """네이버지도 길찾기(대중교통): 앱 스킴 + 웹 폴백."""
    point = _coords(lat, lng)
    if point is None:
        return None
    lat_f, lng_f = point
    label = quote((name or "").strip(), safe="")
    dname = f"&dname={label}" if label else ""
    web_name = f",{label}" if label else ""
    return {
        "provider": "naver",
        "label": NAVER_APP_LABEL,
        "app": (
            f"nmap://route/public?dlat={_fmt(lat_f)}&dlng={_fmt(lng_f)}{dname}"
            f"&appname={quote(NAVER_APP_NAME, safe='')}"
        ),
        # 네이버 웹 길찾기는 (경도, 위도) 순서다.
        "web": f"https://map.naver.com/p/directions/-/{_fmt(lng_f)},{_fmt(lat_f)}{web_name},,/-/transit",
    }


def tmap_route_links(name: str, lat: float | int | None, lng: float | int | None) -> dict[str, str] | None:
    """티맵 길찾기: 앱 스킴 + 스토어 폴백(티맵은 공개 웹 길찾기가 없다)."""
    point = _coords(lat, lng)
    if point is None:
        return None
    lat_f, lng_f = point
    label = quote((name or "").strip(), safe="")
    goal = f"&goalname={label}" if label else ""
    return {
        "provider": "tmap",
        "label": TMAP_APP_LABEL,
        # 티맵 앱 길찾기: goalx(경도), goaly(위도) 순서다.
        "app": f"tmap://route?goalx={_fmt(lng_f)}&goaly={_fmt(lat_f)}{goal}",
        "web": TMAP_ANDROID_STORE,
        "ios_store": TMAP_IOS_STORE,
    }


def route_links(
    name: str | None, lat: float | int | None, lng: float | int | None
) -> dict[str, Any] | None:
    """장소 하나의 길찾기 링크 묶음(네이버·카카오·티맵). 좌표가 없으면 `None`."""
    kakao = kakao_route_links(name or "", lat, lng)
    naver = naver_route_links(name or "", lat, lng)
    tmap = tmap_route_links(name or "", lat, lng)
    if kakao is None or naver is None or tmap is None:
        return None
    return {"kakao": kakao, "naver": naver, "tmap": tmap}
