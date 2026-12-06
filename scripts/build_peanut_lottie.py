"""땅콩 마스코트 Lottie(5.x) JSON 생성기.

손으로 쓰면 좌표·이징이 어긋나기 쉬워서, 색·도형·키프레임을 한 곳에서 계산해
`mobile/assets/lottie/peanut-mascot.json` 을 만든다. 만든 파일은 그대로 앱에 들어가고,
같은 도형 값으로 미리보기 PNG 도 그린다(render_peanut_preview.py).

디자인: 화이트 배경 위 플랫 미니멀 벡터(토스·카카오뱅크·당근·쏙핀 계열).
- 몸: 땅콩 금색 #F8C948, 위쪽 하이라이트 #FFE082, 얇은 외곽선 #E3A82F
- 눈: #191F28 (자연스러운 깜빡임), 볼: #FF9E9E, 입: 작은 미소
- 포인트: 지도 핀 하나와 반짝이 3개
- 움직임: 3초 루프 — 가볍게 들썩(호흡), 눈 깜빡, 핀 톡 튀어나옴, 반짝이 반짝
"""

from __future__ import annotations

import json
import math
from pathlib import Path

W, H = 300, 300
FR = 30
OP = 90  # 3초


def rgb(hex_color: str) -> list[float]:
    value = hex_color.lstrip("#")
    return [round(int(value[i : i + 2], 16) / 255, 5) for i in (0, 2, 4)] + [1]


C_BODY = "#F8C948"
C_HIGHLIGHT = "#FFE082"
C_OUTLINE = "#E3A82F"
C_INK = "#191F28"
C_BLUSH = "#FF9E9E"
C_PIN = "#F59E0B"
C_SPARKLE = "#FFD666"
C_WHITE = "#FFFFFF"


def stat(value) -> dict:
    return {"a": 0, "k": value}


def ease_in_out() -> tuple[dict, dict]:
    return ({"x": [0.42], "y": [1]}, {"x": [0.58], "y": [0]})


def key(t: int, s, e=None, *, easing=True) -> dict:
    """키프레임 하나. 차원 수에 맞춰 이징 배열을 채운다."""
    dims = len(s) if isinstance(s, list) else 1
    item: dict = {"t": t, "s": s}
    if e is not None:
        item["e"] = e
    if easing:
        i, o = ease_in_out()
        item["i"] = {"x": i["x"] * dims, "y": i["y"] * dims}
        item["o"] = {"x": o["x"] * dims, "y": o["y"] * dims}
    return item


def anim(keys: list[dict]) -> dict:
    return {"a": 1, "k": keys}


def el(center, size, name: str = "", size_anim: dict | None = None) -> dict:
    return {
        "ty": "el",
        "p": stat([round(center[0], 2), round(center[1], 2)]),
        "s": size_anim if size_anim is not None else stat([round(size[0], 2), round(size[1], 2)]),
        "d": 1,
        "nm": name or "ellipse",
    }


def path(points, in_tangents=None, out_tangents=None, closed=True, name="path") -> dict:
    n = len(points)
    in_tangents = in_tangents or [[0, 0]] * n
    out_tangents = out_tangents or [[0, 0]] * n
    return {
        "ty": "sh",
        "ks": stat(
            {
                "i": [[round(x, 2), round(y, 2)] for x, y in in_tangents],
                "o": [[round(x, 2), round(y, 2)] for x, y in out_tangents],
                "v": [[round(x, 2), round(y, 2)] for x, y in points],
                "c": closed,
            }
        ),
        "nm": name,
    }


def fill(hex_color: str, opacity: float = 100, name="fill") -> dict:
    return {"ty": "fl", "c": stat(rgb(hex_color)), "o": stat(opacity), "r": 1, "nm": name}


def stroke(hex_color: str, width: float, opacity: float = 100, name="stroke") -> dict:
    return {
        "ty": "st",
        "c": stat(rgb(hex_color)),
        "o": stat(opacity),
        "w": stat(width),
        "lc": 2,
        "lj": 2,
        "ml": 4,
        "nm": name,
    }


