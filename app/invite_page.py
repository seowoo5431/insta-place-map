"""초대 링크 웹 페이지(`/party/{code}`, `/join?ref=…`) 렌더링.

카카오톡·문자로 초대 링크를 보냈을 때, 앱이 없어도 **무엇을 초대받았는지** 바로 보이게 한다.

- `og:*` 메타 태그를 서버에서 채워 카톡 미리보기에 파티 이름·초대 코드가 뜬다.
- 페이지에는 파티 제목·초대 코드·후보 이름(공개 정보)만 담는다. 멤버 계정·메모·투표자는 넣지 않는다.
- 버튼은 앱 딥링크(`pinmap://party/{code}`, `pinmap://join?ref=…`)를 연다. 앱이 없으면 코드를
  직접 입력하도록 안내한다(스토어 링크는 출시 뒤 붙인다).
"""

from __future__ import annotations

import html
from typing import Any

from .services import share_interest

SITE_NAME = "땅콩"
SITE_TAGLINE = "내가 원하는 땅에 콩! 땅콩으로 나의 지도를 완성해 봐요"
ICON_PATH = "/static/icon.png"
OG_IMAGE_PATH = "/static/og-share.png"


def _page(
    title: str,
    description: str,
    body: str,
    *,
    base_url: str,
    deep_link: str,
    header: str = "",
    script: str = "",
) -> str:
    safe_title = html.escape(title)
    safe_description = html.escape(description)
    base = base_url.rstrip("/")
    header = header or share_interest.render_brand_header(f"{base}{ICON_PATH}")
    return f"""<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{safe_title}</title>
<meta name="description" content="{safe_description}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="{SITE_NAME}">
<meta property="og:title" content="{safe_title}">
<meta property="og:description" content="{safe_description}">
<meta property="og:image" content="{base}{OG_IMAGE_PATH}">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#FFFFFF">
<link rel="icon" href="{base}{ICON_PATH}">
<style>
  * {{ box-sizing: border-box; }}
  body {{ margin: 0; background: #FFFFFF; color: #191F28;
         font-family: -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Noto Sans KR", sans-serif; }}
  main {{ max-width: 520px; margin: 0 auto; padding: 56px 24px 40px; text-align: center; }}
  .peanut {{ font-size: 48px; line-height: 1; }}
  h1 {{ font-size: 26px; line-height: 1.3; letter-spacing: -0.5px; margin: 18px 0 8px; }}
  p {{ font-size: 15px; line-height: 1.6; color: #4E5968; margin: 0 0 10px; }}
  .code {{ display: inline-block; margin: 18px 0 6px; padding: 12px 20px; border-radius: 16px;
           background: #FFF7E6; color: #9E5F00; font-size: 26px; font-weight: 800; letter-spacing: 3px; }}
  .hint {{ font-size: 13px; color: #626C7A; }}
  .cta {{ display: block; margin: 24px 0 8px; padding: 15px 20px; border-radius: 999px;
          background: #191F28; color: #FFFFFF; font-size: 16px; font-weight: 700; text-decoration: none; }}
  .list {{ margin: 20px 0 0; padding: 0; list-style: none; text-align: left; }}
  .list li {{ padding: 12px 14px; margin-bottom: 8px; border-radius: 14px; background: #F6F7F9;
              font-size: 15px; }}
  .list .rank {{ color: #9E5F00; font-weight: 700; margin-right: 6px; }}
  footer {{ margin-top: 28px; font-size: 12px; color: #626C7A; }}
</style>
</head>
<body>
<main>
{header}
  <div class="peanut">🥜</div>
{body}
  <footer>{SITE_TAGLINE}</footer>
</main>
<script>
  // 앱이 깔려 있으면 바로 연다(브라우저가 스킴을 지원하지 않으면 조용히 무시).
  window.addEventListener('load', function () {{
    setTimeout(function () {{ window.location.href = {_js(deep_link)}; }}, 300);
  }});
</script>
{script}
</body>
</html>"""


def _js(value: str) -> str:
    import json

    return json.dumps(value, ensure_ascii=False).replace("<", "\\u003c")


def party_url(base_url: str, code: str) -> str:
    return f"{base_url.rstrip('/')}/party/{code}"


def referral_url(base_url: str, code: str) -> str:
    return f"{base_url.rstrip('/')}/join?ref={code}"


def render_party_page(
    party: dict[str, Any], items: list[dict[str, Any]], base_url: str, *, ref: str = ""
) -> str:
    code = str(party["invite_code"])
    target = share_interest.target_for("party", code)
    ref = share_interest.normalize_ref(ref) or share_interest.ref_for(target)
    title = str(party.get("title") or "파티 초대")
    member_count = int(party.get("member_count") or 0)
    description = f"초대 코드 {code} · {member_count}명이 함께 고르는 중"
    rows = "".join(
        f'<li><span class="rank">{index + 1}</span>{html.escape(str(item["name"]))}'
        f'{" · " + str(int(item["vote_count"])) + "표" if int(item["vote_count"]) else ""}</li>'
        for index, item in enumerate(items[:5])
    )
    body = f"""  <h1>{html.escape(title)}</h1>
  <p>같이 갈 땅에 콩 찍자! 🥜<br>초대 코드를 넣으면 함께 핀 올리고 투표할 수 있어요.</p>
  <div class="code">{html.escape(code)}</div>
  <p class="hint">{member_count}명 참여 · 후보 {len(items)}곳</p>
  {f'<ul class="list">{rows}</ul>' if rows else ''}
  <a class="cta" href="pinmap://party/{html.escape(code)}{html.escape(share_interest.query_ref(ref))}">땅콩 앱으로 열기</a>
  <p class="hint">앱이 없다면 땅콩을 설치한 뒤 초대 코드 <b>{html.escape(code)}</b>를 넣어 주세요.</p>
  <div style="margin-top:14px;text-align:left;">{share_interest.render_interest_cta(target, ref)}</div>"""
    return _page(
        f"{title} · 땅콩 파티 초대",
        description,
        body,
        base_url=base_url,
        deep_link=f"pinmap://party/{code}{share_interest.query_ref(ref)}",
        script=share_interest.interest_script(),
    )


def render_referral_page(code: str, base_url: str) -> str:
    body = f"""  <h1>친구가 땅콩 추천코드를 보냈어요</h1>
  <p>내 코드 넣고 땅콩 시작하면 둘 다 혜택!<br>가입하면 둘 다 7일 땅콩 패스를 받아요.</p>
  <div class="code">{html.escape(code)}</div>
  <p class="hint">원하는 땅에 콩 찍고 나만의 지도를 완성해 봐요</p>
  <a class="cta" href="pinmap://join?ref={html.escape(code)}">땅콩 앱으로 열기</a>
  <p class="hint">앱이 없다면 땅콩을 설치한 뒤 추천코드 <b>{html.escape(code)}</b>를 넣어 주세요.</p>"""
    return _page(
        "땅콩 추천코드 초대",
        f"추천코드 {code} · 둘 다 7일 땅콩 패스",
        body,
        base_url=base_url,
        deep_link=f"pinmap://join?ref={code}",
    )


def render_invite_missing_page(base_url: str, message: str) -> str:
    body = f"""  <h1>초대를 찾을 수 없어요</h1>
  <p>{html.escape(message)}</p>
  <a class="cta" href="pinmap://">땅콩 앱으로 열기</a>"""
    return _page("초대를 찾을 수 없어요 · 땅콩", message, body, base_url=base_url, deep_link="pinmap://")
