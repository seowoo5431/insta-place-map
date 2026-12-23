"""사진 썸네일 — 목록 카드(300px)·상세(900px)·매장 사진 프록시에 원본(수백 KB~2MB)을 그대로 내려보내지 않는다.

- `GET /api/photos/{id}?w=200` 처럼 폭을 주면 가로 200px 로 줄여 JPEG(투명 PNG는 PNG)로 돌려준다.
- 원본보다 크게 늘리지는 않는다(요청 폭이 원본 이상이면 원본 그대로).
- 결과는 프로세스 메모리에 잠시 담아 둔다(같은 사진을 목록에서 여러 번 그려도 한 번만 줄인다).
  Render 무료 인스턴스 한 대가 512MB 라 개수(64장)·바이트(8MB)·시간(24시간)으로 함께 묶는다.
- Pillow 가 없거나(개발 컨테이너 일부) 이미지를 읽지 못하면 `None` 을 돌려주고 호출부가 원본을 보낸다.
  사진이 안 보이는 것보다 원본이 큰 편이 낫다.
- 픽셀 수 상한(`MAX_IMAGE_PIXELS`)을 넘는 이미지는 디코딩하지 않고 `None`(원본 폴백)을 돌려준다.
  2MB 이하로 압축된 거대 PNG(디컴프레션 폭탄)가 서버 메모리를 모두 쓰지 않게 한다.
"""

from __future__ import annotations

import io
import threading
import time
from dataclasses import dataclass

# 카드 썸네일 기본 폭. 44px 카드에도 2~3배 밀도(레티나)까지 감당한다.
DEFAULT_WIDTH = 200
MIN_WIDTH = 40
MAX_WIDTH = 1600

_CACHE_MAX_ITEMS = 64
_CACHE_MAX_BYTES = 8 * 1024 * 1024
_CACHE_TTL_SECONDS = 24 * 60 * 60

# JPEG 화질. 카드에서 눈에 띄는 손실 없이 원본의 1/20 안팎으로 줄어든다.
_JPEG_QUALITY = 82

# 디컴프레션 폭탄 방지: 일반 폰 사진(12~48MP)은 통과하고, 그보다 큰 픽셀의 이미지는
# 헤더 치수만 보고 거른다(디코딩 전). 2MB 이하 PNG 가 수억 픽셀로 풀려 메모리를 고갈시키는 것을 막는다.
MAX_IMAGE_PIXELS = 40_000_000


@dataclass(frozen=True)
class Thumb:
    data: bytes
    mime: str


_cache: dict[tuple[str, int], tuple[float, Thumb]] = {}
_cache_bytes = 0
_lock = threading.Lock()


def parse_width(value: object) -> int | None:
    """쿼리 값 `w` 를 폭으로 읽는다. 없거나 이상하면 `None`(원본).

    잘못된 값(문자·0·음수)에 422 를 내지 않는다. 사진 주소는 앱·웹이 그대로 쓰는
    공개 경로라, 오래된 캐시가 붙은 주소라도 사진은 보여야 한다.
    """
    if value is None or isinstance(value, bool):
        return None
    text = str(value).strip()
    if not text.isdigit():
        return None
    width = int(text)
    if width < MIN_WIDTH:
        return None
    return min(width, MAX_WIDTH)


def _cache_get(key: tuple[str, int]) -> Thumb | None:
    global _cache_bytes
    with _lock:
        entry = _cache.get(key)
        if entry is None:
            return None
        stored_at, thumb = entry
        if time.monotonic() - stored_at > _CACHE_TTL_SECONDS:
            _cache_bytes -= len(thumb.data)
            _cache.pop(key, None)
            return None
        return thumb


def _cache_put(key: tuple[str, int], thumb: Thumb) -> None:
    global _cache_bytes
    with _lock:
        previous = _cache.get(key)
        if previous is not None:
            _cache_bytes -= len(previous[1].data)
        _cache[key] = (time.monotonic(), thumb)
        _cache_bytes += len(thumb.data)
        # 오래된 것부터 버린다(딕셔너리는 넣은 순서를 지킨다).
        while _cache and (len(_cache) > _CACHE_MAX_ITEMS or _cache_bytes > _CACHE_MAX_BYTES):
            oldest = next(iter(_cache))
            _cache_bytes -= len(_cache.pop(oldest)[1].data)


def clear_cache() -> None:
    """테스트·메모리 회수용."""
    global _cache_bytes
    with _lock:
        _cache.clear()
        _cache_bytes = 0


def image_dimensions(raw: bytes) -> tuple[int, int] | None:
    """이미지 헤더만 읽어 (가로, 세로)를 돌려준다. Pillow 가 못 여는 형식(HEIC 등)은 `None`.

    `Image.open` 은 픽셀을 풀지 않고 헤더만 읽으므로 거대 이미지에도 메모리를 거의 쓰지 않는다.
    """
    try:
        from PIL import Image
    except ModuleNotFoundError:  # pragma: no cover - 운영 이미지에는 Pillow 가 있다.
        return None
    try:
        with Image.open(io.BytesIO(raw)) as image:
            return image.width, image.height
    except Exception:
        # 깨진 파일·`DecompressionBombError`·지원하지 않는 형식 모두 치수 판단 불가로 본다.
        return None


def exceeds_pixel_limit(width: int, height: int) -> bool:
    """가로×세로가 `MAX_IMAGE_PIXELS` 를 넘는지."""
    return width > 0 and height > 0 and width * height > MAX_IMAGE_PIXELS


def _resize(raw: bytes, mime: str, width: int) -> Thumb | None:
    try:
        from PIL import Image, ImageOps
    except ModuleNotFoundError:  # pragma: no cover - 운영 이미지에는 Pillow 가 있다.
        return None

    try:
        with Image.open(io.BytesIO(raw)) as image:
            if exceeds_pixel_limit(image.width, image.height):
                # 픽셀 폭탄은 여기서 끝낸다. 아래 resize 가 전체 픽셀을 디코딩하지 않는다.
                return None
            if image.width <= width:
                return None
            height = max(1, round(image.height * (width / image.width)))
            resized = ImageOps.exif_transpose(image).resize((width, height), Image.LANCZOS)
            has_alpha = resized.mode in ("RGBA", "LA", "PA") or (
                resized.mode == "P" and "transparency" in resized.info
            )
            out = io.BytesIO()
            if has_alpha:
                resized.convert("RGBA").save(out, format="PNG", optimize=True)
                return Thumb(out.getvalue(), "image/png")
            resized.convert("RGB").save(
                out, format="JPEG", quality=_JPEG_QUALITY, optimize=True, progressive=True
            )
            return Thumb(out.getvalue(), "image/jpeg")
    except Exception:
        # HEIC 처럼 Pillow 기본 빌드가 못 여는 형식, 깨진 파일 모두 원본으로 폴백한다.
        return None


def thumbnail(photo_id: str, raw: bytes, mime: str, width: int) -> Thumb | None:
    """`width` 폭 썸네일. 원본이 그보다 작거나 줄이지 못하면 `None`."""
    if width >= MAX_WIDTH or not mime.startswith("image/"):
        # MAX_WIDTH 요청은 "원본"과 같은 뜻으로 둔다(상세 화면용).
        return None
    key = (photo_id, width)
    cached = _cache_get(key)
    if cached is not None:
        return cached
    thumb = _resize(raw, mime, width)
    if thumb is not None:
        # 썸네일이 원본보다 커지는 경우(작은 PNG 등)에는 원본을 쓰게 한다.
        if len(thumb.data) >= len(raw):
            return None
        _cache_put(key, thumb)
    return thumb
