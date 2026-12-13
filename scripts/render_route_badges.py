"""맛집 동선 번호 배지 PNG를 그린다(0.2.0 (1216) 핀 숫자 수정).

왜 그림을 미리 굽나
- 네이버 지도 SDK 의 iOS 마커 커스텀 뷰(자식 View)는 **삽입되는 순간 한 번만**
  `CALayer renderInContext` 로 캡처된다. 그 순간 Text 는 아직 drawRect 전이라
  배경 원·테두리만 찍히고 숫자는 사라진다(2026-12-13 실기기 제보: 까만 원만 보임).
- 그래서 숫자를 마커 자식 View 의 Text 로 두지 않고, 숫자를 구워 넣은 PNG 를
  `image` prop 으로 넘긴다. SDK 가 이미지 자체를 아이콘으로 그리므로 캡처 문제가 없다.
- 파일은 3x 픽셀(36pt 상자 → 108px)로 굽고, 마커 width/height 36 에 맞춰 그린다.

    python3 scripts/render_route_badges.py

결과: mobile/assets/route-badge/badge-<n>.png, badge-active-<n>.png (1~6)
"""
from __future__ import annotations

import pathlib

from PIL import Image, ImageDraw, ImageFilter, ImageFont

OUT = pathlib.Path(__file__).resolve().parent.parent / "mobile" / "assets" / "route-badge"
FONT = "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf"

SCALE = 3
BOX_PT = 36          # 마커 상자(px) — PlaceMap 의 ROUTE_BADGE_BOX 와 같다
BADGE_PT = 30        # 원 지름(px)
RING_PT = 2          # 흰 링 두께(px)
DIGIT_PT = 13        # 숫자 크기(px)

INK = "#191F28"      # light theme ink
AMBER = "#F5A623"    # light theme accentIcon
WHITE = "#FFFFFF"
ON_AMBER = "#191F28"  # light theme onPeanut

MAX_STOPS = 6


def pt(value: float) -> int:
    return round(value * SCALE)


def draw_badge(fill: str, digit_color: str, label: str) -> Image.Image:
    size = pt(BOX_PT)
    image = Image.new("RGBA", (size, size), (0, 0, 0, 0))

    center = size / 2
    outer = pt(BADGE_PT) / 2

    # 얕은 그림자(지도 위에서 떠 보이게) — 원 아래로 1pt.
    shadow = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    ImageDraw.Draw(shadow).ellipse(
        [center - outer, center - outer + pt(1.2), center + outer, center + outer + pt(1.2)],
        fill="#0F172A",
    )
    shadow = shadow.filter(ImageFilter.GaussianBlur(pt(1.6)))
    shadow.putalpha(shadow.getchannel("A").point(lambda a: int(a * 0.22)))
    image.alpha_composite(shadow)

    draw = ImageDraw.Draw(image)
    # 흰 링(원 테두리) → 안쪽 채움.
    draw.ellipse([center - outer, center - outer, center + outer, center + outer], fill=WHITE)
    inner = outer - pt(RING_PT)
    draw.ellipse([center - inner, center - inner, center + inner, center + inner], fill=fill)

    font = ImageFont.truetype(FONT, pt(DIGIT_PT))
    box = draw.textbbox((0, 0), label, font=font)
    text_w = box[2] - box[0]
    text_h = box[3] - box[1]
    # 숫자는 광학적으로 가운데(글꼴 베어링만큼 보정).
    draw.text(
        (center - text_w / 2 - box[0], center - text_h / 2 - box[1] - pt(0.4)),
        label,
        font=font,
        fill=digit_color,
    )
    return image


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    for number in range(1, MAX_STOPS + 1):
        draw_badge(INK, WHITE, str(number)).save(OUT / f"badge-{number}.png")
        draw_badge(AMBER, ON_AMBER, str(number)).save(OUT / f"badge-active-{number}.png")
    print(f"{MAX_STOPS * 2} badges → {OUT}")


if __name__ == "__main__":
    main()
