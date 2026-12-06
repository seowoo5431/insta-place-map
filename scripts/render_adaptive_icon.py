"""안드로이드 적응형 아이콘 전경(1024²)을 만든다 — 얼굴이 안쪽 66% 안전영역에.

Play 런처는 적응형 아이콘의 가운데 72dp(108dp 중 66%)만 보장한다. 지금 `icon.png`
(빼꼼 구도, iOS 둥근사각용)를 그대로 전경으로 쓰면 원형·스퀴클 마스크에서 얼굴이 잘린다.
그래서 iOS 아이콘은 **그대로 두고**(손대지 않는다) 안드로이드 전경만 따로 그린다.

같은 브랜드(광택 나는 땅콩 금색 + 큰 glossy 눈 + 하이라이트)를 가운데에 놓고,
캐릭터의 바깥 지름이 1024의 약 61%(624px)가 되게 한다 → 어떤 마스크에도 안 잘린다.
"""

from __future__ import annotations

import math
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

SIZE = 1024
S = 3  # 슈퍼샘플(3배로 그린 뒤 줄여 계단현상을 없앤다)
W = SIZE * S


def lerp(a: float, b: float, t: float) -> float:
    return a + (b - a) * t


def mix(c1, c2, t: float):
    t = max(0.0, min(1.0, t))
    return tuple(int(round(lerp(c1[i], c2[i], t))) for i in range(3))


def radial_body(mask: Image.Image, light, bright, deep) -> Image.Image:
    """왼쪽 위 광원에서 퍼지는 부드러운 방사형 그라데이션."""
    small = 256
    grad = Image.new("RGB", (small, small))
    px = grad.load()
    cx = 0.34 * small
    cy = 0.30 * small
    max_d = math.hypot(small, small) * 0.62
    for y in range(small):
        for x in range(small):
            d = math.hypot(x - cx, y - cy) / max_d
            if d < 0.30:
                color = mix(bright, bright, 1.0)
            elif d < 0.78:
                color = mix(bright, light, (d - 0.30) / 0.48)
            else:
                color = mix(light, deep, min(1.0, (d - 0.78) / 0.30))
            px[x, y] = color
    grad = grad.resize((W, W), Image.LANCZOS)
    out = Image.new("RGB", (W, W), (255, 255, 255))
    out.paste(grad, (0, 0), mask)
    return out


def ellipse_mask(circles) -> Image.Image:
    mask = Image.new("L", (W, W), 0)
    draw = ImageDraw.Draw(mask)
    for (cx, cy, rx, ry) in circles:
        draw.ellipse([(cx - rx) * S, (cy - ry) * S, (cx + rx) * S, (cy + ry) * S], fill=255)
    return mask


def main() -> None:
    canvas = Image.new("RGBA", (W, W), (255, 255, 255, 255))

    # --- 땅콩 몸(아래 큰 덩이 + 위 작은 덩이) --------------------------------
    bottom = (512, 592, 238, 226)
    top = (512, 360, 168, 150)
    body_mask = ellipse_mask([bottom, top])

    body = radial_body(body_mask, light=(250, 178, 22), bright=(255, 216, 92), deep=(206, 112, 0))

    # 아래쪽 가장자리만 살짝 어둡게(공처럼 보이게). 가운데는 건드리지 않는다.
    edge = body_mask.filter(ImageFilter.GaussianBlur(16 * S)).point(lambda v: int(v * 0.22))
    dark = Image.new("RGB", (W, W), (188, 100, 0))
    body = Image.composite(dark, body, edge)
    canvas.paste(body, (0, 0), body_mask)

    # --- 하이라이트(광택) --------------------------------------------------
    gloss = Image.new("L", (W, W), 0)
    gd = ImageDraw.Draw(gloss)
    gd.ellipse([(596 - 62) * S, (372 - 128) * S, (596 + 62) * S, (372 + 128) * S], fill=255)
    gloss = gloss.rotate(-20, center=(596 * S, 372 * S), resample=Image.BICUBIC)
    gloss = gloss.filter(ImageFilter.GaussianBlur(9 * S)).point(lambda v: int(v * 0.78))
    gloss = Image.composite(gloss, Image.new("L", (W, W), 0), body_mask)
    canvas.paste(Image.new("RGBA", (W, W), (255, 255, 255, 255)), (0, 0), gloss)

    # 작은 반짝임 하나(왼쪽 가장자리 rim light).
    rim_light = Image.new("L", (W, W), 0)
    rd = ImageDraw.Draw(rim_light)
    rd.arc(
        [(512 - 226) * S, (592 - 214) * S, (512 + 226) * S, (592 + 214) * S],
        start=118, end=176, fill=255, width=7 * S,
    )
    rim_light = rim_light.filter(ImageFilter.GaussianBlur(3 * S)).point(lambda v: int(v * 0.55))
    rim_light = Image.composite(rim_light, Image.new("L", (W, W), 0), body_mask)
    canvas.paste(Image.new("RGBA", (W, W), (255, 245, 214, 255)), (0, 0), rim_light)

    draw = ImageDraw.Draw(canvas)

    # --- 눈(광택 나는 큰 눈) ----------------------------------------------
    for ex in (452, 572):
        eye_box = [ex - 38, 552 - 46, ex + 38, 552 + 46]
        draw.ellipse([eye_box[0] * S, eye_box[1] * S, eye_box[2] * S, eye_box[3] * S], fill=(28, 24, 22, 255))
        # 눈 테두리 아래쪽의 따뜻한 반사.
        draw.arc(
            [eye_box[0] * S, eye_box[1] * S, eye_box[2] * S, eye_box[3] * S],
            start=20, end=160, fill=(244, 156, 56, 235), width=4 * S,
        )
        # 흰 반짝임 두 개.
        gx = ex - 12
        draw.ellipse([(gx - 12) * S, (536 - 14) * S, (gx + 12) * S, (536 + 14) * S], fill=(255, 255, 255, 245))
        draw.ellipse([(ex + 8) * S, (566 - 5) * S, (ex + 19) * S, (566 + 6) * S], fill=(255, 255, 255, 190))

    # --- 눈썹 자국(작은 주황 갈고리) -----------------------------------------
    for bx in (446, 566):
        draw.arc(
            [(bx - 30) * S, (486 - 20) * S, (bx + 30) * S, (486 + 20) * S],
            start=196, end=330, fill=(198, 108, 10, 235), width=8 * S,
        )

    # --- 볼(아주 옅게) ------------------------------------------------------
    blush = Image.new("L", (W, W), 0)
    bd = ImageDraw.Draw(blush)
    for bx in (412, 612):
        bd.ellipse([(bx - 40) * S, (606 - 22) * S, (bx + 40) * S, (606 + 22) * S], fill=70)
    blush = blush.filter(ImageFilter.GaussianBlur(10 * S))
    blush = Image.composite(blush, Image.new("L", (W, W), 0), body_mask)
    canvas.paste(Image.new("RGBA", (W, W), (255, 150, 140, 255)), (0, 0), blush)

    # --- 작은 미소 ----------------------------------------------------------
    draw.arc(
        [(512 - 34) * S, (612 - 26) * S, (512 + 34) * S, (612 + 20) * S],
        start=20, end=160, fill=(96, 44, 6, 235), width=6 * S,
    )

    out = canvas.resize((SIZE, SIZE), Image.LANCZOS).convert("RGB")
    target = Path(__file__).resolve().parents[1] / "mobile" / "assets" / "adaptive-icon.png"
    out.save(target, "PNG", optimize=True)
    print(f"wrote {target}")


if __name__ == "__main__":
    main()
