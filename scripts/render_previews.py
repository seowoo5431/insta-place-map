"""땅콩 Lottie 미니 렌더러 + 미리보기 2장.

`mobile/assets/lottie/peanut-mascot.json` 을 **그대로 읽어** 그리기 때문에, 미리보기 그림과
앱에서 재생되는 애니메이션의 모양·색이 같다(별도 그림을 다시 그리지 않는다).

출력
- /workspace/drafts/ttangkong-lottie-preview.png   … 3장 스토리보드(기본 인사·눈 깜빡·점프/핀)
- /workspace/drafts/ttangkong-login-v2-preview.png  … 로그인 화면 v2 시안(iPhone 비율)

한국어는 `/usr/share/fonts/pickle-hwp/NotoSansCJKkr-Regular.otf` 로만 그린다(빈 네모 없음).
"""

from __future__ import annotations

import json
import math
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

FONT_PATH = "/usr/share/fonts/pickle-hwp/NotoSansCJKkr-Regular.otf"
ROOT = Path(__file__).resolve().parents[1]
ANIM = json.loads((ROOT / "mobile" / "assets" / "lottie" / "peanut-mascot.json").read_text(encoding="utf-8"))

DRAFT_DIR = Path("/workspace/drafts")

INK = (25, 31, 40)
INK_SOFT = (78, 89, 104)
INK_FAINT = (98, 108, 122)
LINE = (236, 238, 242)
LINE_STRONG = (229, 232, 235)
SURFACE_MUTED = (246, 247, 249)
KAKAO = (254, 229, 0)
NAVER = (3, 199, 90)
APPLE = (25, 31, 40)


def font(size: int, weight: str = "Regular") -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(FONT_PATH, size)


# --------------------------------------------------------------------------- #
# Lottie 미니 렌더러 (이 파일에 쓰인 도형만: el, sh, fl, st, tr, ks 키프레임)
# --------------------------------------------------------------------------- #
def lerp(a, b, t):
    return a + (b - a) * t


def smooth(t: float) -> float:
    t = max(0.0, min(1.0, t))
    return t * t * (3 - 2 * t)


def eval_value(prop, frame: float):
    if prop is None:
        return None
    if prop.get("a", 0) == 0:
        return prop.get("k")
    keys = prop.get("k", [])
    if not keys:
        return None
    if frame <= keys[0]["t"]:
        return keys[0]["s"]
    for i in range(len(keys) - 1):
        k0, k1 = keys[i], keys[i + 1]
        if k0["t"] <= frame <= k1["t"]:
            span = max(1e-6, k1["t"] - k0["t"])
            t = smooth((frame - k0["t"]) / span)
            s0, s1 = k0.get("s"), k1.get("s")
            if isinstance(s0, list) and isinstance(s1, list):
                return [lerp(s0[j], s1[j], t) for j in range(len(s0))]
            return lerp(s0, s1, t)
    return keys[-1]["s"]


def transform_point(pt, anchor, scale, angle_deg, pos):
    """Lottie 변환: translate(pos) · rotate · scale · translate(-anchor)."""
    x = (pt[0] - anchor[0]) * scale[0] / 100.0
    y = (pt[1] - anchor[1]) * scale[1] / 100.0
    rad = math.radians(angle_deg)
    rx = x * math.cos(rad) - y * math.sin(rad)
    ry = x * math.sin(rad) + y * math.cos(rad)
    return (rx + pos[0], ry + pos[1])


def sample_bezier(p0, c1, c2, p1, steps=10):
    out = []
    for i in range(1, steps + 1):
        t = i / steps
        mt = 1 - t
        x = mt**3 * p0[0] + 3 * mt**2 * t * c1[0] + 3 * mt * t**2 * c2[0] + t**3 * p1[0]
        y = mt**3 * p0[1] + 3 * mt**2 * t * c1[1] + 3 * mt * t**2 * c2[1] + t**3 * p1[1]
        out.append((x, y))
    return out


def path_points(path_ks):
    shape = path_ks["k"]
    verts = shape["v"]
    in_t = shape["i"]
    out_t = shape["o"]
    closed = bool(shape.get("c"))
    pts = [tuple(v) for v in verts]
    result = []
    count = len(pts) if closed else len(pts) - 1
    for i in range(count):
        p0 = pts[i]
        p1 = pts[(i + 1) % len(pts)]
        c1 = (p0[0] + out_t[i][0], p0[1] + out_t[i][1])
        c2 = (p1[0] + in_t[(i + 1) % len(pts)][0], p1[1] + in_t[(i + 1) % len(pts)][1])
        if i == 0:
            result.append(p0)
        result.extend(sample_bezier(p0, c1, c2, p1))
    return result


