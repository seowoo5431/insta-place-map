"""공유 카드 이미지 — 카카오톡 미리보기(1200×630)와 인스타 스토리(1080×1920) PNG.

- 링크를 붙였을 때 **장소·코스마다 다른 그림**이 뜨도록 서버에서 그린다(동적 OG, #22).
- 앱은 같은 주소를 그대로 `Share` 에 넘겨 이미지 카드로 보낸다(#21). 네이티브 모듈이 필요 없다.
- 디자인은 앱의 흰 바탕·땅콩색·코랄 포인트를 따른다. 캐릭터는 스플래시 전용 원칙이라 넣지 않는다.
- Pillow 나 한글 폰트가 없으면 `None` 을 돌려주고 호출부가 정적 `og-share.png` 로 물러선다.
  (이미지가 없는 것보다 기본 카드가 낫다.)
"""

from __future__ import annotations

import io
import threading
from collections.abc import Iterable
from pathlib import Path
from typing import Any

FONT_DIR = Path(__file__).resolve().parents[1] / "static" / "fonts"
REGULAR_FONT = FONT_DIR / "NotoSansKR-Regular-Subset.ttf"
BOLD_FONT = FONT_DIR / "NotoSansKR-Bold-Subset.ttf"

# 앱 테마와 같은 색. 공유 카드가 앱 화면과 이어져 보이게 한다.
INK = (23, 24, 28)
INK_SOFT = (75, 80, 88)
MUTED = (133, 139, 148)
LINE = (234, 236, 239)
PEANUT = (224, 142, 69)
PEANUT_DEEP = (196, 115, 44)
PEANUT_SOFT = (255, 244, 232)
CORAL = (255, 107, 87)
CORAL_SOFT = (255, 239, 236)
SURFACE = (245, 246, 248)
WHITE = (255, 255, 255)

MAX_TITLE_LINES = 2

_font_cache: dict[tuple[int, bool], Any] = {}
_font_lock = threading.Lock()
_available: bool | None = None


def available() -> bool:
    """Pillow 와 한글 폰트가 둘 다 있는지(한 번만 확인)."""
    global _available
    if _available is None:
        try:
            from PIL import Image  # noqa: F401

            _available = REGULAR_FONT.exists() and BOLD_FONT.exists()
        except Exception:  # Pillow 미설치
            _available = False
    return _available


def _font(size: int, bold: bool = False):
    key = (size, bold)
    cached = _font_cache.get(key)
    if cached is not None:
        return cached
    from PIL import ImageFont

    font = ImageFont.truetype(str(BOLD_FONT if bold else REGULAR_FONT), size)
    with _font_lock:
        _font_cache[key] = font
    return font


def _width(draw, text: str, font) -> int:
    return int(draw.textlength(text, font=font))


def _fit(draw, text: str, font, limit: int) -> str:
    """한 줄에 안 들어가면 끝을 `…` 로 줄인다."""
    text = (text or "").strip()
    if _width(draw, text, font) <= limit:
        return text
    ellipsis = "…"
    cut = text
    while cut and _width(draw, cut + ellipsis, font) > limit:
        cut = cut[:-1]
    return (cut.rstrip() + ellipsis) if cut else ""


def _wrap(draw, text: str, font, limit: int, max_lines: int = MAX_TITLE_LINES) -> list[str]:
    """공백 기준으로 줄바꿈. 줄 수를 넘으면 마지막 줄을 `…` 로 자른다."""
    words = (text or "").split()
    if not words:
        return []
    lines: list[str] = []
    current = ""
    for word in words:
        candidate = f"{current} {word}".strip()
        if _width(draw, candidate, font) <= limit or not current:
            current = candidate
            continue
        lines.append(current)
        current = word
        if len(lines) == max_lines:
            break
    if len(lines) < max_lines and current:
        lines.append(current)
    if len(lines) == max_lines:
        # 남은 말이 있으면 마지막 줄을 자른다.
        consumed = " ".join(lines)
        if len(consumed.replace(" ", "")) < len("".join(words)):
            lines[-1] = _fit(draw, lines[-1], font, limit) if _width(draw, lines[-1], font) <= limit else lines[-1]
    return [(_fit(draw, line, font, limit) if _width(draw, line, font) > limit else line) for line in lines]


def _rounded(draw, box, radius: int, fill) -> None:
    draw.rounded_rectangle(box, radius=radius, fill=fill)


