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

이름은 항상 퍼센트 인코딩하고, 좌표가 없으면 링크를 만들지 않는다(빈 길찾기 방지).
"""

from __future__ import annotations

from typing import Any
from urllib.parse import quote

# 네이버지도 앱 스킴의 `appname`(iOS 번들 ID = Android 패키지명).
NAVER_APP_NAME = "com.seowoo.pinmap"

KAKAO_APP_LABEL = "카카오맵"
NAVER_APP_LABEL = "네이버지도"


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


def route_links(
    name: str | None, lat: float | int | None, lng: float | int | None
) -> dict[str, Any] | None:
    """장소 하나의 길찾기 링크 묶음. 좌표가 없으면 `None`(버튼을 숨긴다)."""
    kakao = kakao_route_links(name or "", lat, lng)
    naver = naver_route_links(name or "", lat, lng)
    if kakao is None or naver is None:
        return None
    return {"kakao": kakao, "naver": naver}