def color_of(fill_prop, opacity):
    c = fill_prop["c"]["k"]
    rgb = tuple(int(round(c[i] * 255)) for i in range(3))
    alpha = int(round(255 * (fill_prop["o"]["k"] / 100.0) * (opacity / 100.0)))
    return rgb, alpha


def draw_layer(image: Image.Image, layer: dict, frame: float, scale: float) -> None:
    ks = layer["ks"]
    lp = eval_value(ks["p"], frame)
    ls = eval_value(ks["s"], frame)
    lr = eval_value(ks["r"], frame)
    la = eval_value(ks["o"], frame)
    la = la[0] if isinstance(la, list) else (la or 100)
    if la <= 0.5:
        return
    lp = (lp[0], lp[1])
    layer_s = (ls[0], ls[1])
    layer_r = lr[0] if isinstance(lr, list) else lr

    for group in layer.get("shapes", []):
        items = group.get("it", [])
        tr = next((item for item in items if item.get("ty") == "tr"), {"p": {"k": [0, 0]}, "s": {"k": [100, 100]}, "r": {"k": 0}, "o": {"k": 100}, "a": {"k": [0, 0]}})
        gp = eval_value(tr["p"], frame)
        gs = eval_value(tr["s"], frame)
        gr = eval_value(tr["r"], frame)
        gr = gr[0] if isinstance(gr, list) else gr
        go = eval_value(tr.get("o"), frame)
        go = go[0] if isinstance(go, list) else (go or 100)
        ga = eval_value(tr.get("a"), frame) or [0, 0]

        fill = next((item for item in items if item.get("ty") == "fl"), None)
        stroke = next((item for item in items if item.get("ty") == "st"), None)
        if not fill and not stroke:
            continue

        def to_screen(pt):
            gx = transform_point(pt, ga, gs, gr, gp)
            la_vec = eval_value(ks.get("a"), frame) or [0, 0]
            lx = transform_point(gx, la_vec, layer_s, layer_r, lp)
            return (lx[0] * scale, lx[1] * scale)

        mask = Image.new("L", image.size, 0)
        md = ImageDraw.Draw(mask)
        for item in items:
            if item.get("ty") == "el":
                center = item["p"]["k"]
                size = eval_value(item["s"], frame)
                rx, ry = size[0] / 2, size[1] / 2
                cx, cy = center[0], center[1]
                pts = []
                for k in range(48):
                    a = 2 * math.pi * k / 48
                    pts.append(to_screen((cx + rx * math.cos(a), cy + ry * math.sin(a))))
                md.polygon(pts, fill=255)
            elif item.get("ty") == "sh":
                pts = [to_screen(p) for p in path_points(item["ks"])]
                if item["ks"]["k"].get("c"):
                    md.polygon(pts, fill=255)
                else:
                    md.line(pts + [pts[0]], fill=255, width=max(2, int(3.4 * scale)))
        if fill:
            rgb, alpha = color_of(fill, go)
            alpha = int(alpha * la / 100.0)
            solid = Image.new("RGBA", image.size, rgb + (255,))
            layer_rgba = Image.composite(solid, Image.new("RGBA", image.size, (0, 0, 0, 0)), mask)
            layer_rgba.putalpha(layer_rgba.getchannel("A").point(lambda v: int(v * alpha / 255)))
            image.alpha_composite(layer_rgba)
        if stroke:
            w = stroke["w"]["k"] * scale
            rgba = tuple(int(round(c * 255)) for c in stroke["c"]["k"][:3]) + (int(255 * stroke["o"]["k"] / 100 * go / 100 * la / 100),)
            # 스트로크는 도형 윤곽선을 마스크 경계로 근사한다.
            line_layer = Image.new("RGBA", image.size, (0, 0, 0, 0))
            ld = ImageDraw.Draw(line_layer)
            for item in items:
                if item.get("ty") == "el":
                    continue
                if item.get("ty") == "sh" and not item["ks"]["k"].get("c"):
                    pts = [to_screen(p) for p in path_points(item["ks"])]
                    ld.line(pts, fill=rgba, width=max(2, int(round(w))), joint="curve")
            image.alpha_composite(line_layer)


def render_mascot(size: int, frame: float, background=(255, 255, 255, 255), ss: int = 3) -> Image.Image:
    """Lottie 한 프레임을 size×size 로 그린다(위아래 여유 포함)."""
    big = size * ss
    image = Image.new("RGBA", (big, big), background)
    scale = big / ANIM["w"]
    for layer in reversed(ANIM["layers"]):
        draw_layer(image, layer, frame, scale)
    return image.resize((size, size), Image.LANCZOS)


