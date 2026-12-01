"""공유 지도 웹 페이지(`/m/{slug}`) 렌더링 (issue #11).

- 카카오톡·문자·인스타 DM·트위터에 링크를 붙였을 때 제목·설명·대표 이미지가 보이도록
  `og:*`·`twitter:card` 메타 태그를 **서버에서** 채운다(SNS 크롤러는 자바스크립트를 실행하지 않는다).
- 페이지에는 공유한 장소 정보만 담는다. 계정 식별자·이메일·전체 저장 목록은 절대 넣지 않는다.
- "통째로 내 지도에 담기" 버튼은 `POST /api/collections/{slug}/clone`을 부른다.
"""

from __future__ import annotations

import html
import json
from typing import Any

SITE_NAME = "핀맵"
SITE_TAGLINE = "링크 한 번으로 통째로 내 지도에"
OG_IMAGE_PATH = "/static/og-share.png"

CATEGORY_EMOJI = {"식당": "🍽️", "카페": "☕", "디저트": "🍰", "바": "🍷", "기타": "📍"}

FAVICON = (
    "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E"
    "%3Ccircle cx='16' cy='16' r='14' fill='%23FF5A5F'/%3E"
    "%3Cpath d='M16 8c-3.1 0-5.5 2.4-5.5 5.4 0 4 5.5 9.6 5.5 9.6s5.5-5.6 5.5-9.6C21.5 10.4 19.1 8 16 8z' fill='white'/%3E"
    "%3Ccircle cx='16' cy='13.3' r='2' fill='%23FF5A5F'/%3E%3C/svg%3E"
)


def _js_string(value: str) -> str:
    """`<script>` 안에 넣을 JSON 문자열. `</script>`로 빠져나가지 못하게 `<`를 escape한다."""
    return json.dumps(value, ensure_ascii=False).replace("<", "\\u003c")


def share_url(base_url: str, slug: str) -> str:
    return f"{base_url.rstrip('/')}/m/{slug}"


def og_image_url(base_url: str) -> str:
    return f"{base_url.rstrip('/')}{OG_IMAGE_PATH}"


def og_title(collection: dict[str, Any], place_count: int) -> str:
    """카카오톡 카드 제목: 코스 이름 + 장소 수."""
    title = (collection.get("title") or "공유된 지도").strip()
    return f"{title} · {place_count}곳" if place_count else title


def og_description(collection: dict[str, Any], items: list[dict[str, Any]]) -> str:
    """코스 이름·장소 수·대표 장소 1~3곳을 한 줄로 요약한다."""
    parts: list[str] = []
    if collection.get("region"):
        parts.append(str(collection["region"]))
    parts.append(f"장소 {len(items)}곳")
    names = [str(item["name"]) for item in items[:3] if item.get("name")]
    description = " · ".join(parts)
    if names:
        description += f" | {', '.join(names)}"
        if len(items) > len(names):
            description += " 외"
    return f"{description} | {SITE_TAGLINE}"


def _place_row(item: dict[str, Any], include_notes: bool) -> str:
    emoji = CATEGORY_EMOJI.get(str(item.get("category")), "📍")
    meta = " · ".join(
        str(value) for value in (item.get("region"), item.get("category")) if value
    )
    menus = " · ".join(
        str(menu.get("name"))
        for menu in (item.get("menus") or [])[:2]
        if menu.get("name")
    )
    tags = "".join(
        f'<span class="tag">{html.escape(str(tag))}</span>' for tag in (item.get("tags") or [])[:3]
    )
    note = ""
    if include_notes and item.get("note"):
        note = f'<p class="note">📝 {html.escape(str(item["note"]))}</p>'
    return f"""
      <li class="place">
        <span class="place-emoji" aria-hidden="true">{emoji}</span>
        <div class="place-body">
          <p class="place-name">{html.escape(str(item.get("name") or ""))}</p>
          <p class="place-meta">{html.escape(meta)}</p>
          {f'<p class="place-menus">🍽️ {html.escape(menus)}</p>' if menus else ''}
          {f'<div class="tags">{tags}</div>' if tags else ''}
          {note}
        </div>
      </li>"""


