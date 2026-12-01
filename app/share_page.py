"""공유 지도 웹 페이지(`/m/{slug}`) 렌더링 (issue #11).

- 카카오톡·문자·인스타 DM·트위터에 링크를 붙였을 때 제목·설명·대표 이미지가 보이도록
  `og:*`·`twitter:card` 메타 태그를 **서버에서** 채운다(SNS 크롤러는 자바스크립트를 실행하지 않는다).
- 페이지에는 공유한 장소 정보만 담는다. 계정 식별자·이메일·전체 저장 목록은 절대 넣지 않는다.
- "통째로 내 지도에 담기" 버튼은 `POST /api/collections/{slug}/clone`을 부른다.
- 링크를 받은 친구가 **앱을 설치하지 않아도** 첫 화면에서 장소 카드를 훑고 한 번에 담도록
  (땅콩 리브랜딩·바이럴 최적화) 히어로 → 카드 리스트 → 하단 고정 CTA 순서로 구성한다.
"""

from __future__ import annotations

import html
import json
from typing import Any

SITE_NAME = "땅콩"
SITE_TAGLINE = "링크 한 번으로 통째로 내 지도에"
OG_IMAGE_PATH = "/static/og-share.png"
ICON_PATH = "/static/icon.png"
APPLE_TOUCH_ICON_PATH = "/static/apple-touch-icon.png"
THEME_COLOR = "#FFFDF8"

CATEGORY_EMOJI = {"식당": "🍽️", "카페": "☕", "디저트": "🍰", "바": "🍷", "기타": "📍"}

FAVICON = ICON_PATH


def _js_string(value: str) -> str:
    """`<script>` 안에 넣을 JSON 문자열. `</script>`로 빠져나가지 못하게 `<`를 escape한다."""
    return json.dumps(value, ensure_ascii=False).replace("<", "\\u003c")


def share_url(base_url: str, slug: str) -> str:
    return f"{base_url.rstrip('/')}/m/{slug}"


def absolute_url(base_url: str, path: str) -> str:
    return f"{base_url.rstrip('/')}{path}"


def og_image_url(base_url: str) -> str:
    return absolute_url(base_url, OG_IMAGE_PATH)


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