# --------------------------------------------------------------------------- #
# 1) Lottie 스토리보드
# --------------------------------------------------------------------------- #
def storyboard() -> None:
    frame_size = 360
    width, height = 1620, 800
    canvas = Image.new("RGB", (width, height), (255, 255, 255))
    draw = ImageDraw.Draw(canvas)
    draw.text((70, 52), "땅콩 마스코트 · Lottie 미리보기", font=font(38), fill=INK)
    draw.text(
        (70, 106),
        "3초 루프 · 30fps · 300×300 · 플랫 벡터(광택 없는 MZ 미니멀)",
        font=font(21),
        fill=INK_SOFT,
    )

    frames = [
        (0.0, "① 기본 인사", "가볍게 들썩이며 서 있는 기본 장면"),
        (54.0, "② 눈 깜빡", "52~60프레임에서 눈이 살짝 감긴다"),
        (26.0, "③ 통통 점프 · 지도 핀 톡", "핀이 튀어나오고 반짝이가 함께 터진다"),
    ]
    top = 170
    for index, (frame, title, caption) in enumerate(frames):
        x = 70 + index * (frame_size + 60)
        panel = Image.new("RGB", (frame_size, frame_size), (255, 255, 255))
        mascot = render_mascot(frame_size, frame)
        panel.paste(mascot, (0, 0), mascot)
        canvas.paste(panel, (x, top))
        draw.rounded_rectangle(
            [x, top, x + frame_size - 1, top + frame_size - 1],
            radius=28,
            outline=LINE,
            width=2,
        )
        draw.text((x, top + frame_size + 22), title, font=font(24), fill=INK)
        draw.text((x, top + frame_size + 56), caption, font=font(18), fill=INK_SOFT)

    swatches = [
        ("#F8C948 몸", (248, 201, 72)),
        ("#FFE082 하이라이트", (255, 224, 130)),
        ("#191F28 눈·입", (25, 31, 40)),
        ("#FF9E9E 볼", (255, 158, 158)),
        ("#F59E0B 핀", (245, 158, 11)),
        ("#FFD666 반짝이", (255, 214, 102)),
    ]
    y = 738
    x = 70
    for label, rgb in swatches:
        draw.rounded_rectangle([x, y - 12, x + 26, y + 14], radius=7, fill=rgb, outline=LINE_STRONG)
        draw.text((x + 36, y - 8), label, font=font(17), fill=INK_SOFT)
        x += 36 + int(draw.textlength(label, font=font(17))) + 34

    DRAFT_DIR.mkdir(parents=True, exist_ok=True)
    canvas.save(DRAFT_DIR / "ttangkong-lottie-preview.png", "PNG", optimize=True)
    print("wrote", DRAFT_DIR / "ttangkong-lottie-preview.png")


# --------------------------------------------------------------------------- #
# 2) 로그인 화면 v2
# --------------------------------------------------------------------------- #
def pill(draw, box, fill, outline=None, radius=None):
    r = radius if radius is not None else (box[3] - box[1]) / 2
    draw.rounded_rectangle(box, radius=r, fill=fill, outline=outline, width=2 if outline else 0)


def centered_text(draw, center_x, y, text, fnt, fill):
    w = draw.textlength(text, font=fnt)
    draw.text((center_x - w / 2, y), text, font=fnt, fill=fill)