def render_share_page(
    collection: dict[str, Any],
    items: list[dict[str, Any]],
    *,
    base_url: str,
    include_notes: bool,
) -> str:
    slug = str(collection["slug"])
    title = og_title(collection, len(items))
    description = og_description(collection, items)
    page_url = share_url(base_url, slug)
    image_url = og_image_url(base_url)
    subtitle = " · ".join(
        str(value)
        for value in (collection.get("region"), f"{len(items)}곳")
        if value
    )
    intro = html.escape(str(collection.get("description") or "")).strip()
    rows = "".join(_place_row(item, include_notes) for item in items)
    empty = '<p class="empty">공유된 장소가 아직 없어요.</p>'

    return f"""<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <meta name="theme-color" content="#FF5A5F" />
  <meta name="robots" content="noindex, follow" />
  <title>{html.escape(title)} · {SITE_NAME}</title>
  <meta name="description" content="{html.escape(description)}" />
  <meta property="og:type" content="website" />
  <meta property="og:site_name" content="{SITE_NAME}" />
  <meta property="og:title" content="{html.escape(title)}" />
  <meta property="og:description" content="{html.escape(description)}" />
  <meta property="og:image" content="{html.escape(image_url)}" />
  <meta property="og:image:width" content="1200" />
  <meta property="og:image:height" content="630" />
  <meta property="og:image:alt" content="{html.escape(title)}" />
  <meta property="og:url" content="{html.escape(page_url)}" />
  <meta property="og:locale" content="ko_KR" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="{html.escape(title)}" />
  <meta name="twitter:description" content="{html.escape(description)}" />
  <meta name="twitter:image" content="{html.escape(image_url)}" />
  <link rel="icon" href="{FAVICON}" />
  <style>
    :root {{
      --accent: #FF5A5F;
      --accent-soft: #FFF1F1;
      --ink: #1F2328;
      --ink-2: #444B54;
      --muted: #6B7280;
      --line: #E7E3DD;
      --surface: #FFFFFF;
      --bg: #F7F5F2;
    }}
    * {{ box-sizing: border-box; }}
    body {{
      margin: 0;
      background: var(--bg);
      color: var(--ink);
      font-family: -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Pretendard",
        "Malgun Gothic", "Segoe UI", Roboto, sans-serif;
      -webkit-font-smoothing: antialiased;
    }}
    .page {{ max-width: 640px; margin: 0 auto; padding: 20px 20px 140px; }}
    .brand {{ display: flex; align-items: center; gap: 8px; font-weight: 800; letter-spacing: -0.02em; }}
    .brand-mark {{
      width: 30px; height: 30px; border-radius: 10px; background: var(--accent); color: #fff;
      display: grid; place-items: center; font-size: 15px;
    }}
    .hero {{ margin: 22px 0 18px; }}
    .eyebrow {{ margin: 0 0 6px; font-size: 12px; font-weight: 700; color: var(--accent); letter-spacing: 0.02em; }}
    h1 {{ margin: 0; font-size: 26px; line-height: 1.28; letter-spacing: -0.03em; }}
    .sub {{ margin: 8px 0 0; font-size: 13px; color: var(--muted); }}
    .intro {{ margin: 10px 0 0; font-size: 14px; line-height: 1.55; color: var(--ink-2); }}
    .card {{ background: var(--surface); border: 1px solid var(--line); border-radius: 18px; padding: 16px 16px 6px; }}
    .card h2 {{ margin: 0 0 4px; font-size: 13px; color: var(--muted); letter-spacing: 0.01em; }}
    .places {{ list-style: none; margin: 0; padding: 0; }}
    .place {{ display: flex; gap: 12px; padding: 14px 0; border-bottom: 1px solid var(--line); }}
    .place:last-child {{ border-bottom: 0; }}
    .place-emoji {{
      width: 38px; height: 38px; flex: 0 0 38px; border-radius: 12px; background: var(--accent-soft);
      display: grid; place-items: center; font-size: 18px;
    }}
    .place-body {{ min-width: 0; flex: 1; }}
    .place-name {{ margin: 0; font-size: 15.5px; font-weight: 700; letter-spacing: -0.02em; }}
    .place-meta {{ margin: 2px 0 0; font-size: 12.5px; color: var(--muted); }}
    .place-menus {{ margin: 4px 0 0; font-size: 12.5px; color: var(--ink-2); }}
    .tags {{ display: flex; flex-wrap: wrap; gap: 5px; margin-top: 6px; }}
    .tag {{
      font-size: 11.5px; font-weight: 600; color: var(--ink-2); background: var(--bg);
      border-radius: 7px; padding: 3px 7px;
    }}
    .note {{ margin: 6px 0 0; font-size: 12.5px; color: var(--muted); }}
    .empty {{ padding: 18px 0; margin: 0; font-size: 13.5px; color: var(--muted); }}
    .cta {{
      position: fixed; left: 0; right: 0; bottom: 0; padding: 14px 20px calc(14px + env(safe-area-inset-bottom));
      background: linear-gradient(180deg, rgba(247,245,242,0) 0%, var(--bg) 40%);
    }}
    .cta-inner {{ max-width: 600px; margin: 0 auto; }}
    .btn {{
      width: 100%; border: 0; border-radius: 14px; padding: 15px 16px; font-size: 15.5px; font-weight: 800;
      color: #fff; background: var(--accent); box-shadow: 0 10px 22px rgba(255, 90, 95, 0.28);
      font-family: inherit; cursor: pointer;
    }}
    .btn:disabled {{ opacity: 0.65; box-shadow: none; }}
    .btn-secondary {{
      margin-top: 8px; background: transparent; color: var(--ink-2); border: 1px solid var(--line);
      box-shadow: none; font-weight: 700;
    }}
    .status {{ min-height: 18px; margin: 8px 0 0; font-size: 12.5px; color: var(--muted); text-align: center; }}
    .status.is-done {{ color: #16794C; font-weight: 700; }}
    .app-link {{ display: block; margin-top: 6px; text-align: center; font-size: 12.5px; color: var(--muted); }}
    a {{ color: inherit; }}
  </style>
</head>
<body>
  <main class="page">
    <div class="brand"><span class="brand-mark" aria-hidden="true">핀</span>{SITE_NAME}</div>

    <section class="hero">
      <p class="eyebrow">공유된 지도</p>
      <h1>{html.escape(str(collection.get("title") or "공유된 지도"))}</h1>
      <p class="sub">{html.escape(subtitle)}</p>
      {f'<p class="intro">{intro}</p>' if intro else ''}
    </section>

    <section class="card">
      <h2>담긴 장소</h2>
      {f'<ul class="places">{rows}</ul>' if rows else empty}
    </section>
  </main>

  <div class="cta">
    <div class="cta-inner">
      <button type="button" class="btn" id="btnClone">통째로 내 지도에 담기</button>
      <button type="button" class="btn btn-secondary" id="btnCopy">링크 복사</button>
      <p class="status" id="cloneStatus" role="status" aria-live="polite"></p>
      <a class="app-link" href="pinmap://m/{html.escape(slug)}">핀맵 앱에서 열기</a>
    </div>
  </div>

  <script>
    (function () {{
      var slug = {_js_string(slug)};
      var pageUrl = {_js_string(page_url)};
      var button = document.getElementById('btnClone');
      var status = document.getElementById('cloneStatus');
      var copy = document.getElementById('btnCopy');

      function setStatus(text, done) {{
        status.textContent = text;
        status.className = done ? 'status is-done' : 'status';
      }}

      button.addEventListener('click', async function () {{
        if (button.disabled) return;
        button.disabled = true;
        button.textContent = '담는 중…';
        try {{
          var response = await fetch('/api/collections/' + encodeURIComponent(slug) + '/clone', {{
            method: 'POST',
            headers: {{ Accept: 'application/json' }}
          }});
          var data = null;
          try {{ data = await response.json(); }} catch (error) {{ data = null; }}
          if (!response.ok) {{
            var message = data && data.error && data.error.message
              ? data.error.message
              : '담지 못했어요. 잠시 뒤 다시 시도해 주세요.';
            setStatus(message, false);
            button.disabled = false;
            button.textContent = '통째로 내 지도에 담기';
            return;
          }}
          var created = data.created_count || 0;
          var skipped = data.skipped_count || 0;
          if (created > 0) {{
            setStatus(created + '곳을 내 지도에 담았어요' + (skipped ? ' (' + skipped + '곳은 이미 있어요)' : ''), true);
            button.textContent = '담김 ✓';
          }} else {{
            setStatus('이미 내 지도에 모두 있어요' + (skipped ? ' (' + skipped + '곳)' : ''), true);
            button.textContent = '이미 담김 ✓';
          }}
        }} catch (error) {{
          setStatus('네트워크에 연결하지 못했어요. 잠시 뒤 다시 시도해 주세요.', false);
          button.disabled = false;
          button.textContent = '통째로 내 지도에 담기';
        }}
      }});

      copy.addEventListener('click', async function () {{
        try {{
          if (navigator.share) {{ await navigator.share({{ title: document.title, url: pageUrl }}); return; }}
          await navigator.clipboard.writeText(pageUrl);
          copy.textContent = '링크를 복사했어요';
          setTimeout(function () {{ copy.textContent = '링크 복사'; }}, 1800);
        }} catch (error) {{
          copy.textContent = '주소창의 링크를 복사해 주세요';
        }}
      }});
    }})();
  </script>
</body>
</html>
"""


