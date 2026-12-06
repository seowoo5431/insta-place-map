"""안드로이드 적응형 아이콘이 런처 마스크에서 잘리지 않는지 눈으로 확인하는 그림.

- 왼쪽: 전체 1024 캔버스 + 가운데 66%(675px) 안전 원 가이드
- 가운데: 원형 마스크(픽셀 런처 계열)
- 오른쪽: 스퀴클(둥근사각) 마스크(삼성·갤럭시 기본)

출력: /workspace/drafts/android-icon-check.png
"""

from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

FONT = "/usr/share/fonts/pickle-hwp/NotoSansCJKkr-Regular.otf"
ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "mobile" / "assets" / "adaptive-icon.png"
OUT = Path("/workspace/drafts/android-icon-check.png")

PANEL = 420
GAP = 60
MARGIN = 60


def font(size: int) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(FONT, size)


def circle_mask(size: int) -> Image.Image:
    mask = Image.new("L", (size * 4, size * 4), 0)
    ImageDraw.Draw(mask).ellipse([0, 0, size * 4 - 1, size * 4 - 1], fill=255)
    return mask.resize((size, size), Image.LANCZOS)


def squircle_mask(size: int) -> Image.Image:
    mask = Image.new("L", (size * 4, size * 4), 0)
    radius = int(size * 4 * 0.235)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, size * 4 - 1, size * 4 - 1], radius=radius, fill=255)
    return mask.resize((size, size), Image.LANCZOS)


def main() -> None:
    icon = Image.open(SRC).convert("RGB")
    width = MARGIN * 2 + PANEL * 3 + GAP * 2
    height = 760
    canvas = Image.new("RGB", (width, height), (255, 255, 255))
    draw = ImageDraw.Draw(canvas)

    draw.text((MARGIN, 40), "안드로이드 적응형 아이콘 점검 — 땅콩", font=font(34), fill=(25, 31, 40))
    draw.text(
        (MARGIN, 88),
        "가운데 66%(675px) 안전 원 안에 얼굴이 모두 들어오면 어떤 런처 마스크에서도 잘리지 않는다.",
        font=font(20),
        fill=(78, 89, 104),
    )

    top = 150
    # 1) 전체 캔버스 + 안전 원
    panel1 = icon.resize((PANEL, PANEL), Image.LANCZOS)
    dx = MARGIN
    canvas.paste(panel1, (dx, top))
    guide = ImageDraw.Draw(canvas, "RGBA")
    inset = PANEL * (1 - 0.66) / 2
    guide.ellipse(
        [dx + inset, top + inset, dx + PANEL - inset, top + PANEL - inset],
        outline=(232, 85, 61, 255),
        width=3,
    )
    guide.ellipse([dx + inset, top + inset, dx + PANEL - inset, top + PANEL - inset], outline=(255, 255, 255, 160), width=1)
    draw.text((dx, top + PANEL + 18), "① 전체 1024 · 빨간 원 = 안전 영역(66%)", font=font(20), fill=(25, 31, 40))

    # 2) 원형 마스크
    dx = MARGIN + PANEL + GAP
    panel2 = Image.new("RGB", (PANEL, PANEL), (255, 255, 255))
    panel2.paste(icon.resize((PANEL, PANEL), Image.LANCZOS), (0, 0), circle_mask(PANEL))
    canvas.paste(panel2, (dx, top))
    draw.text((dx, top + PANEL + 18), "② 원형 마스크(픽셀 런처)", font=font(20), fill=(25, 31, 40))

    # 3) 스퀴클 마스크
    dx = MARGIN + (PANEL + GAP) * 2
    panel3 = Image.new("RGB", (PANEL, PANEL), (255, 255, 255))
    panel3.paste(icon.resize((PANEL, PANEL), Image.LANCZOS), (0, 0), squircle_mask(PANEL))
    canvas.paste(panel3, (dx, top))
    draw.text((dx, top + PANEL + 18), "③ 스퀴클 마스크(갤럭시 기본)", font=font(20), fill=(25, 31, 40))

    draw.text(
        (MARGIN, top + PANEL + 76),
        "· 캐릭터 바깥 지름 ≈ 608px(1024의 59%), 안전 원 지름 675px 안쪽 → 얼굴·눈썹·미소 모두 보존",
        font=font(19),
        fill=(78, 89, 104),
    )
    draw.text(
        (MARGIN, top + PANEL + 108),
        "· iOS `icon.png`(빼꼼 구도)는 손대지 않았다. 안드로이드 전경만 새로 그렸다.",
        font=font(19),
        fill=(78, 89, 104),
    )

    OUT.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(OUT, "PNG", optimize=True)
    print(f"wrote {OUT}")


if __name__ == "__main__":
    main()