def login_preview() -> None:
    W, H = 780, 1688  # iPhone 390×844 @2x
    canvas = Image.new("RGB", (W, H), (255, 255, 255))
    draw = ImageDraw.Draw(canvas)

    # 기기 프레임(검은 테두리 + 노치) — 시안이 화면처럼 보이게.
    draw.rounded_rectangle([8, 8, W - 9, H - 9], radius=96, outline=(15, 15, 17), width=14)
    draw.rounded_rectangle([34, 34, W - 35, H - 35], radius=78, fill=(255, 255, 255))
    draw.rounded_rectangle([W / 2 - 92, 46, W / 2 + 92, 82], radius=18, fill=(15, 15, 17))

    # 상태바
    draw.text((76, 92), "9:41", font=font(26), fill=INK)
    for i, bx in enumerate([640, 674, 708]):
        draw.rounded_rectangle([bx, 100, bx + 22, 110], radius=3, fill=INK if i < 2 else LINE_STRONG)

    cx = W / 2
    # 히어로: Lottie 프레임(인사 중간)
    hero_size = 286
    mascot = render_mascot(hero_size, frame=8.0)
    canvas.paste(mascot, (int(cx - hero_size / 2), 136), mascot)

    centered_text(draw, cx, 414, "땅콩", font(66), INK)
    centered_text(draw, cx, 500, "보고 지나친 맛집, 링크 한 번에 내 지도로", font(31), INK)
    centered_text(draw, cx, 546, "인스타·유튜브에서 본 곳, 까먹기 전에 1초 만에 쏙", font(23), INK_FAINT)

    # 소셜 버튼 4종
    btn_h = 104
    left, right = 74, W - 74
    y = 636
    labels = [
        ("카카오로 시작하기", KAKAO, INK, "kakao"),
        ("네이버로 시작하기", NAVER, (255, 255, 255), "naver"),
        ("Apple로 로그인", APPLE, (255, 255, 255), "apple"),
        ("Google로 로그인", (255, 255, 255), INK, "google"),
    ]
    for text, bg, fg, kind in labels:
        outline = LINE_STRONG if kind == "google" else None
        pill(draw, [left, y, right, y + btn_h], bg, outline)
        # 브랜드 마크
        mx, my = left + 74, y + btn_h / 2
        if kind == "kakao":
            draw.ellipse([mx - 20, my - 16, mx + 20, my + 16], fill=(25, 31, 40))
            draw.polygon([(mx - 4, my + 14), (mx + 8, my + 14), (mx + 2, my + 24)], fill=(25, 31, 40))
        elif kind == "naver":
            draw.rounded_rectangle([mx - 18, my - 18, mx + 18, my + 18], radius=6, fill=(255, 255, 255))
            draw.text((mx - 10, my - 17), "N", font=font(30), fill=NAVER)
        elif kind == "apple":
            draw.ellipse([mx - 16, my - 18, mx + 14, my + 16], fill=(255, 255, 255))
            draw.ellipse([mx + 6, my - 10, mx + 22, my + 6], fill=APPLE)  # 한 입
            draw.ellipse([mx - 2, my - 30, mx + 16, my - 16], fill=(255, 255, 255))  # 잎
            draw.line([mx + 1, my - 18, mx + 3, my - 8], fill=(255, 255, 255), width=4)  # 꼭지
        else:
            draw.ellipse([mx - 18, my - 18, mx + 18, my + 18], outline=(66, 133, 244), width=5)
            draw.text((mx - 11, my - 17), "G", font=font(28), fill=(66, 133, 244))
        tw = draw.textlength(text, font=font(31))
        draw.text((cx - tw / 2 + 16, y + btn_h / 2 - 22), text, font=font(31), fill=fg)
        y += btn_h + 18

    # 또는
    y += 18
    draw.line([left, y, cx - 40, y], fill=LINE, width=2)
    draw.line([cx + 40, y, right, y], fill=LINE, width=2)
    centered_text(draw, cx, y - 15, "또는", font(21), INK_FAINT)

    # 게스트 CTA
    y += 36
    pill(draw, [left, y, right, y + 100], SURFACE_MUTED)
    label = "로그인 없이 바로 둘러보기"
    tw = draw.textlength(label, font=font(29))
    draw.text((cx - tw / 2 - 10, y + 31), label, font=font(29), fill=INK)
    ax = cx + tw / 2 + 12
    draw.line([ax, int(y + 50), ax + 26, int(y + 50)], fill=INK, width=4)
    draw.line([ax + 16, int(y + 40), ax + 26, int(y + 50)], fill=INK, width=4)
    draw.line([ax + 16, int(y + 60), ax + 26, int(y + 50)], fill=INK, width=4)

    centered_text(draw, cx, y + 118, "게스트로도 저장·공유·파티가 모두 돼요. 나중에 로그인하면 그대로 이어져요.", font(19), INK_FAINT)

    # 푸터
    centered_text(draw, cx, H - 150, "계속하면 이용약관과 개인정보 처리방침에 동의하는 것으로 봐요.", font(19), INK_FAINT)
    links = ["개인정보 처리방침", "이용약관", "고객센터"]
    gap = 30
    widths = [draw.textlength(t, font=font(19)) for t in links]
    total = sum(widths) + gap * (len(links) - 1)
    lx = cx - total / 2
    for text, w in zip(links, widths):
        draw.text((lx, H - 112), text, font=font(19), fill=INK_SOFT)
        lx += w + gap

    DRAFT_DIR.mkdir(parents=True, exist_ok=True)
    canvas.save(DRAFT_DIR / "ttangkong-login-v2-preview.png", "PNG", optimize=True)
    print("wrote", DRAFT_DIR / "ttangkong-login-v2-preview.png")


if __name__ == "__main__":
    storyboard()
    login_preview()
