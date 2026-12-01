#!/usr/bin/env python3
"""공유 링크 미리보기(OG) 대표 이미지 생성 (issue #11).

카카오톡·문자·트위터·인스타 DM 은 링크를 붙이면 `og:image` 를 카드로 보여 준다.
그 이미지를 저장소에 커밋된 정적 파일(`app/static/og-share.png`)로 두고, 이 스크립트로 다시 만든다.

    python scripts/make_og_image.py            # app/static/og-share.png 갱신
    python scripts/make_og_image.py --out /tmp/x.png

- 글자는 넣지 않는다(한글 폰트가 없는 환경에서도 같은 결과가 나오게).
- 색은 브랜드 팔레트(화이트→소프트 크림 바탕, 캐러멜, 땅콩 노랑 핀)를 따르고,
  가운데에는 앱 아이콘(`app/static/icon.png`)을 그대로 얹어 어떤 화면에서 봐도 앱과 같은 얼굴이 뜨게 한다.
- Pillow 는 개발 도구 전용이라 requirements 에는 넣지 않는다(생성된 PNG 만 저장소에 둔다).
"""

from __future__ import annotations

import argparse
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

SIZE = (1200, 630)  # 카카오톡·트위터 카드 권장 비율(1.91:1)
SCALE = 2  # 계단 현상을 줄이려고 2배로 그린 뒤 줄인다.

TOP_COLOR = (255, 255, 255)  # 순백
BOTTOM_COLOR = (255, 246, 226)  # 소프트 크림(땅콩 버터 톤)
ROSE = (206, 168, 116)  # 따뜻한 캐러멜(산책 경로 점선·카드 그림자)
PIN = (255, 196, 110)  # 땅콩 노랑
PIN_DEEP = (240, 158, 70)  # 지도 핀 앰버


def _gradient(draw: ImageDraw.ImageDraw, width: int, height: int) -> None:
    for y in range(height):
        ratio = y / max(height - 1, 1)
        color = tuple(
            int(TOP_COLOR[index] + (BOTTOM_COLOR[index] - TOP_COLOR[index]) * ratio) for index in range(3)
        )
        draw.line([(0, y), (width, y)], fill=color)


def _rounded_mask(size: tuple[int, int], radius: int) -> Image.Image:
    mask = Image.new("L", size, 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, size[0] - 1, size[1] - 1], radius=radius, fill=255)
    return mask


def _dots(layer: ImageDraw.ImageDraw, route: list[tuple[float, float]], width: int) -> None:
    for index in range(0, len(route) - 1):
        start, end = route[index], route[index + 1]
        steps = 26
        for step in range(steps):
            if step % 2:
                continue
            t0, t1 = step / steps, (step + 0.6) / steps
            x0 = start[0] + (end[0] - start[0]) * t0
            y0 = start[1] + (end[1] - start[1]) * t0
            x1 = start[0] + (end[0] - start[0]) * t1
            y1 = start[1] + (end[1] - start[1]) * t1
            layer.line([(x0, y0), (x1, y1)], fill=(*ROSE, 80), width=width)


def build(out_path: Path, icon_path: Path) -> Path:
    width, height = SIZE[0] * SCALE, SIZE[1] * SCALE
    image = Image.new("RGB", (width, height), TOP_COLOR)
    draw = ImageDraw.Draw(image)
    _gradient(draw, width, height)

    overlay = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    layer = ImageDraw.Draw(overlay)

    # 지도 위 산책 경로처럼 보이는 점선 + 작은 장소 핀 4개.
    route = [
        (width * 0.12, height * 0.74),
        (width * 0.28, height * 0.50),
        (width * 0.72, height * 0.58),
        (width * 0.88, height * 0.32),
    ]
    _dots(layer, route, int(5 * SCALE))
    for index, (x, y) in enumerate(route):
        r = (16 if index in (0, len(route) - 1) else 10) * SCALE
        layer.ellipse([x - r, y - r, x + r, y + r], fill=(255, 255, 255, 245))
        inner = int(r * 0.5)
        layer.ellipse([x - inner, y - inner, x + inner, y + inner], fill=(*PIN_DEEP, 255))

    # 가운데 앱 아이콘 카드(흰 테두리 + 부드러운 그림자) — 받는 사람이 앱 아이콘을 알아보게.
    card = int(height * 0.62)
    card_size = (card, card)
    pad = int(card * 0.07)
    card_x = width // 2 - card // 2
    card_y = height // 2 - card // 2 + int(height * 0.02)

    shadow = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    ImageDraw.Draw(shadow).rounded_rectangle(
        [card_x, card_y + int(card * 0.04), card_x + card, card_y + card + int(card * 0.04)],
        radius=int(card * 0.24),
        fill=(*ROSE, 70),
    )
    overlay = Image.alpha_composite(overlay, shadow.filter(ImageFilter.GaussianBlur(int(14 * SCALE))))
    layer = ImageDraw.Draw(overlay)
    layer.rounded_rectangle(
        [card_x, card_y, card_x + card, card_y + card],
        radius=int(card * 0.24),
        fill=(255, 255, 255, 255),
    )

    image = Image.alpha_composite(image.convert("RGBA"), overlay)
    if icon_path.exists():
        icon = Image.open(icon_path).convert("RGB")
        inner_size = card - pad * 2
        icon = icon.resize((inner_size, inner_size), Image.LANCZOS).convert("RGBA")
        icon.putalpha(_rounded_mask((inner_size, inner_size), int(inner_size * 0.20)))
        image.paste(icon, (card_x + pad, card_y + pad), icon)

    image = image.convert("RGB").resize(SIZE, Image.LANCZOS)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    image.save(out_path, "PNG", optimize=True)
    return out_path


def main(argv: list[str] | None = None) -> int:
    root = Path(__file__).resolve().parents[1]
    parser = argparse.ArgumentParser(description="공유 링크 OG 대표 이미지 생성")
    parser.add_argument("--out", default=str(root / "app" / "static" / "og-share.png"))
    parser.add_argument("--icon", default=str(root / "app" / "static" / "icon.png"))
    args = parser.parse_args(argv)
    path = build(Path(args.out), Path(args.icon))
    print(f"saved {path} ({SIZE[0]}x{SIZE[1]})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