def _place_card(item: dict[str, Any], index: int, include_notes: bool) -> str:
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
        note = f'<p class="card-note">📝 {html.escape(str(item["note"]))}</p>'
    rating = ""
    if include_notes and item.get("rating"):
        rating = f'<span class="card-rating">{"★" * int(item["rating"])}</span>'
    return f"""
      <li class="place">
        <span class="place-index" aria-hidden="true">{index}</span>
        <span class="place-emoji" aria-hidden="true">{emoji}</span>
        <div class="place-body">
          <p class="place-name">{html.escape(str(item.get("name") or ""))}{rating}</p>
          <p class="place-meta">{html.escape(meta)}</p>
          {f'<p class="place-menus">🍴 {html.escape(menus)}</p>' if menus else ''}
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
    icon_url = absolute_url(base_url, ICON_PATH)
    touch_icon_url = absolute_url(base_url, APPLE_TOUCH_ICON_PATH)
    subtitle = " · ".join(
        str(value)
        for value in (collection.get("region"), f"{len(items)}곳")
        if value
    )
    intro = html.escape(str(collection.get("description") or "")).strip()
    cards = "".join(_place_card(item, index + 1, include_notes) for index, item in enumerate(items))
    empty = '<p class="empty">공유된 장소가 아직 없어요.</p>'
    clone_count = int(collection.get("clone_count") or 0)
    proof = (
        f'<p class="proof">🔥 이미 <strong>{clone_count}명</strong>이 이 코스를 땅콩에 담았어요</p>'
        if clone_count > 0
        else '<p class="proof">🥜 마음에 드는 곳은 통째로 내 지도에 담아 두세요</p>'
    )

    return f"""<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <meta name="theme-color" content="{THEME_COLOR}" />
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
  <meta name="apple-mobile-web-app-title" content="{SITE_NAME}" />
  <meta name="apple-mobile-web-app-capable" content="yes" />
  <meta name="apple-mobile-web-app-status-bar-style" content="default" />
  <link rel="icon" href="{html.escape(icon_url)}" />
  <link rel="apple-touch-icon" href="{html.escape(touch_icon_url)}" />
  <style>
    :root {{
      --cream: #FFFDF8;
      --surface: #FFFFFF;
      --peanut: #C67D3B;
      --peanut-deep: #9E5E26;
      --peanut-soft: #F5E6D3;
      --coral: #FF7B6B;
      --coral-deep: #EF5F4B;
      --ink: #2E2117;
      --ink-2: #5B4A3C;
      --muted: #8B7A6B;
      --line: #F1E5D6;
      --line-strong: #E8D8C2;
      --shadow: 0 10px 26px rgba(198, 125, 59, 0.12);
    }}
    * {{ box-sizing: border-box; }}
    html {{ -webkit-text-size-adjust: 100%; }}
    body {{
      margin: 0;
      background:
        radial-gradient(120% 60% at 50% 0%, #FFF6E6 0%, rgba(255, 246, 230, 0) 60%),
        var(--cream);
      color: var(--ink);
      font-family: -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Pretendard",
        "Malgun Gothic", "Segoe UI", Roboto, sans-serif;
      -webkit-font-smoothing: antialiased;
      line-height: 1.5;
    }}
    .page {{ max-width: 620px; margin: 0 auto; padding: 14px 18px 208px; }}
    .topbar {{
      display: flex; align-items: center; justify-content: space-between; gap: 10px;
      padding: 6px 2px 14px;
    }}
    .brand {{ display: inline-flex; align-items: center; gap: 8px; font-weight: 800; letter-spacing: -0.02em; font-size: 17px; }}
    .brand img {{ width: 30px; height: 30px; border-radius: 9px; display: block; }}
    .top-chip {{
      font-size: 11.5px; font-weight: 700; color: var(--peanut-deep);
      background: var(--peanut-soft); border-radius: 999px; padding: 5px 10px;
    }}
    .hero {{
      background: linear-gradient(160deg, #FFF3DF 0%, #FFE9E4 100%);
      border-radius: 26px; padding: 22px 20px 20px; box-shadow: var(--shadow);
      border: 1px solid rgba(255, 255, 255, 0.7);
    }}
    .eyebrow {{ margin: 0 0 8px; font-size: 12px; font-weight: 800; color: var(--peanut-deep); letter-spacing: 0.01em; }}
    h1 {{ margin: 0; font-size: 25px; line-height: 1.3; letter-spacing: -0.03em; }}
    .sub {{ margin: 8px 0 0; font-size: 13px; color: var(--ink-2); font-weight: 600; }}
    .intro {{ margin: 10px 0 0; font-size: 14px; line-height: 1.6; color: var(--ink-2); }}
    .proof {{
      margin: 14px 0 0; font-size: 12.5px; color: var(--peanut-deep); font-weight: 600;
      background: rgba(255, 255, 255, 0.72); border-radius: 12px; padding: 9px 12px;
    }}
    .proof strong {{ font-weight: 800; }}
    .section-head {{ display: flex; align-items: baseline; justify-content: space-between; margin: 22px 4px 10px; }}
    .section-head h2 {{ margin: 0; font-size: 14.5px; font-weight: 800; letter-spacing: -0.01em; }}
    .section-head span {{ font-size: 11.5px; color: var(--muted); }}
    .places {{ list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 10px; }}
    .place {{
      display: grid; grid-template-columns: 26px 44px 1fr; gap: 10px; align-items: start;
      background: var(--surface); border: 1px solid var(--line); border-radius: 20px;
      padding: 14px 14px 15px; box-shadow: 0 6px 18px rgba(198, 125, 59, 0.07);
    }}
    .place-index {{
      width: 22px; height: 22px; border-radius: 8px; background: var(--peanut-soft); color: var(--peanut-deep);
      font-size: 11.5px; font-weight: 800; display: grid; place-items: center; margin-top: 2px;
    }}
    .place-emoji {{
      width: 44px; height: 44px; border-radius: 14px;
      background: linear-gradient(150deg, #FFF4E4, #FFE7D6);
      display: grid; place-items: center; font-size: 21px;
    }}
    .place-body {{ min-width: 0; }}
    .place-name {{ margin: 0; font-size: 15.5px; font-weight: 800; letter-spacing: -0.02em; display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }}
    .card-rating {{ color: #F2A33C; font-size: 11px; letter-spacing: 1px; }}
    .place-meta {{ margin: 3px 0 0; font-size: 12px; color: var(--muted); }}
    .place-menus {{ margin: 5px 0 0; font-size: 12.5px; color: var(--ink-2); }}
    .tags {{ display: flex; flex-wrap: wrap; gap: 5px; margin-top: 7px; }}
    .tag {{
      font-size: 11px; font-weight: 700; color: var(--peanut-deep); background: #FBF3E8;
      border-radius: 8px; padding: 3px 8px;
    }}
    .card-note {{ margin: 7px 0 0; font-size: 12px; color: var(--muted); }}
    .empty {{
      padding: 22px 16px; margin: 0; font-size: 13.5px; color: var(--muted); text-align: center;
      background: var(--surface); border: 1px dashed var(--line-strong); border-radius: 20px;
    }}
    .cta {{
      position: fixed; left: 0; right: 0; bottom: 0; padding: 12px 18px calc(14px + env(safe-area-inset-bottom));
      background: linear-gradient(180deg, rgba(255, 253, 248, 0) 0%, var(--cream) 34%);
    }}
    .cta-inner {{ max-width: 584px; margin: 0 auto; }}
    .btn {{
      width: 100%; border: 0; border-radius: 18px; padding: 16px 18px; font-size: 16px; font-weight: 800;
      color: #fff; background: linear-gradient(135deg, #FF8C74, var(--coral-deep));
      box-shadow: 0 12px 26px rgba(239, 95, 75, 0.30); font-family: inherit; cursor: pointer;
      letter-spacing: -0.01em;
    }}
    .btn:active {{ transform: scale(0.99); }}
    .btn:disabled {{ opacity: 0.72; box-shadow: none; }}
    .btn.is-done {{
      background: #F3E7D8; color: var(--peanut-deep); box-shadow: none; opacity: 1;
    }}
    .cta-row {{ display: flex; gap: 8px; margin-top: 8px; }}
    .btn-secondary {{
      flex: 1; margin: 0; background: var(--surface); color: var(--ink-2);
      border: 1px solid var(--line-strong); box-shadow: none; font-weight: 700; font-size: 13.5px; padding: 12px 10px;
      border-radius: 14px; font-family: inherit; cursor: pointer;
    }}
    .app-link {{
      flex: 1; display: inline-flex; align-items: center; justify-content: center;
      padding: 12px 10px; border-radius: 14px; border: 1px solid var(--line-strong);
      background: var(--surface); color: var(--ink-2); font-size: 13.5px; font-weight: 700; text-decoration: none;
    }}
    .status {{ min-height: 17px; margin: 8px 0 0; font-size: 12.5px; color: var(--muted); text-align: center; }}
    .status.is-done {{ color: #16794C; font-weight: 700; }}
    .hint {{ margin: 6px 0 0; font-size: 11.5px; color: var(--muted); text-align: center; }}
    a {{ color: inherit; }}
    @media (min-width: 640px) {{
      .page {{ padding-bottom: 224px; }}
    }}
  </style>
</head>
<body>
  <main class="page">
    <div class="topbar">
      <span class="brand"><img src="{html.escape(icon_url)}" alt="" />{SITE_NAME}</span>
      <span class="top-chip">친구가 보낸 지도 🥜</span>
    </div>

    <section class="hero">
      <p class="eyebrow">공유된 땅콩 지도</p>
      <h1>{html.escape(str(collection.get("title") or "공유된 지도"))}</h1>
      <p class="sub">{html.escape(subtitle)}</p>
      {f'<p class="intro">{intro}</p>' if intro else ''}
      {proof}
    </section>

    <div class="section-head">
      <h2>담긴 장소 {len(items)}곳</h2>
      <span>마음에 들면 통째로 담아요</span>
    </div>
    {f'<ul class="places">{cards}</ul>' if cards else empty}
  </main>

  <div class="cta">
    <div class="cta-inner">
      <button type="button" class="btn" id="btnClone">🥜 땅콩에 통째로 내 지도에 담기 ({len(items)}곳)</button>
      <div class="cta-row">
        <button type="button" class="btn-secondary" id="btnCopy">링크 복사</button>
        <a class="app-link" href="pinmap://m/{html.escape(slug)}">앱에서 열기</a>
      </div>
      <p class="status" id="cloneStatus" role="status" aria-live="polite"></p>
      <p class="hint">앱을 설치하지 않아도 웹에서 바로 담겨요 · 이미 있는 곳은 건너뛰어요</p>
    </div>
  </div>

  <script>
    (function () {{
      var slug = {_js_string(slug)};
      var pageUrl = {_js_string(page_url)};
      var defaultLabel = {_js_string(f"🥜 땅콩에 통째로 내 지도에 담기 ({len(items)}곳)")};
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
        button.textContent = '땅콩에 담는 중…';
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
            if (response.status === 401) {{
              message = '땅콩 앱에서 로그인하면 이 코스를 한 번에 담을 수 있어요.';
            }}
            setStatus(message, false);
            button.disabled = false;
            button.textContent = defaultLabel;
            return;
          }}
          var created = data.created_count || 0;
          var skipped = data.skipped_count || 0;
          if (created > 0) {{
            setStatus(created + '곳을 내 지도에 담았어요' + (skipped ? ' (' + skipped + '곳은 이미 있어요)' : ''), true);
            button.textContent = '담김 ✓';
            button.classList.add('is-done');
          }} else {{
            setStatus('이미 내 지도에 모두 있어요' + (skipped ? ' (' + skipped + '곳)' : ''), true);
            button.textContent = '이미 담김 ✓';
            button.classList.add('is-done');
          }}
        }} catch (error) {{
          setStatus('네트워크에 연결하지 못했어요. 잠시 뒤 다시 시도해 주세요.', false);
          button.disabled = false;
          button.textContent = defaultLabel;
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
    icon_url = absolute_url(base_url, ICON_PATH)
    return f"""<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="theme-color" content="{THEME_COLOR}" />
  <meta name="robots" content="noindex" />
  <title>공유 링크를 찾을 수 없어요 · {SITE_NAME}</title>
  <link rel="icon" href="{html.escape(icon_url)}" />
  <style>
    body {{
      margin: 0; min-height: 100vh; display: grid; place-items: center; background: #FFFDF8;
      color: #2E2117; font-family: -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo",
        "Pretendard", "Malgun Gothic", sans-serif; padding: 24px; text-align: center;
    }}
    img {{ width: 64px; height: 64px; border-radius: 18px; }}
    h1 {{ font-size: 20px; margin: 14px 0 8px; }}
    p {{ margin: 0; color: #8B7A6B; font-size: 13.5px; line-height: 1.6; }}
    a {{ display: inline-block; margin-top: 18px; color: #C67D3B; font-weight: 700; }}
  </style>
</head>
<body>
  <div>
    <img src="{html.escape(icon_url)}" alt="" />
    <h1>공유 링크를 찾을 수 없어요</h1>
    <p>주소가 잘못됐거나, 공유한 사람이 링크를 폐기했어요.<br />땅콩에서는 이런 링크를 확인할 수 없어요.</p>
    <a href="{html.escape(base_url.rstrip("/") + "/")}">땅콩 열기</a>
  </div>
</body>
</html>
"""
