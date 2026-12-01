#!/usr/bin/env python3
"""공유 링크 미리보기(OG) 대표 이미지 생성 (issue #11).

카카오톡·문자·트위터는 링크를 붙이면 `og:image`를 카드로 보여 준다. 그 이미지를
저장소에 커밋된 정적 파일(`app/static/og-share.png`)로 두고, 이 스크립트로 다시 만들 수 있다.

    python scripts/make_og_image.py            # app/static/og-share.png 갱신
    python scripts/make_og_image.py --out /tmp/x.png

- 글자는 넣지 않는다(한글 폰트가 없는 환경에서도 같은 결과가 나오게).
- 색·모양은 앱의 브랜드(코랄 #FF5A5F, 핀 모양)를 따른다.
- Pillow는 개발 도구 전용이라 requirements에는 넣지 않는다(생성된 PNG만 저장소에 둔다).
"""

from __future__ import annotations

import argparse
from pathlib import Path

from PIL import Image, ImageDraw

SIZE = (1200, 630)  # 카카오톡·트위터 카드 권장 비율(1.91:1)
SCALE = 2  # 계단 현상을 줄이려고 2배로 그린 뒤 줄인다.
TOP_COLOR = (255, 123, 107)
BOTTOM_COLOR = (255, 74, 96)
BRAND = (255, 90, 95)


def _gradient(draw: ImageDraw.ImageDraw, width: int, height: int) -> None:
    for y in range(height):
        for_x = y / max(height - 1, 1)
        color = tuple(
            int(TOP_COLOR[index] + (BOTTOM_COLOR[index] - TOP_COLOR[index]) * for_x) for index in range(3)
        )
        draw.line([(0, y), (width, y)], fill=color)


def _pin(draw: ImageDraw.ImageDraw, cx: int, cy: int, size: int, fill, hole) -> None:
    """핀 모양: 위는 원, 아래는 뾰족한 꼬리(지도 마커)."""
    radius = size // 2
    draw.ellipse([cx - radius, cy - size, cx + radius, cy], fill=fill)
    draw.polygon(
        [(cx - radius * 0.72, cy - radius * 0.42), (cx + radius * 0.72, cy - radius * 0.42), (cx, cy + radius * 0.5)],
        fill=fill,
    )
    hole_radius = max(4, radius // 3)
    draw.ellipse(
        [cx - hole_radius, cy - radius - hole_radius // 2, cx + hole_radius, cy - radius + hole_radius * 1.5],
        fill=hole,
    )


def build(out_path: Path) -> Path:
    width, height = SIZE[0] * SCALE, SIZE[1] * SCALE
    image = Image.new("RGB", (width, height), TOP_COLOR)
    draw = ImageDraw.Draw(image)
    _gradient(draw, width, height)

    overlay = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    layer = ImageDraw.Draw(overlay)

    # 지도 위 경로처럼 보이게 하는 점선 + 장소 핀 3개.
    route = [(width * 0.18, height * 0.70), (width * 0.38, height * 0.46), (width * 0.62, height * 0.62), (width * 0.82, height * 0.38)]
    for index in range(0, len(route) - 1):
        start, end = route[index], route[index + 1]
        steps = 22
        for step in range(steps):
            if step % 2:
                continue
            t0, t1 = step / steps, (step + 0.6) / steps
            x0 = start[0] + (end[0] - start[0]) * t0
            y0 = start[1] + (end[1] - start[1]) * t0
            x1 = start[0] + (end[0] - start[0]) * t1
            y1 = start[1] + (end[1] - start[1]) * t1
            layer.line([(x0, y0), (x1, y1)], fill=(255, 255, 255, 150), width=int(5 * SCALE))

    for index, (x, y) in enumerate(route):
        r = (17 if index in (0, len(route) - 1) else 11) * SCALE
        layer.ellipse([x - r, y - r, x + r, y + r], fill=(255, 255, 255, 235))
        inner = int(r * 0.42)
        layer.ellipse([x - inner, y - inner, x + inner, y + inner], fill=(*BRAND, 255))

    # 가운데 큰 핀(브랜드 마크).
    _pin(layer, int(width * 0.5), int(height * 0.44), int(118 * SCALE), (255, 255, 255, 245), (*BRAND, 255))

    image = Image.alpha_composite(image.convert("RGBA"), overlay).convert("RGB")
    image = image.resize(SIZE, Image.LANCZOS)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    image.save(out_path, "PNG", optimize=True)
    return out_path


def main(argv: list[str] | None = None) -> int:
    root = Path(__file__).resolve().parents[1]
    parser = argparse.ArgumentParser(description="공유 링크 OG 대표 이미지 생성")
    parser.add_argument("--out", default=str(root / "app" / "static" / "og-share.png"))
    args = parser.parse_args(argv)
    path = build(Path(args.out))
    print(f"saved {path} ({SIZE[0]}x{SIZE[1]})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