def _pill(draw, xy, text: str, font, *, fill, ink, padding_x: int = 18, padding_y: int = 10) -> int:
    """알약 모양 배지. 그린 오른쪽 x 를 돌려준다."""
    x, y = xy
    width = _width(draw, text, font) + padding_x * 2
    height = font.size + padding_y * 2
    _rounded(draw, (x, y, x + width, y + height), height // 2, fill)
    draw.text((x + padding_x, y + padding_y - 2), text, font=font, fill=ink)
    return x + width


def _cover(image, size: tuple[int, int]):
    """사진을 비율 유지로 채워 자른다(가운데 기준)."""
    from PIL import Image

    target_w, target_h = size
    width, height = image.size
    if width <= 0 or height <= 0:
        return None
    scale = max(target_w / width, target_h / height)
    resized = image.resize((max(1, int(width * scale)), max(1, int(height * scale))), Image.LANCZOS)
    left = (resized.width - target_w) // 2
    top = (resized.height - target_h) // 2
    return resized.crop((left, top, left + target_w, top + target_h))


def _background(photo: bytes | None, size: tuple[int, int]):
    """사진이 있으면 흐린 배경 + 흰 막, 없으면 흰 바탕."""
    from PIL import Image, ImageFilter

    base = Image.new("RGB", size, WHITE)
    if not photo:
        return base, None
    try:
        source = Image.open(io.BytesIO(photo)).convert("RGB")
    except Exception:
        return base, None
    blurred = _cover(source, size)
    if blurred is None:
        return base, None
    blurred = blurred.filter(ImageFilter.GaussianBlur(18))
    overlay = Image.new("RGBA", size, (255, 255, 255, 226))
    base = Image.alpha_composite(blurred.convert("RGBA"), overlay).convert("RGB")
    return base, source


def _count_text(count: int | None) -> str | None:
    if count is None or count <= 0:
        return None
    return f"{count}곳"


def _place_lines(place_names: Iterable[str], limit: int = 3) -> list[str]:
    names = [str(name).strip() for name in place_names if str(name or "").strip()]
    return names[:limit]


def render_og_card(
    *,
    title: str,
    subtitle: str | None = None,
    count: int | None = None,
    place_names: Iterable[str] = (),
    photo: bytes | None = None,
) -> bytes | None:
    """카카오톡·문자 미리보기 카드(1200×630). 실패하면 `None`."""
    if not available():
        return None
    try:
        from PIL import Image, ImageDraw

        width, height = 1200, 630
        base, photo_image = _background(photo, (width, height))
        canvas = base.convert("RGBA")
        draw = ImageDraw.Draw(canvas)

        # 오른쪽에 대표 사진을 크게, 왼쪽에 글. 사진이 없으면 코랄 원 하나로 리듬을 준다.
        pad = 72
        photo_box = (700, 0, width, height)
        text_limit = photo_box[0] - pad - 40
        if photo_image is not None:
            cover = _cover(photo_image, (width - photo_box[0], height))
            if cover is not None:
                canvas.paste(cover, (photo_box[0], 0))
                # 글자가 사진 위로 넘어가지 않게 흰 그라데이션.
                gradient = Image.new("RGBA", (260, height), (255, 255, 255, 0))
                for x in range(gradient.width):
                    alpha = int(255 * (1 - x / gradient.width))
                    ImageDraw.Draw(gradient).line([(x, 0), (x, height)], fill=(255, 255, 255, alpha))
                canvas.alpha_composite(gradient, (photo_box[0] - 180, 0))
                draw = ImageDraw.Draw(canvas)
        else:
            draw.ellipse((820, 90, 1120, 390), fill=PEANUT_SOFT)
            draw.ellipse((900, 170, 1040, 310), fill=PEANUT)
            draw.ellipse((930, 200, 970, 240), fill=(255, 255, 255, 110))

        brand_font = _font(28, bold=True)
        _pill(draw, (pad, 56), "땅콩", brand_font, fill=PEANUT_SOFT, ink=PEANUT_DEEP, padding_x=20, padding_y=10)

        title_font = _font(62, bold=True)
        title_lines = _wrap(draw, title, title_font, text_limit, 2)
        y = 150
        for line in title_lines:
            draw.text((pad, y), line, font=title_font, fill=INK)
            y += 78

        if subtitle:
            subtitle_font = _font(28)
            for line in _wrap(draw, subtitle, subtitle_font, text_limit, 2):
                draw.text((pad, y + 10), line, font=subtitle_font, fill=INK_SOFT)
                y += 40

        y += 34
        count_label = _count_text(count)
        chip_x = pad
        if count_label:
            chip_x = _pill(draw, (pad, y), count_label, _font(30, bold=True), fill=CORAL_SOFT, ink=CORAL)
            chip_x += 12
        names = _place_lines(place_names, 3)
        if names:
            name_font = _font(26)
            text = " · ".join(names)
            draw.text((chip_x + 4, y + 8), _fit(draw, text, name_font, width - chip_x - pad - 60), font=name_font, fill=INK_SOFT)

        # 아래 얇은 브랜드 선.
        draw.rectangle((0, height - 10, width, height), fill=PEANUT)
        buffer = io.BytesIO()
        canvas.convert("RGB").save(buffer, format="PNG", optimize=True)
        return buffer.getvalue()
    except Exception:
        return None


def render_story_card(
    *,
    title: str,
    subtitle: str | None = None,
    count: int | None = None,
    place_names: Iterable[str] = (),
    photo: bytes | None = None,
) -> bytes | None:
    """인스타 스토리 카드(1080×1920, 9:16). 실패하면 `None`."""
    if not available():
        return None
    try:
        from PIL import ImageDraw

        width, height = 1080, 1920
        base, photo_image = _background(photo, (width, height))
        canvas = base.convert("RGBA")
        draw = ImageDraw.Draw(canvas)
        pad = 84

        brand_font = _font(34, bold=True)
        _pill(draw, (pad, 110), "땅콩", brand_font, fill=PEANUT_SOFT, ink=PEANUT_DEEP, padding_x=24, padding_y=12)
        draw.text((pad, 196), "나만의 장소 지도", font=_font(30), fill=MUTED)

        title_font = _font(84, bold=True)
        y = 330
        for line in _wrap(draw, title, title_font, width - pad * 2, 3):
            draw.text((pad, y), line, font=title_font, fill=INK)
            y += 112

        if subtitle:
            y += 18
            subtitle_font = _font(34)
            for line in _wrap(draw, subtitle, subtitle_font, width - pad * 2, 2):
                draw.text((pad, y), line, font=subtitle_font, fill=INK_SOFT)
                y += 50

        count_label = _count_text(count)
        if count_label:
            _pill(draw, (pad, y + 30), count_label, _font(38, bold=True), fill=CORAL_SOFT, ink=CORAL)
            y += 96

        # 카드: 대표 장소 4곳을 한 줄씩. 흰 바탕 위에서도 경계가 보이게 쿨그레이 면을 쓴다.
        names = _place_lines(place_names, 4)
        card_top = min(1240, max(860, y + 90))
        card_height = 560
        _rounded(draw, (pad, card_top, width - pad, card_top + card_height), 40, SURFACE)
        _rounded(draw, (pad, card_top + 36, pad + 8, card_top + card_height - 36), 4, CORAL)
        row_font = _font(40, bold=True)
        number_font = _font(34, bold=True)
        row_y = card_top + 46
        if photo_image is not None:
            thumb = _cover(photo_image, (120, 120))
            if thumb is not None:
                canvas.paste(thumb, (pad + 44, row_y))
                draw = ImageDraw.Draw(canvas)
                draw.rounded_rectangle((pad + 44, row_y, pad + 164, row_y + 120), radius=24, outline=LINE, width=2)
                row_y += 158
        for index, name in enumerate(names):
            top = row_y + index * 108
            draw.text((pad + 64, top + 8), str(index + 1), font=number_font, fill=CORAL)
            draw.text((pad + 130, top), _fit(draw, name, row_font, width - pad - 130 - 70), font=row_font, fill=INK)
        if not names:
            draw.text((pad + 64, row_y), "땅콩에서 모은 장소를 보여 드려요", font=row_font, fill=INK_SOFT)

        draw.text((pad, height - 150), "마음에 드는 곳은 통째로 내 지도에 담아 두세요", font=_font(28), fill=MUTED)
        draw.rectangle((0, height - 24, width, height), fill=PEANUT)

        buffer = io.BytesIO()
        canvas.convert("RGB").save(buffer, format="PNG", optimize=True)
        return buffer.getvalue()
    except Exception:
        return None
