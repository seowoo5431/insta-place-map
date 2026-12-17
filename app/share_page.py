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
from urllib.parse import quote

from .services import share_interest

SITE_NAME = "땅콩"
SITE_TAGLINE = "링크 한 번으로 통째로 내 지도에"
OG_IMAGE_PATH = "/static/og-share.png"
ICON_PATH = "/static/icon.png"
APPLE_TOUCH_ICON_PATH = "/static/apple-touch-icon.png"
THEME_COLOR = "#FFFFFF"

CATEGORY_EMOJI = {"맛집": "🍽️", "카페": "☕", "술집": "🍷", "쇼핑": "🛍️", "숙소": "🛏️", "기타": "📍"}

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


def place_url(base_url: str, slug: str) -> str:
    return f"{base_url.rstrip('/')}/p/{slug}"


def place_card_url(base_url: str, slug: str) -> str:
    """동적 OG 카드(1200×630). 서버가 그린다(#22)."""
    return absolute_url(base_url, f"/og/place/{slug}/card.png")


def place_story_url(base_url: str, slug: str) -> str:
    """인스타 스토리 카드(1080×1920, #21)."""
    return absolute_url(base_url, f"/og/place/{slug}/story.png")


def collection_card_url(base_url: str, slug: str) -> str:
    return absolute_url(base_url, f"/og/collection/{slug}/card.png")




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
    image_url: str | None = None,
    ref: str = "",
) -> str:
    slug = str(collection["slug"])
    target = share_interest.target_for("m", slug)
    ref = share_interest.normalize_ref(ref) or share_interest.ref_for(target)
    title = og_title(collection, len(items))
    description = og_description(collection, items)
    page_url = share_url(base_url, slug)
    image_url = image_url or og_image_url(base_url)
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
    place_ids = [str(item.get("id") or "") for item in items if item.get("id")]
    # `<script>` 안에 넣을 배열. `</script>` 로 빠져나가지 못하게 `<`를 escape 한다.
    place_ids_json = json.dumps(place_ids, ensure_ascii=False).replace("<", "\\u003c")
    clone_count = int(collection.get("clone_count") or 0)
    proof = (
        f'<p class="proof">🔥 이미 <strong>{clone_count}명</strong>이 이 코스를 땅콩에 담았어요</p>'
        if clone_count > 0
        else '<p class="proof">❤️ 마음에 드는 곳은 통째로 내 지도에 담아 두세요</p>'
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
      --cream: #FFFFFF;
      --surface: #FFFFFF;
      --peanut: #E08E45;
      --peanut-deep: #C4732C;
      --peanut-soft: #FFF4E8;
      --coral: #FF6B57;
      --coral-deep: #F0553F;
      --coral-soft: #FFEFEC;
      --surface-2: #F5F6F8;
      --ink: #17181C;
      --ink-2: #4B5058;
      --muted: #858B94;
      --line: #EAECEF;
      --line-strong: #DCE0E5;
      --shadow: 0 10px 26px rgba(17, 20, 24, 0.08);
    }}
    * {{ box-sizing: border-box; }}
    html {{ -webkit-text-size-adjust: 100%; }}
    body {{
      margin: 0;
      background: var(--cream);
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
      background: var(--surface);
      border-radius: 24px; padding: 22px 20px 20px; box-shadow: var(--shadow);
      border: 1px solid var(--line);
    }}
    .eyebrow {{ margin: 0 0 8px; font-size: 12px; font-weight: 800; color: var(--peanut-deep); letter-spacing: 0.01em; }}
    h1 {{ margin: 0; font-size: 25px; line-height: 1.3; letter-spacing: -0.03em; }}
    .sub {{ margin: 8px 0 0; font-size: 13px; color: var(--ink-2); font-weight: 600; }}
    .intro {{ margin: 10px 0 0; font-size: 14px; line-height: 1.6; color: var(--ink-2); }}
    .proof {{
      margin: 14px 0 0; font-size: 12.5px; color: var(--coral-deep); font-weight: 600;
      background: var(--peanut-soft); border-radius: 12px; padding: 9px 12px;
    }}
    .proof strong {{ font-weight: 800; }}
    .section-head {{ display: flex; align-items: baseline; justify-content: space-between; margin: 22px 4px 10px; }}
    .section-head h2 {{ margin: 0; font-size: 14.5px; font-weight: 800; letter-spacing: -0.01em; }}
    .section-head span {{ font-size: 11.5px; color: var(--muted); }}
    .places {{ list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 10px; }}
    .place {{
      display: grid; grid-template-columns: 26px 44px 1fr; gap: 10px; align-items: start;
      background: var(--surface); border: 1px solid var(--line); border-radius: 18px;
      padding: 14px 14px 15px; box-shadow: 0 4px 14px rgba(17, 20, 24, 0.04);
    }}
    .place-index {{
      width: 22px; height: 22px; border-radius: 8px; background: var(--coral); color: #fff;
      font-size: 11.5px; font-weight: 800; display: grid; place-items: center; margin-top: 2px;
    }}
    .place-emoji {{
      width: 44px; height: 44px; border-radius: 14px;
      background: var(--surface-2);
      display: grid; place-items: center; font-size: 21px;
    }}
    .place-body {{ min-width: 0; }}
    .place-name {{ margin: 0; font-size: 15.5px; font-weight: 800; letter-spacing: -0.02em; display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }}
    .card-rating {{ color: #F2A33C; font-size: 11px; letter-spacing: 1px; }}
    .place-meta {{ margin: 3px 0 0; font-size: 12px; color: var(--muted); }}
    .place-menus {{ margin: 5px 0 0; font-size: 12.5px; color: var(--ink-2); }}
    .tags {{ display: flex; flex-wrap: wrap; gap: 5px; margin-top: 7px; }}
    .tag {{
      font-size: 11px; font-weight: 700; color: var(--coral-deep); background: var(--coral-soft);
      border-radius: 8px; padding: 3px 8px;
    }}
    .card-note {{ margin: 7px 0 0; font-size: 12px; color: var(--muted); }}
    .empty {{
      padding: 22px 16px; margin: 0; font-size: 13.5px; color: var(--muted); text-align: center;
      background: var(--surface); border: 1px dashed var(--line-strong); border-radius: 20px;
    }}
    .cta {{
      position: fixed; left: 0; right: 0; bottom: 0; padding: 12px 18px calc(14px + env(safe-area-inset-bottom));
      background: linear-gradient(180deg, rgba(255, 255, 255, 0) 0%, var(--cream) 34%);
    }}
    .cta-inner {{ max-width: 584px; margin: 0 auto; }}
    .btn {{
      width: 100%; border: 0; border-radius: 16px; padding: 16px 18px; font-size: 16px; font-weight: 800;
      color: #fff; background: var(--coral);
      box-shadow: 0 10px 24px rgba(255, 107, 87, 0.26); font-family: inherit; cursor: pointer;
      letter-spacing: -0.01em;
    }}
    .btn:active {{ transform: scale(0.99); }}
    .btn:disabled {{ opacity: 0.72; box-shadow: none; }}
    .btn.is-done {{
      background: var(--coral-soft); color: var(--coral-deep); box-shadow: none; opacity: 1;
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
    .status.freshness {{ color: var(--peanut-deep); font-weight: 700; }}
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
      {share_interest.render_brand_header(icon_url, chip="친구가 보낸 지도 ❤️")}
    </div>

    <section class="hero">
      <p class="eyebrow">공유된 땅콩 지도</p>
      <h1>{html.escape(str(collection.get("title") or "공유된 지도"))}</h1>
      <p class="sub">{html.escape(subtitle)}</p>
      {f'<p class="intro">{intro}</p>' if intro else ''}
      {proof}
    </section>

    <div class="interest-wrap" style="margin:14px 0 0;">
      {share_interest.render_interest_cta(target, ref)}
    </div>

    <div class="section-head">
      <h2>담긴 장소 {len(items)}곳</h2>
    </div>
    {f'<ul class="places">{cards}</ul>' if cards else empty}
  </main>

  <div class="cta">
    <div class="cta-inner">
      <button type="button" class="btn" id="btnClone">🥜 땅콩에 통째로 내 지도에 담기 ({len(items)}곳)</button>
      <div class="cta-row">
        <button type="button" class="btn-secondary" id="btnCopy">링크 복사</button>
        <a class="app-link" href="pinmap://m/{html.escape(slug)}{html.escape(share_interest.query_ref(ref))}">앱에서 열기</a>
      </div>
      <p class="status" id="cloneStatus" role="status" aria-live="polite"></p>
      <p class="status freshness" id="freshNote" role="status" aria-live="polite" hidden></p>
      <p class="hint">앱을 설치하지 않아도 웹에서 바로 담겨요 · 이미 있는 곳은 건너뛰어요</p>
    </div>
  </div>

  <script>
    (function () {{
      var slug = {_js_string(slug)};
      var pageUrl = {_js_string(share_interest.with_ref(page_url, ref))};
      var defaultLabel = {_js_string(f"🥜 땅콩에 통째로 내 지도에 담기 ({len(items)}곳)")};
      var button = document.getElementById('btnClone');
      var status = document.getElementById('cloneStatus');
      var copy = document.getElementById('btnCopy');
      var freshNote = document.getElementById('freshNote');
      var placeIds = {place_ids_json};
      var tokenKey = 'ttangkong.webToken.' + slug;

      function readToken() {{
        try {{ return window.localStorage.getItem(tokenKey); }} catch (error) {{ return null; }}
      }}

      function saveToken(token) {{
        try {{ if (token) window.localStorage.setItem(tokenKey, token); }} catch (error) {{ /* 저장소를 못 쓰면 다음 클릭에 새로 담는다 */ }}
      }}

      async function cloneRequest() {{
        var token = readToken();
        if (token) {{
          var withToken = await fetch('/api/collections/' + encodeURIComponent(slug) + '/clone', {{
            method: 'POST', headers: {{ Accept: 'application/json', Authorization: 'Bearer ' + token }}
          }});
          if (withToken.status !== 401) return withToken;
          saveToken(null);
        }}
        // 앱을 설치하지 않은 방문자: 서버가 이 브라우저만의 게스트 계정을 만들어 담는다.
        return fetch('/api/collections/' + encodeURIComponent(slug) + '/web-clone', {{
          method: 'POST', headers: {{ Accept: 'application/json' }}
        }});
      }}
      var seenKey = 'ttangkong.share.' + slug;

      function knownIds() {{
        try {{
          var raw = window.localStorage.getItem(seenKey);
          if (!raw) return null;
          var parsed = JSON.parse(raw);
          return Array.isArray(parsed && parsed.ids) ? parsed.ids : null;
        }} catch (error) {{ return null; }}
      }}

      function rememberIds() {{
        try {{
          window.localStorage.setItem(seenKey, JSON.stringify({{ ids: placeIds, at: Date.now() }}));
        }} catch (error) {{ /* 저장소를 못 쓰면 알림만 생략한다 */ }}
      }}

      function showFresh(count, isNew) {{
        if (!freshNote || !count) return;
        freshNote.hidden = false;
        freshNote.textContent = isNew
          ? '호스트가 ' + count + '곳을 더 담았어요'
          : '지난번에 본 뒤로 ' + count + '곳이 더 담겼어요 · 새로고침하면 보여요';
      }}

      // 지난 방문과 비교해 새로 담긴 곳을 알려 준다(앱 없이 링크만 받은 사람도 갱신을 안다).
      var seen = knownIds();
      if (seen) {{
        var fresh = placeIds.filter(function (id) {{ return seen.indexOf(id) === -1; }});
        showFresh(fresh.length, true);
      }}
      rememberIds();

      // 열어 둔 동안에도 호스트가 장소를 더 담으면 알려 준다(30초마다, 화면이 보일 때만).
      setInterval(async function () {{
        if (document.hidden) return;
        try {{
          var response = await fetch('/api/collections/' + encodeURIComponent(slug), {{
            headers: {{ Accept: 'application/json' }}
          }});
          if (!response.ok) return;
          var data = await response.json();
          var ids = (data.items || []).map(function (item) {{ return item.id; }});
          var extra = ids.filter(function (id) {{ return placeIds.indexOf(id) === -1; }});
          if (extra.length) showFresh(extra.length, false);
        }} catch (error) {{ /* 오프라인이어도 페이지는 그대로 쓴다 */ }}
      }}, 30000);

      function setStatus(text, done) {{
        status.textContent = text;
        status.className = done ? 'status is-done' : 'status';
      }}

      button.addEventListener('click', async function () {{
        if (button.disabled) return;
        button.disabled = true;
        button.textContent = '땅콩에 담는 중…';
        try {{
          var response = await cloneRequest();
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
          saveToken(data && data.access_token ? data.access_token : null);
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
  {share_interest.interest_script()}
</body>
</html>
"""


def _place_meta(share: dict[str, Any]) -> str:
    return " · ".join(
        str(value)
        for value in (
            share.get("region"),
            share.get("category"),
            "다녀옴" if share.get("visited") else None,
        )
        if value
    )


def naver_map_url(name: str, lat: Any = None, lng: Any = None) -> str:
    """네이버 지도에서 이 가게를 연다(앱이 있으면 앱으로 넘어간다).

    이름으로 찾는 주소를 쓴다. 좌표만으로 여는 `/p?c=경도,위도` 주소는 가게 이름·핀이 없어
    받은 사람이 어느 집인지 다시 찾아야 했다. 검색 결과 첫 줄이 곧 그 가게다.
    """
    label = quote((name or "").strip() or "땅콩", safe="")
    return f"https://map.naver.com/p/search/{label}"


def kakao_map_url(name: str, lat: Any = None, lng: Any = None) -> str:
    """카카오 지도에서 이 가게를 연다. 좌표가 있으면 그 자리에 이름 핀을 찍는다."""
    label = quote((name or "").strip(), safe="")
    try:
        lat_f, lng_f = float(lat), float(lng)
    except (TypeError, ValueError):
        lat_f = lng_f = None
    if lat_f is not None and lng_f is not None and label:
        return f"https://map.kakao.com/link/map/{label},{lat_f:.7f},{lng_f:.7f}"
    return f"https://map.kakao.com/link/search/{label or quote('땅콩', safe='')}"


def render_place_page(
    share: dict[str, Any],
    *,
    base_url: str,
    photo_url: str | None = None,
    ref: str = "",
) -> str:
    """장소 1곳 공유 페이지(#20·2026-12-17 개편).

    카톡으로 받은 링크를 **앱이 없는 친구**가 열어도 한 화면에서 판단할 수 있게 한다:
    가게 사진 → 이름·카테고리·주소 → 메뉴·메모 → '땅콩 앱으로 보기' → 네이버/카카오 지도.

    디자인은 앱과 같은 흰 바탕 + 얇은 테두리 카드다(그림자·색은 최소로).
    계정 정보(누가 공유했는지)는 넣지 않는다 — 링크를 아는 사람만 보는 공개 정보뿐이다.
    """
    slug = str(share["slug"])
    target = share_interest.target_for("p", slug)
    ref = share_interest.normalize_ref(ref) or share_interest.ref_for(target)
    name = str(share.get("name") or "공유된 장소")
    page_url = place_url(base_url, slug)
    image_url = place_card_url(base_url, slug)
    icon_url = absolute_url(base_url, ICON_PATH)
    meta = _place_meta(share)
    category = str(share.get("category") or "").strip()
    address = str(share.get("address") or "").strip()
    category_chip = (
        f'<span class="chip">{CATEGORY_EMOJI.get(category, "📍")} {html.escape(category)}</span>'
        if category
        else ""
    )
    menus = "".join(
        f'<li><span>{html.escape(str(menu.get("name") or ""))}</span>'
        + (f'<b>{int(menu["price"]):,}원</b>' if isinstance(menu.get("price"), int) else "")
        + "</li>"
        for menu in (share.get("menus") or [])[:5]
        if isinstance(menu, dict) and menu.get("name")
    )
    tags = "".join(
        f'<span class="tag">{html.escape(str(tag))}</span>'
        for tag in ((share.get("tags") or []) if share.get("include_notes") else [])[:5]
    )
    # 캡션에서 뽑은 요약은 공유자가 '메모 포함'을 켰을 때만 보여 준다(2차 점검 C4).
    summary = html.escape(str(share.get("summary") or "")).strip() if share.get("include_notes") else ""
    note = html.escape(str(share.get("note") or "")).strip() if share.get("include_notes") else ""
    photo = (
        f'<img class="hero" src="{html.escape(photo_url)}" alt="{html.escape(name)}" loading="lazy" />'
        if photo_url
        else '<div class="hero hero-empty" aria-hidden="true"><span>🥜</span></div>'
    )
    naver_url = naver_map_url(name, share.get("lat"), share.get("lng"))
    kakao_url = kakao_map_url(name, share.get("lat"), share.get("lng"))
    address_row = (
        f'<a class="addr" href="{html.escape(naver_url)}" rel="noopener">'
        f'<span class="addr-icon" aria-hidden="true">📍</span>'
        f'<span class="addr-text">{html.escape(address)}</span>'
        f'<span class="addr-go" aria-hidden="true">›</span></a>'
        if address
        else ""
    )
    return f"""<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <meta name="theme-color" content="{THEME_COLOR}" />
  <meta name="robots" content="noindex, follow" />
  <title>{html.escape(name)} · {SITE_NAME}</title>
  <meta name="description" content="{html.escape((summary or meta or name) + ' | ' + SITE_TAGLINE)}" />
  <meta property="og:type" content="place" />
  <meta property="og:site_name" content="{SITE_NAME}" />
  <meta property="og:title" content="{html.escape(name)}" />
  <meta property="og:description" content="{html.escape(meta + (' | ' + summary if summary else ''))}" />
  <meta property="og:image" content="{html.escape(image_url)}" />
  <meta property="og:image:width" content="1200" />
  <meta property="og:image:height" content="630" />
  <meta property="og:url" content="{html.escape(page_url)}" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="{html.escape(name)}" />
  <meta name="twitter:image" content="{html.escape(image_url)}" />
  <link rel="icon" href="{html.escape(icon_url)}" />
  <link rel="apple-touch-icon" href="{html.escape(absolute_url(base_url, APPLE_TOUCH_ICON_PATH))}" />
  <style>
    :root {{ --ink: #17181C; --ink-2: #4B5058; --muted: #858B94; --line: #EDEFF2; --paper: #FFFFFF;
      --peanut: #E08E45; --peanut-soft: #FFF4E8; --peanut-ink: #B4692A; --coral: #FF6B57; --coral-soft: #FFEFEC; }}
    * {{ box-sizing: border-box; -webkit-tap-highlight-color: transparent; }}
    body {{ margin: 0; background: #F7F8FA; color: var(--ink); line-height: 1.55;
      font-family: -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Pretendard", "Malgun Gothic", sans-serif;
      -webkit-font-smoothing: antialiased; }}
    .page {{ max-width: 520px; margin: 0 auto; padding: 18px 16px 28px; }}
    .brand {{ display: inline-flex; align-items: center; gap: 8px; font-weight: 800; font-size: 17px;
      letter-spacing: -0.01em; padding: 2px 2px 12px; }}
    .brand img {{ width: 26px; height: 26px; border-radius: 8px; }}
    .card {{ background: var(--paper); border: 1px solid var(--line); border-radius: 22px; overflow: hidden;
      box-shadow: 0 1px 2px rgba(23, 24, 28, 0.04), 0 10px 24px rgba(23, 24, 28, 0.05); }}
    .hero {{ display: block; width: 100%; height: 216px; object-fit: cover; background: #F1F2F4; }}
    .hero-empty {{ display: grid; place-items: center; font-size: 44px;
      background: linear-gradient(135deg, #FFF7EF, #FFF0EC); }}
    .body {{ padding: 18px 18px 20px; }}
    .chips {{ display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 10px; }}
    .chip {{ background: var(--peanut-soft); color: var(--peanut-ink); font-size: 12px; font-weight: 800;
      padding: 5px 10px; border-radius: 999px; }}
    h1 {{ font-size: 23px; line-height: 1.3; margin: 0 0 6px; letter-spacing: -0.02em; }}
    .meta {{ color: var(--muted); font-size: 13.5px; margin: 0; }}
    .summary {{ font-size: 14.5px; color: var(--ink-2); margin: 14px 0 0; }}
    .addr {{ display: flex; align-items: center; gap: 9px; margin-top: 14px; padding: 12px 13px;
      background: #FAFBFC; border: 1px solid var(--line); border-radius: 14px;
      text-decoration: none; color: var(--ink-2); font-size: 14px; }}
    .addr-icon {{ font-size: 15px; }}
    .addr-text {{ flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }}
    .addr-go {{ color: var(--muted); font-size: 18px; line-height: 1; }}
    .section {{ background: var(--paper); border: 1px solid var(--line); border-radius: 20px;
      padding: 16px 18px; margin-top: 12px; }}
    .section h2 {{ font-size: 12.5px; letter-spacing: 0.02em; color: var(--muted); margin: 0 0 10px; font-weight: 800; }}
    ul {{ list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }}
    li {{ display: flex; justify-content: space-between; gap: 12px; font-size: 14.5px; }}
    li b {{ font-weight: 700; white-space: nowrap; }}
    .tags {{ display: flex; flex-wrap: wrap; gap: 6px; margin-top: 12px; }}
    .tag {{ background: var(--paper); border: 1px solid var(--line); color: var(--ink-2);
      font-size: 12.5px; font-weight: 700; padding: 6px 11px; border-radius: 999px; }}
    .note {{ background: var(--coral-soft); border-color: #FFE1DB; color: #6B2F26; font-size: 14px; }}
    .cta {{ margin-top: 16px; }}
    .primary {{ display: flex; align-items: center; justify-content: center; gap: 8px;
      text-decoration: none; padding: 16px; border-radius: 16px; font-weight: 800; font-size: 16px;
      background: var(--coral); color: #fff; box-shadow: 0 8px 18px rgba(255, 107, 87, 0.25); }}
    .primary:active {{ transform: translateY(1px); }}
    .cta-hint {{ text-align: center; color: var(--muted); font-size: 12px; margin: 10px 0 0; }}
    .maps {{ display: flex; gap: 10px; margin-top: 12px; }}
    .map {{ flex: 1; display: flex; align-items: center; justify-content: center; gap: 6px;
      text-decoration: none; padding: 14px; border-radius: 16px; font-weight: 800; font-size: 14.5px;
      background: var(--paper); color: var(--ink); border: 1px solid var(--line); }}
    .map:active {{ background: #FAFBFC; }}
  </style>
</head>
<body>
  <div class="page">
    {share_interest.render_brand_header(icon_url, chip="공유된 장소")}

    <article class="card">
      {photo}
      <div class="body">
        {f'<div class="chips">{category_chip}</div>' if category_chip else ''}
        <h1>{html.escape(name)}</h1>
        <p class="meta">{html.escape(meta)}</p>
        {f'<p class="summary">{summary}</p>' if summary else ''}
        {address_row}
      </div>
    </article>

    {f'<div class="tags">{tags}</div>' if tags else ''}
    {f'<section class="section"><h2>메뉴</h2><ul>{menus}</ul></section>' if menus else ''}
    {f'<section class="section note">📝 {note}</section>' if note else ''}

    <div class="cta">
      <a class="primary" href="pinmap://p/{html.escape(slug)}{html.escape(share_interest.query_ref(ref))}">🥜 땅콩 앱으로 보기</a>
      <p class="cta-hint">마음에 드는 곳은 내 땅콩 지도에 담아 두세요</p>
      <div style="margin-top:10px;">{share_interest.render_interest_cta(target, ref)}</div>
    </div>

    <div class="maps">
      <a class="map" href="{html.escape(naver_url)}" rel="noopener">🗺️ 네이버 지도</a>
      <a class="map" href="{html.escape(kakao_url)}" rel="noopener">💬 카카오 지도</a>
    </div>
  </div>
  {share_interest.interest_script()}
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
      margin: 0; min-height: 100vh; display: grid; place-items: center; background: #FFFFFF;
      color: #17181C; font-family: -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo",
        "Pretendard", "Malgun Gothic", sans-serif; padding: 24px; text-align: center;
    }}
    img {{ width: 64px; height: 64px; border-radius: 18px; }}
    h1 {{ font-size: 20px; margin: 14px 0 8px; }}
    p {{ margin: 0; color: #858B94; font-size: 13.5px; line-height: 1.6; }}
    a {{ display: inline-block; margin-top: 18px; color: #F0553F; font-weight: 700; }}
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
