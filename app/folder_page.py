"""공유 폴더 웹 미리보기."""

from html import escape
from typing import Any

from .services import share_interest
from .share_page import SITE_NAME, _place_card, og_description, og_image_url, og_title


def render_folder_page(
    folder: dict[str, Any], items: list[dict[str, Any]], base_url: str, *, ref: str = ""
) -> str:
    title = f"{folder['emoji'] or ''} {folder['title']}".strip()
    og = escape(og_title({"title": title}, len(items)))
    description = escape(og_description({}, items))
    code = escape(folder["share_code"])
    target = share_interest.target_for("f", str(folder["share_code"]))
    ref = share_interest.normalize_ref(ref) or share_interest.ref_for(target)
    cards = "".join(_place_card({**item, "menus": item["menu"]}, index, False)
                    for index, item in enumerate(items, 1))
    header = share_interest.render_brand_header(
        f"{base_url.rstrip('/')}/static/icon.png", chip="공유 폴더"
    )
    return f"""<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex, follow">
  <title>{og} · {SITE_NAME}</title>
  <meta property="og:type" content="website">
  <meta property="og:title" content="{og}">
  <meta property="og:description" content="{description}">
  <meta property="og:image" content="{escape(og_image_url(base_url))}">
  <meta property="og:url" content="{escape(base_url.rstrip('/'))}/f/{code}">
  <style>
    body {{ margin: 0; background: #fff; color: #17181c; font: 16px system-ui, sans-serif; }}
    main {{ max-width: 584px; margin: auto; padding: 18px 18px 100px; }}
    header, .place {{ border: 1px solid #eee; border-radius: 20px; padding: 16px; }}
    header {{ background: #fff4e8; }} h1 {{ margin: 4px 0; }}
    ul {{ list-style: none; padding: 0; display: grid; gap: 10px; }}
    .place {{ display: flex; gap: 12px; }} .place p {{ margin: 0 0 4px; }}
    .place-name {{ font-weight: 800; }} .place-meta, .tag {{ color: #585b63; font-size: .85rem; }}
    .tag {{ display: inline-block; padding: 3px 6px; background: #fff4e8; margin: 4px; }}
    .app-link {{ display: inline-block; padding: 14px 20px; border-radius: 14px;
      background: #a63828; color: white; text-decoration: none; font-weight: 700; }}
  </style>
</head>
<body>
  <main>
    {header}
    <header><span>{SITE_NAME} 공유 폴더</span><h1>{escape(title)}</h1><p>{len(items)}곳</p></header>
    <ul>{cards}</ul>
    <a class="app-link" href="pinmap://f/{code}{escape(share_interest.query_ref(ref))}">땅콩에서 열기</a>
    <p class="place-meta">앱에서 열면 친구·연인과 이 폴더를 함께 담을 수 있어요.</p>
    <div style="margin-top:14px;">{share_interest.render_interest_cta(target, ref)}</div>
  </main>
  {share_interest.interest_script()}
</body>
</html>"""