def tr(position=(0, 0), scale=(100, 100), rotation=0, opacity=100, *, anchor=(0, 0), scale_anim=None, opacity_anim=None, rotation_anim=None) -> dict:
    return {
        "ty": "tr",
        "p": stat([position[0], position[1]]),
        "a": stat([anchor[0], anchor[1]]),
        "s": scale_anim if scale_anim is not None else stat([scale[0], scale[1]]),
        "r": rotation_anim if rotation_anim is not None else stat(rotation),
        "o": opacity_anim if opacity_anim is not None else stat(opacity),
        "nm": "transform",
    }


def group(items: list[dict], name: str) -> dict:
    return {"ty": "gr", "it": items, "nm": name}


def star_path(radius: float) -> dict:
    inner = radius * 0.28
    pts = [
        (0, -radius), (inner, -inner), (radius, 0), (inner, inner),
        (0, radius), (-inner, inner), (-radius, 0), (-inner, -inner),
    ]
    tangents = [[0, 0]] * 8
    return path(pts, tangents, tangents, True, "sparkle")


def build() -> dict:
    # --- 몸(위·아래 두 덩이) -------------------------------------------------
    bottom = (150, 190)
    top = (150, 112)
    body_bottom = (150, 138)
    body_top = (132, 120)

    body = group(
        [
            el(top, body_top, "body-top"),
            el(bottom, body_bottom, "body-bottom"),
            fill(C_BODY, 100, "body-fill"),
            tr(),
        ],
        "body",
    )

    # 하이라이트: 왼쪽 위에서 들어오는 부드러운 빛 두 개.
    highlight = group(
        [
            el((126, 92), (42, 26), "gloss"),
            el((112, 80), (12, 12), "gloss-dot"),
            fill(C_HIGHLIGHT, 88, "gloss-fill"),
            tr(position=(126, 92), anchor=(126, 92), rotation=-24),
        ],
        "highlight",
    )

    # --- 얼굴 ---------------------------------------------------------------
    def eye(cx: int) -> dict:
        # 눈 깜빡임: 52~60프레임에서 세로로 납작해졌다 돌아온다.
        blink = anim(
            [
                key(0, [21, 26]),
                key(50, [21, 26]),
                key(54, [21, 4]),
                key(58, [21, 26]),
                key(OP, [21, 26]),
            ]
        )
        return el((cx, 122), (21, 26), f"eye-{cx}", size_anim=blink)

    face = group(
        [
            eye(126),
            eye(174),
            fill(C_INK, 100, "eye-fill"),
            tr(),
        ],
        "eyes",
    )

    glints = group(
        [
            el((121, 114), (7, 7), "glint-left"),
            el((169, 114), (7, 7), "glint-right"),
            el((133, 130), (3.4, 3.4), "glint-left-small"),
            el((181, 130), (3.4, 3.4), "glint-right-small"),
            fill(C_WHITE, 92, "glint-fill"),
            tr(),
        ],
        "glints",
    )

    blush = group(
        [
            el((99, 152), (34, 17), "blush-left"),
            el((201, 152), (34, 17), "blush-right"),
            fill(C_BLUSH, 58, "blush-fill"),
            tr(),
        ],
        "blush",
    )

    # 입: 아주 작은 미소 곡선(아래로 볼록).
    smile = group(
        [
            path(
                [(-14, -3), (0, 9), (14, -3)],
                [[0, 0], [-7, -1], [-5, 7]],
                [[5, 7], [7, -1], [0, 0]],
                False,
                "smile",
            ),
            stroke(C_INK, 4.2, 100, "smile-stroke"),
            tr(position=(150, 148)),
        ],
        "mouth",
    )

    # --- 지도 핀 포인트 -----------------------------------------------------
    pin_pop = anim(
        [
            key(0, [0, 0]),
            key(16, [0, 0]),
            key(26, [118, 118]),
            key(32, [100, 100]),
            key(OP, [100, 100]),
        ]
    )
    pin_tilt = anim(
        [
            key(0, 8),
            key(45, 3),
            key(OP, 8),
        ]
    )
    # 핀은 색이 두 가지(주황 몸 + 흰 구멍)라 그룹을 나눠 그리고, 같은 변환을 똑같이 준다.
    def pin_transform() -> dict:
        return tr(position=(236, 92), scale_anim=pin_pop, rotation_anim=pin_tilt)

    pin_body = group(
        [
            el((0, -7), (30, 30), "pin-head"),
            path(
                [(-10, 2), (10, 2), (0, 24)],
                [[0, 0], [2, 0], [0, 0]],
                [[0, 0], [-2, 0], [0, 0]],
                True,
                "pin-tail",
            ),
            fill(C_PIN, 100, "pin-fill"),
            pin_transform(),
        ],
        "pin-body",
    )
    pin_hole = group(
        [
            el((0, -7), (11, 11), "pin-hole"),
            fill(C_WHITE, 95, "pin-hole-fill"),
            pin_transform(),
        ],
        "pin-hole",
    )

    # --- 반짝이 -------------------------------------------------------------
    def sparkle(cx: int, cy: int, radius: float, start: int, peak: int, end: int) -> dict:
        twinkle = anim(
            [
                key(0, [16, 16]),
                key(start, [16, 16]),
                key(peak, [100, 100]),
                key(end, [16, 16]),
                key(OP, [16, 16]),
            ]
        )
        return group(
            [
                star_path(radius),
                fill(C_SPARKLE, 100, "sparkle-fill"),
                tr(position=(cx, cy), scale_anim=twinkle),
            ],
            f"sparkle-{cx}-{cy}",
        )

    sparkles = [sparkle(90, 70, 13, 6, 16, 32), sparkle(212, 54, 9, 30, 42, 58), sparkle(206, 158, 7.5, 60, 72, 84)]

    mascot = {
        "ddd": 0,
        "ind": 1,
        "ty": 4,
        "nm": "peanut-mascot",
        "sr": 1,
        "ks": {
            "o": stat(100),
            "r": stat(0),
            "p": anim([key(0, [150, 151]), key(45, [150, 144]), key(OP, [150, 151])]),
            "a": stat([150, 150]),
            "s": anim([key(0, [100, 100]), key(45, [102.4, 98.8]), key(OP, [100, 100])]),
        },
        "ao": 0,
        "shapes": [body, highlight, face, glints, blush, smile, pin_body, pin_hole, *sparkles],
        "ip": 0,
        "op": OP,
        "st": 0,
        "bm": 0,
    }

    # 바닥 그림자: 캐릭터가 떠오를 때 조금 작아지고 옅어진다(무게감).
    shadow = {
        "ddd": 0,
        "ind": 2,
        "ty": 4,
        "nm": "ground-shadow",
        "sr": 1,
        "ks": {
            "o": anim([key(0, [10]), key(45, [6]), key(OP, [10])]),
            "r": stat(0),
            "p": stat([150, 262]),
            "a": stat([0, 0]),
            "s": anim([key(0, [100, 100]), key(45, [92, 100]), key(OP, [100, 100])]),
        },
        "ao": 0,
        "shapes": [
            group(
                [
                    el((0, 0), (122, 18), "shadow"),
                    fill(C_INK, 100, "shadow-fill"),
                    tr(),
                ],
                "shadow",
            )
        ],
        "ip": 0,
        "op": OP,
        "st": 0,
        "bm": 0,
    }

    return {
        "v": "5.7.4",
        "fr": FR,
        "ip": 0,
        "op": OP,
        "w": W,
        "h": H,
        "nm": "땅콩 마스코트",
        "ddd": 0,
        "assets": [],
        "layers": [mascot, shadow],
        "markers": [{"tm": 0, "cm": "greeting", "dr": 30}, {"tm": 30, "cm": "blink", "dr": 30}],
    }


def main() -> None:
    target = Path(__file__).resolve().parents[1] / "mobile" / "assets" / "lottie" / "peanut-mascot.json"
    target.parent.mkdir(parents=True, exist_ok=True)
    data = build()
    text = json.dumps(data, ensure_ascii=False, indent=2)
    target.write_text(text + "\n", encoding="utf-8")
    print(f"wrote {target} ({len(text)} bytes, {len(data['layers'])} layers)")


if __name__ == "__main__":
    main()