def render_missing_page(base_url: str) -> str:
    """폐기·오타 링크. 어떤 정보도 노출하지 않는 404 페이지."""
    return f"""<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="robots" content="noindex" />
  <title>공유 링크를 찾을 수 없어요 · {SITE_NAME}</title>
  <link rel="icon" href="{FAVICON}" />
  <style>
    body {{
      margin: 0; min-height: 100vh; display: grid; place-items: center; background: #F7F5F2;
      color: #1F2328; font-family: -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo",
        "Pretendard", "Malgun Gothic", sans-serif; padding: 24px; text-align: center;
    }}
    h1 {{ font-size: 20px; margin: 0 0 8px; }}
    p {{ margin: 0; color: #6B7280; font-size: 13.5px; line-height: 1.6; }}
    a {{ display: inline-block; margin-top: 18px; color: #FF5A5F; font-weight: 700; }}
  </style>
</head>
<body>
  <div>
    <h1>공유 링크를 찾을 수 없어요</h1>
    <p>주소가 잘못됐거나, 공유한 사람이 링크를 폐기했어요.<br />핀맵에서는 이런 링크를 확인할 수 없어요.</p>
    <a href="{html.escape(base_url.rstrip("/") + "/")}">핀맵 열기</a>
  </div>
</body>
</html>
"""
