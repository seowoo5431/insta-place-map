"""지도 클러스터 배지 PNG를 그린다(2026-12-14 쏙핀 스타일 줌·클러스터 개편).

왜 그림을 미리 굽나
- 네이버 지도 SDK 의 iOS 마커 커스텀 뷰(자식 View)는 **삽입되는 순간 한 번만**
  `CALayer renderInContext` 로 캡처된다. 그 순간 Text 는 아직 drawRect 전이라
  배경 원만 찍히고 숫자가 사라진다(2026-12-13 실기기 제보: 까만 원만 보임 —
  `render_route_badges.py` 참고).
- 그래서 클러스터 배지는 **원(그림) + 숫자(SDK 네이티브 caption)** 로 나눠 그린다.
  원은 이 스크립트가 굽고, 숫자는 지도 SDK 가 직접 글자로 그리므로 캡처와 무관하다.
- 낮/밤 두 장만 굽는다. 숫자는 네이티브 캡션이라 개수마다 파일을 만들 필요가 없다.

    python3 scripts/render_cluster_badges.py

결과: mobile/assets/cluster-badge/cluster-light.png, cluster-dark.png
색은 `mobile/src/utils/clusterBadge.ts` 의 CLUSTER_BADGE_COLORS 와 같아야 한다
(node 테스트가 대비를 검사한다).
"""
from __future__ import annotations

import pathlib

from PIL import Image, ImageDraw, ImageFilter

OUT = pathlib.Path(__file__).resolve().parent.parent / "mobile" / "assets" / "cluster-badge"

SCALE = 3
BOX_PT = 48          # 마커 상자(pt) — PlaceMap 의 CLUSTER_BADGE_BOX 와 같다
BADGE_PT = 40        # 원 지름(pt) — CLUSTER_BADGE_SIZE
RING_PT = 2.5        # 테두리 두께(pt) — 지도 위에서 원이 배경과 붙지 않게

# 낮: 쿨 그레이 원 + 흰 링. 밤: 밝은 회색 원 + 어두운 링(밤 지도 위에서 경계가 보이게).
THEMES = {
    "light": {"fill": "#6E6559", "ring": "#FFFFFF"},
    "dark": {"fill": "#B5AC9E", "ring": "#1C1A18"},
}


def pt(value: float) -> int:
    return round(value * SCALE)


def draw_badge(fill: str, ring: str) -> Image.Image:
    size = pt(BOX_PT)
    image = Image.new("RGBA", (size, size), (0, 0, 0, 0))

    center = size / 2
    outer = pt(BADGE_PT) / 2

    # 얕은 그림자(지도 위에서 떠 보이게) — 원 아래로 1pt.
    shadow = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    ImageDraw.Draw(shadow).ellipse(
        [center - outer, center - outer + pt(1.2), center + outer, center + outer + pt(1.2)],
        fill="#1F1B16",
    )
    shadow = shadow.filter(ImageFilter.GaussianBlur(pt(1.6)))
    shadow.putalpha(shadow.getchannel("A").point(lambda a: int(a * 0.22)))
    image.alpha_composite(shadow)

    draw = ImageDraw.Draw(image)
    # 링 → 안쪽 채움. (숫자는 들어가지 않는다 — SDK 네이티브 캡션이 그린다.)
    draw.ellipse([center - outer, center - outer, center + outer, center + outer], fill=ring)
    inner = outer - pt(RING_PT)
    draw.ellipse([center - inner, center - inner, center + inner, center + inner], fill=fill)
    return image


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    for name, theme in THEMES.items():
        draw_badge(theme["fill"], theme["ring"]).save(OUT / f"cluster-{name}.png")
    print(f"{len(THEMES)} badges → {OUT}")


if __name__ == "__main__":
    main()
