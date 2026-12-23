"""App Store · Google Play 심사 필수 공개 웹페이지 (issue #4).

스토어 심사에서 요구하는 세 개의 **공개 HTTPS URL** 을 서버가 직접 그려 준다(별도 정적 호스팅 없이
배포 도메인만 있으면 된다).

- `GET /privacy` : 개인정보 처리방침 — 수집 항목·목적·보관·삭제 방법·외부 전송·문의처.
- `GET /terms`   : 서비스 이용약관 — 무료 기본 제공, 광고 제거 1회 결제, 제휴 링크 고지.
- `GET /support` : App Store 필수 Support URL — 이용 방법, 자주 묻는 질문, 계정 삭제, 문의처.

원칙(코드와 어긋나지 않게 유지한다):
- 위치는 **서버에 저장하지 않는다**(`GET /api/places/nearby` 는 계산에만 쓰고 좌표를 되돌려주지 않는다,
  `app/privacy.py` 가 액세스 로그의 좌표도 지운다).
- 계정 삭제는 `DELETE /api/auth/me` 하나로 계정·장소·공유 링크·클릭 카운터를 함께 지운다(`app/db.py`).
- 광고 제거 가격·상품 ID 는 `app/services/billing.py` 의 값을 그대로 인용한다(문구가 코드와 갈라지지 않게).
"""

from __future__ import annotations

import html

from .services import billing

SITE_NAME = "땅콩"
SITE_TAGLINE = "링크로 찾은 곳을 내 지도에"
CONTACT_EMAIL = "seowoo5431@gmail.com"
LAST_UPDATED = "2026-12-23"
EFFECTIVE_DATE = "2026-12-23"
ACCOUNT_DELETE_ENDPOINT = "DELETE /api/auth/me"

#: 페이지 키 → 경로(테스트·내비게이션에서 함께 쓴다).
PAGE_PATHS: dict[str, str] = {
    "home": "/",
    "privacy": "/privacy",
    "terms": "/terms",
    "support": "/support",
}

PAGE_TITLES: dict[str, str] = {
    "privacy": "개인정보 처리방침",
    "terms": "서비스 이용약관",
    "support": "고객 지원",
}

_STYLE = """
*, *::before, *::after { box-sizing: border-box; }
:root {
  --accent: #c67d3b;
  --accent-strong: #a9631f;
  --accent-soft: #f5e6d3;
  --coral: #ff7b6b;
  --ink: #2e2117;
  --ink-2: #5b4a3c;
  --muted: #8b7a6b;
  --line: #f1e5d6;
  --surface: #ffffff;
  --surface-2: #fbf5ec;
  --bg: #fffdf8;
}
html { -webkit-text-size-adjust: 100%; }
body {
  margin: 0;
  background: var(--bg);
  color: var(--ink);
  font-family: -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Pretendard",
    "Malgun Gothic", "Segoe UI", Roboto, sans-serif;
  line-height: 1.68;
  font-size: 16px;
}
a { color: var(--accent); text-decoration: none; }
a:hover { text-decoration: underline; }
.wrap { max-width: 760px; margin: 0 auto; padding: 20px 18px 56px; }
.top {
  display: flex; flex-wrap: wrap; align-items: center; gap: 10px 16px;
  padding: 14px 0 18px; border-bottom: 1px solid var(--line); margin-bottom: 22px;
}
.brand { display: inline-flex; align-items: center; gap: 9px; color: var(--ink); font-weight: 700; font-size: 18px; }
.brand-mark {
  width: 30px; height: 30px; border-radius: 10px; background: var(--accent-soft); color: var(--accent-strong);
  display: inline-flex; align-items: center; justify-content: center; font-size: 14px; font-weight: 700;
}
.brand small { display: block; font-size: 11px; font-weight: 500; color: var(--muted); letter-spacing: -0.1px; }
nav.pages { display: flex; flex-wrap: wrap; gap: 6px; margin-left: auto; }
nav.pages a {
  padding: 6px 11px; border-radius: 999px; font-size: 13px; color: var(--ink-2);
  background: var(--surface); border: 1px solid var(--line);
}
nav.pages a[aria-current="page"] { color: #fff; background: var(--accent); border-color: var(--accent); }.card { background: var(--surface); border: 1px solid var(--line); border-radius: 24px; padding: 26px 24px 30px; box-shadow: 0 8px 22px rgba(198, 125, 59, 0.07); }
h1 { font-size: 25px; line-height: 1.32; margin: 0 0 6px; letter-spacing: -0.4px; }
.meta { color: var(--muted); font-size: 13px; margin: 0 0 22px; }
h2 { font-size: 18px; margin: 34px 0 10px; letter-spacing: -0.3px; }
h2:first-of-type { margin-top: 26px; }
h3 { font-size: 15px; margin: 20px 0 6px; color: var(--ink-2); }
p { margin: 0 0 10px; }
ul, ol { margin: 0 0 12px; padding-left: 20px; }
li { margin: 4px 0; }
li > strong { color: var(--ink); }
.lead { color: var(--ink-2); }
.note {
  background: var(--surface-2); border: 1px solid var(--line); border-left: 3px solid var(--accent);
  border-radius: 12px; padding: 12px 14px; margin: 14px 0; font-size: 14.5px; color: var(--ink-2);
}
table { width: 100%; border-collapse: collapse; margin: 8px 0 14px; font-size: 14.5px; }
th, td { text-align: left; vertical-align: top; padding: 9px 10px; border-bottom: 1px solid var(--line); }
th { background: var(--surface-2); font-weight: 600; color: var(--ink-2); }
code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 13.5px;
  background: var(--surface-2); border: 1px solid var(--line); border-radius: 6px; padding: 1px 5px;
}
.faq { border-top: 1px solid var(--line); padding-top: 14px; margin-top: 14px; }
.faq:first-of-type { border-top: 0; padding-top: 0; margin-top: 6px; }
.faq h3 { margin-top: 0; color: var(--ink); font-size: 15.5px; }
footer.foot {
  margin-top: 26px; color: var(--muted); font-size: 12.5px; text-align: center; line-height: 1.9;
}
footer.foot a { color: var(--muted); text-decoration: underline; }
@media (max-width: 480px) {
  .wrap { padding: 14px 12px 44px; }
  .card { padding: 20px 16px 24px; border-radius: 14px; }
  h1 { font-size: 22px; }
  nav.pages { margin-left: 0; }
  th, td { padding: 8px 7px; }
}
"""


def page_urls(base_url: str) -> dict[str, str]:
    """배포 도메인 기준 페이지 주소(예: `https://pinmap.onrender.com/privacy`)."""
    base = base_url.rstrip("/")
    return {key: f"{base}{path}" for key, path in PAGE_PATHS.items()}


def _nav(base_url: str, active: str) -> str:
    urls = page_urls(base_url)
    links = [
        ("privacy", PAGE_TITLES["privacy"]),
        ("terms", PAGE_TITLES["terms"]),
        ("support", PAGE_TITLES["support"]),
    ]
    parts: list[str] = []
    for key, label in links:
        current = ' aria-current="page"' if key == active else ""
        parts.append(f'<a href="{html.escape(urls[key])}"{current}>{label}</a>')
    return '<nav class="pages" aria-label="정책 문서">' + "".join(parts) + "</nav>"


def _layout(base_url: str, *, title: str, description: str, active: str, body: str) -> str:
    """모든 정책 페이지가 공유하는 머리말·꼬리말. `title`은 `<title>` 뒤에 붙는 문서 이름."""
    urls = page_urls(base_url)
    full_title = f"{title} · {SITE_NAME}"
    canonical = urls[active]
    og_image = f"{urls['home']}static/og-share.png"
    return (
        "<!doctype html>\n"
        '<html lang="ko">\n<head>\n'
        '  <meta charset="utf-8" />\n'
        '  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />\n'
        '  <meta name="theme-color" content="#FFFFFF" />\n'
        f'  <meta name="description" content="{html.escape(description)}" />\n'
        '  <meta name="robots" content="index, follow" />\n'
        f'  <link rel="canonical" href="{html.escape(canonical)}" />\n'
        f"  <title>{html.escape(full_title)}</title>\n"
        '  <meta property="og:type" content="website" />\n'
        f'  <meta property="og:site_name" content="{SITE_NAME}" />\n'
        f'  <meta property="og:title" content="{html.escape(full_title)}" />\n'
        f'  <meta property="og:description" content="{html.escape(description)}" />\n'
        f'  <meta property="og:image" content="{html.escape(og_image)}" />\n'
        f'  <meta property="og:url" content="{html.escape(canonical)}" />\n'
        '  <meta property="og:locale" content="ko_KR" />\n'
        '  <meta name="twitter:card" content="summary_large_image" />\n'
        f'  <meta name="twitter:title" content="{html.escape(full_title)}" />\n'
        f'  <meta name="twitter:description" content="{html.escape(description)}" />\n'
        f'  <meta name="twitter:image" content="{html.escape(og_image)}" />\n'
        '  <link rel="icon" href="/static/icon.png" />\n'
        '  <link rel="apple-touch-icon" href="/static/apple-touch-icon.png" />\n'
        '  <meta name="apple-mobile-web-app-title" content="땅콩" />\n'
        f"  <style>{_STYLE}</style>\n"
        "</head>\n<body>\n"
        '<div class="wrap">\n'
        '  <div class="top">\n'
        f'    <a class="brand" href="{html.escape(urls["home"])}">'
        '<span class="brand-mark" aria-hidden="true">❤️</span>'
        f"<span>{SITE_NAME}<small>{SITE_TAGLINE}</small></span></a>\n"
        f"    {_nav(base_url, active)}\n"
        "  </div>\n"
        f'  <main class="card">\n{body}\n  </main>\n'
        '  <footer class="foot">\n'
        f"    {SITE_NAME} · 문의 <a href=\"mailto:{CONTACT_EMAIL}\">{CONTACT_EMAIL}</a><br />"
        f"    최종 수정 {LAST_UPDATED} · "
        f'<a href="{html.escape(urls["privacy"])}">개인정보 처리방침</a> · '
        f'<a href="{html.escape(urls["terms"])}">이용약관</a> · '
        f'<a href="{html.escape(urls["support"])}">고객 지원</a>\n'
        "  </footer>\n"
        "</div>\n</body>\n</html>\n"
    )


# --------------------------------------------------------------------------- #
# 개인정보 처리방침 (`GET /privacy`)
# --------------------------------------------------------------------------- #
def render_privacy_page(base_url: str) -> str:
    """개인정보 처리방침. 실제 데이터 흐름(코드)과 같은 내용만 적는다."""
    price = billing.AD_FREE_PRICE_LABEL
    body = f"""
<h1>개인정보 처리방침</h1>
<p class="meta">시행일 {EFFECTIVE_DATE} · 최종 수정 {LAST_UPDATED}</p>

<p class="lead">
  {SITE_NAME}(이하 "서비스")은 이용자가 저장한 장소를 지도에 모아 보여 주는 개인용 서비스입니다.
  이 방침은 서비스가 어떤 정보를 받고, 어디에 쓰고, 언제 지우는지를 실제 동작 그대로 설명합니다.
</p>

<h2>1. 한눈에 보기</h2>
<ul>
  <li><strong>{SITE_NAME} 서버가 보관하는 것은 로그인 정보, 이용자가 저장한 장소·사진, 이용자가 만든 폴더·공유 링크입니다.</strong> 광고는 Google AdMob으로 게재하며, 맞춤 광고를 위한 추적(앱 간 추적 권한)은 요청하지 않습니다.</li>
  <li><strong>현재 위치는 땅콩 서버에 저장하지 않습니다.</strong> 주변 장소·지도 중심을 찾을 때 요청에 담겨 전달되지만 계산에만 쓰고 저장하지 않으며, 접속 로그의 좌표도 가립니다(마스킹). 다만 <strong>'가까운 순' 장소 검색과 주소·좌표 보조 조회에서는 검색 기준 좌표가 카카오에 함께 전달</strong>되고, 행사 검색을 실행하면 한국관광공사에 대략적인 위치를 전달합니다. 저장한 장소의 사진·메뉴·영업시간을 보완할 때는 그 장소의 이름·주소(좌표가 정확한 장소는 좌표도)가 네이버 플레이스·Google Places에 전달됩니다.</li>
  <li><strong>이용자가 앨범에서 고른 사진은 장소 사진으로 서버에 저장됩니다.</strong> 일반 사진은 그 장소를 공유 링크·공유 폴더·파티로 보여 줄 때도 함께 보이고, 방문 사진은 나만 봅니다. 사진 파일에 들어 있는 촬영 정보(카메라 기종 등)는 현재 서버에 그대로 저장될 수 있습니다.</li>
  <li><strong>계정을 지우면 장소·사진·폴더·공유 링크·파티·분석 기록이 함께 지워집니다.</strong> 방법은 <a href="#delete">7. 계정과 데이터 삭제</a>에 있습니다.</li>
  <li><strong>앱 이용 흐름 분석(PostHog)과 앱 오류 진단(Sentry)은 각각 설정한 빌드에서만 켜지며, 서버(Render)·데이터베이스(Supabase)와 함께 일부 정보가 해외로 이전됩니다.</strong> 자세한 내용은 <a href="#overseas">4.1 국외로 이전되는 정보</a>에 있습니다.</li>
</ul>

<h2>2. 수집하는 정보와 이용 목적</h2>

<h3>2.1 계정 정보</h3>
<ul>
  <li><strong>로그인 방식</strong>: Apple 로그인, Google 로그인, 카카오 로그인, 네이버 로그인. 로그인은 각 회사가 처리하며 서비스는 <strong>비밀번호를 받지 않습니다</strong>.</li>
  <li><strong>계정 식별자</strong>: 제공자(Apple·Google·카카오·네이버)가 발급한 고유 사용자 ID와, 카카오·네이버 로그인에서 제공자가 넘겨 주는 프로필(닉네임 등). 계정을 구분하는 데만 씁니다.</li>
  <li><strong>이메일 주소·이름</strong>: 제공자가 넘겨 줄 때만 받습니다(Apple은 이메일 가리기를 선택할 수 있습니다). 문의 응답과 계정 확인에 씁니다.</li>
  <li><strong>게스트 체험</strong>: 로그인 없이 쓰는 경우 무작위로 만든 식별자만 저장하며, 개인을 알아볼 수 있는 정보는 받지 않습니다.</li>
</ul>

<h3>2.2 저장한 장소</h3>
<ul>
  <li>장소 이름, 지역·주소, 카테고리, 메뉴와 가격, 한 줄 요약, 태그, 메모, 별점, 방문 여부, 좌표(지오코딩 결과).</li>
  <li>원본 링크(인스타그램·유튜브·네이버 블로그·카카오맵·네이버지도 등)와 이용자가 붙여넣은 캡션·본문 텍스트. 같은 게시물을 다시 저장할 때 중복을 막고, 나중에 원문을 확인하는 데 씁니다.</li>
  <li>이용 목적: 지도·목록 표시, 폴더 정리(공동 폴더 포함), 맛집 동선 짜기, 파티 후보 모으기, 인기 랭킹 집계(익명 집계), 공유 링크 만들기.</li>
</ul>

<h3>2.3 앨범에서 고른 사진</h3>
<ul>
  <li>장소 상세에서 앨범(사진첩)으로 고른 음식·분위기 사진(장소당 5장)과 방문 사진(장소당 5장)은 서버에 저장합니다. '담기' 화면에서 고른 캡처 이미지(한 번에 최대 10장, 한 장 2MB 이하)는 서버로 보내 장소를 찾는 데 쓰고, 저장할 때 그 장소의 사진으로 함께 붙일 수 있습니다.</li>
  <li>일반 사진은 장소 카드·갤러리에 보여 주고, 그 장소를 공유 링크·공유 폴더·파티 후보로 보여 줄 때도 함께 보입니다. 사진 설명(캡션)은 공유 화면에 나가지 않습니다.</li>
  <li>방문 사진은 나만 보는 기록이라 공유 링크·공유 폴더·파티 화면에는 나오지 않습니다.</li>
  <li>카메라·마이크는 쓰지 않습니다. 앱은 사진을 고를 때 촬영 정보(EXIF)를 따로 읽지 않지만, 사진 파일에 들어 있는 촬영 정보(카메라 기종 등)는 서버에 그대로 저장될 수 있으며, 서버는 썸네일의 회전 방향을 바로잡는 데에만 해당 정보를 씁니다. 앱이 사진 크기를 줄여 올립니다.</li>
</ul>

<h3>2.4 공유 링크(내 지도·코스 공유)</h3>
<ul>
  <li>공유 제목, 설명, 공유한 장소 목록, 메모 포함 여부(이용자가 선택), 링크의 열람 수·다른 사람이 담아 간 수.</li>
  <li>공유 링크는 <strong>주소를 아는 사람이면 누구나</strong> 열 수 있습니다. 공유 응답에는 계정 식별자·이메일·전체 저장 목록이 들어가지 않습니다.</li>
</ul>

<h3>2.5 익명 이용 기록</h3>
<ul>
  <li>길찾기·예약 제휴 링크를 누른 횟수를 장소별 <strong>누적 수</strong>로만 저장합니다. 누가·어떤 기기에서 눌렀는지는 저장하지 않습니다.</li>
  <li>인기 랭킹은 여러 이용자가 저장한 장소의 익명 집계이며, 개별 계정을 보여 주지 않습니다.</li>
</ul>

<h3>2.6 서버 로그</h3>
<ul>
  <li>요청 경로, 응답 코드, 시각을 남깁니다(장애 대응과 과도한 요청 차단).</li>
  <li>근처 조회(<code>/api/places/nearby</code>)의 좌표는 액세스 로그에 남기지 않고 <code>?&lt;redacted&gt;</code>로 지웁니다.</li>
</ul>

<h3>2.7 받지 않는 정보</h3>
<div class="note">
  <strong>받지 않는 정보</strong>: 연락처, 카메라·마이크, 생년월일, 결제 카드 정보.
  결제는 Apple App Store / Google Play가 처리하고 서비스는 영수증만 확인합니다.<br />
  <strong>광고 식별자</strong>: 땅콩 서버는 광고 식별자를 받지 않습니다. 앱에 포함된 Google AdMob SDK가 광고를 표시하면서 기기 정보·광고 식별자와 광고 노출 기록을 Google에 보낼 수 있고, 이때도 맞춤 광고를 위한 추적(앱 간 추적 권한, ATT)은 쓰지 않습니다.
</div>

<h3>2.8 앱 이용 분석과 오류 진단</h3>
<ul>
  <li><strong>앱 이용 흐름 분석(PostHog, 미국 리전)</strong>: 온보딩 완료·건너뛰기, 로그인 방식(게스트·Apple·Google·카카오·네이버), 추출 시작·성공·실패(모드와 실패 사유의 HTTP 상태 코드), 장소 저장, 폴더 담기, 동선 생성, 함께 쓰기 공유 이벤트를 보냅니다. 식별자는 로그인했거나 게스트로 시작한 경우 계정의 내부 id, 그 밖에는 앱을 켤 때마다 무작위로 만든 임의의 값입니다. 이메일·이름, 장소 이름·주소·좌표·링크·검색어·메모는 보내지 않습니다.</li>
  <li><strong>앱 오류 진단(Sentry, 미국 리전)</strong>: 앱이 오류로 멈추거나 화면을 그리지 못할 때 오류 종류·메시지, JavaScript 호출 스택(파일·함수·줄), 발생 시각, 심각도, 실행 환경, 플랫폼, 앱 버전과 빌드 번호, 화면 구성 요소 스택, 임의의 이벤트 id를 보냅니다. 계정 id와 이메일은 보내지 않습니다. 다만 오류 메시지에는 처리 중이던 내용의 일부가 들어갈 수 있습니다.</li>
  <li>두 전송 모두 해당 키(<code>EXPO_PUBLIC_POSTHOG_KEY</code>, <code>EXPO_PUBLIC_SENTRY_DSN</code>)를 설정한 빌드에서만 동작하고, 앱 한 번 실행에 오류는 최대 20건까지 보냅니다. 서버는 AI가 장소를 보완할 때 계정의 내부 id와 사용량 숫자를 PostHog로 보내 하루 단위로 집계합니다(4. 외부 서비스로 전달되는 정보 참고).</li>
</ul>

<h2>3. 위치 정보</h2>
<ul>
  <li>위치는 <strong>앱을 쓰는 동안('사용 중')에만</strong> 씁니다. 지도에 내 위치를 표시하고, '가까운 순'으로 장소를 정렬하고, 주변 장소·행사를 찾는 데 씁니다. 앱이 꺼져 있거나 화면을 벗어난 동안에는 위치를 받지 않습니다.</li>
  <li>서버는 요청에 담긴 좌표를 <strong>계산에만 쓰고 저장하지 않습니다</strong>. 응답에도 요청 좌표 대신 장소까지의 거리만 담고, 접속 로그에 남는 좌표 값은 기록 전에 가립니다(마스킹).</li>
  <li><strong>'가까운 순' 검색 등에서 기준 좌표를 카카오 로컬 API에 전달합니다.</strong> 현재 위치는 '가까운 순'에서만 기준으로 쓰고, 다른 정렬은 지금 보고 있는 지도 중심을 기준으로 삼습니다. 그 기준 좌표를 가게 이름 검색에 함께 보내 가까운 지점을 고르게 하며, 서버는 그 좌표를 따로 저장하지 않습니다.</li>
  <li>행사 검색을 실행하고 데이터 제공처가 연결된 경우 한국관광공사에 소수점 셋째 자리로 반올림한 좌표를 보냅니다.</li>
  <li><strong>동선의 실제 길찾기</strong>: 동선에 장소를 두 곳 이상 담거나 순서·이동 수단을 바꾸면 앱이 경로를 자동으로 조회합니다. 이때 앱에서 땅콩 서버로는 동선에 담긴 장소의 이름·좌표가 전달되고, 땅콩 서버는 경로 조회가 필요할 때 구간별 출발지·도착지 좌표만 길찾기 제공사(도보·대중교통은 카카오, 자동차는 카카오모빌리티)에 전달하며 장소 이름은 보내지 않습니다. 땅콩 서버는 같은 구간을 다시 조회할 때 서버 메모리에 둔 경로를 10분간 재사용할 수 있습니다(10분은 재사용 기준이며 정확한 삭제 시각을 뜻하지 않습니다).</li>
  <li>권한은 기기 설정에서 언제든 끌 수 있고, '사용 중' 허용이면 충분합니다. 권한을 꺼도 지도·저장·폴더·공유는 그대로 동작하고, 내 위치 표시와 '가까운 순' 정렬만 멈춥니다.</li>
</ul>

<h2>4. 외부 서비스로 전달되는 정보</h2>
<p>서비스 운영과 기능 제공을 위해 아래 경우에만 외부로 요청합니다. <strong>이메일과 이름은 어느 경우에도 외부 서비스로 넘기지 않습니다. 계정 내부 id는 서버의 AI 사용량 집계와 앱 이용 흐름 분석(PostHog, 설정한 배포·빌드에서만)에만 쓰고, 다른 외부 서비스에는 넘기지 않습니다.</strong></p>
<table>
  <thead>
    <tr><th>상황</th><th>받는 곳</th><th>보내는 정보</th></tr>
  </thead>
  <tbody>
    <tr><td>공유한 링크의 공개 정보 확인</td><td>해당 사이트(인스타그램·유튜브·네이버 블로그·카카오맵·네이버지도 등)</td><td>링크 주소(서버가 직접 접속)</td></tr>
    <tr><td>장소 이름·지역 검색(키를 설정한 배포에서만)</td><td>카카오(로컬/지도 API), 네이버(지역 검색 API)</td><td>가게 이름·지역 같은 검색어, 카카오 검색에는 함께 보낼 때 기준 좌표</td></tr>
    <tr><td>주소·좌표 보조 조회</td><td>Nominatim(OpenStreetMap)</td><td>가게 이름·지역 같은 검색어</td></tr>
    <tr><td>매장 사진·메뉴·영업시간 조회(기본 켜짐, 배포에서 끌 수 있음)</td><td>네이버 플레이스(m.place.naver.com과 네이버 이미지 서버)</td><td>가게 이름·주소에서 뽑은 검색어, 저장한 장소의 기준 좌표</td></tr>
    <tr><td>저장한 가게의 영업시간 확인·이전 사진 주소로 매장 사진을 볼 때(키를 설정한 배포에서만)</td><td>Google Places API(New)</td><td>가게 이름·주소, 좌표가 정확한 장소는 그 주변을 좁히는 기준 좌표</td></tr>
    <tr><td>주변 행사 검색(키를 설정한 배포에서만)</td><td>한국관광공사 국문 관광정보 API</td><td>소수점 셋째 자리로 반올림한 기준 좌표</td></tr>
    <tr><td>애매한 캡션·캡처의 장소 정보 보완(키를 설정한 배포에서, 규칙으로 확실히 읽히지 않을 때만)</td><td>OpenAI</td><td>붙여넣은 캡션·본문 텍스트 또는 캡처 이미지</td></tr>
    <tr><td>AI 일일 사용량 집계(서버 키를 설정한 배포에서만)</td><td>PostHog(미국 리전)</td><td>로그인 계정의 내부 식별자(id), 하루 단위 AI 사용 집계(호출 수·이미지 수·토큰 수·추정 원가)와 호출 종류. 붙여넣은 글·이미지·장소 이름은 보내지 않음</td></tr>
    <tr><td>앱 이용 흐름 분석(모바일 키를 설정한 빌드에서만)</td><td>PostHog(미국 리전)</td><td>로그인·게스트 계정의 내부 id 또는 앱을 켤 때마다 만든 임의 식별자, 온보딩 완료·건너뛰기, 로그인 방식(게스트·소셜), 추출 시작·성공·실패(모드, 실패 사유의 HTTP 상태 코드), 장소 저장, 폴더 담기, 동선 생성, 함께 쓰기 공유 이벤트. 이메일·이름과 장소 이름·주소·좌표·링크·검색어·메모는 보내지 않음</td></tr>
    <tr><td>앱 오류 진단(오류 전송 주소를 설정한 빌드에서만)</td><td>Sentry(미국 리전)</td><td>오류 종류·메시지·발생 시각·심각도·실행 환경, JavaScript 호출 스택(파일·함수·줄), 화면 구성 요소 스택, 플랫폼, 앱 버전과 빌드 번호, 임의 이벤트 식별자. 계정 id는 보내지 않으며, 오류 메시지에는 처리 중이던 내용 일부가 들어갈 수 있음</td></tr>
    <tr><td>길찾기·예약 버튼을 눌렀을 때</td><td>카카오맵·네이버지도, 제휴 예약 파트너(설정한 경우)</td><td>가게 이름·좌표</td></tr>
    <tr><td>동선 실제 길찾기(도보·대중교통·자동차)를 불러올 때</td><td>카카오(길찾기 API), 카카오모빌리티(자동차 길찾기)</td><td>동선에 담긴 장소의 좌표(구간별 출발지·도착지 좌표만 전달)</td></tr>
    <tr><td>앱에 광고가 켜진 빌드에서 배너·보상형 광고 표시</td><td>Google AdMob(Google Mobile Ads SDK)</td><td>광고 표시를 위한 기기 정보·광고 식별자와 광고 노출·클릭 기록(Google이 처리). 서비스 서버로는 개인 식별자를 보내지 않음</td></tr>
    <tr><td>공유 링크 분석 결과 알림(푸시 토큰을 등록한 경우)</td><td>Expo 푸시 서비스(exp.host)</td><td>기기 푸시 토큰, 알림 제목·본문(장소 이름이 들어갈 수 있음), 앱에서 열 주소</td></tr>
    <tr><td>Apple·Google·카카오·네이버로 로그인할 때</td><td>해당 로그인 제공자(Apple, Google, 카카오, 네이버)</td><td>인가 코드와 토큰(로그인 확인용). 제공자에게서 계정 식별자·이메일·닉네임을 받아 옵니다. 계정을 삭제할 때는 Apple에 연결 해제(토큰 회수)를 요청합니다</td></tr>
    <tr><td>서비스 운영과 데이터 보관</td><td>Render(서비스 서버 호스팅), Supabase(PostgreSQL 데이터베이스)</td><td>서비스에 저장된 정보 전체. 나라와 보관 기간은 <a href="#overseas">4.1 국외로 이전되는 정보</a> 참고</td></tr>
    <tr><td>광고 제거 결제</td><td>Apple App Store / Google Play</td><td>결제는 스토어가 처리, 서비스는 영수증만 검증</td></tr>
  </tbody>
</table>
<p>외부 서비스의 처리 방식은 각 회사의 정책을 따릅니다. 검색 키를 설정하지 않은 배포나 오프라인 설정(<code>GEOCODE_PROVIDER=offline</code>)에서는 검색·지오코딩 요청을 보내지 않고, AI 키(<code>OPENAI_API_KEY</code>)를 설정하지 않으면 AI 보완 요청도 보내지 않습니다. 서버 사용량 집계와 앱 이용 흐름 분석은 각각 해당 키(<code>POSTHOG_PROJECT_API_KEY</code>, <code>EXPO_PUBLIC_POSTHOG_KEY</code>)를 설정해야 동작하고, 앱 오류 전송 주소(<code>EXPO_PUBLIC_SENTRY_DSN</code>)가 없으면 Sentry로 오류를 보내지 않습니다.</p>

<h3 id="overseas">4.1 국외로 이전되는 정보</h3>
<p>서비스는 국내외에 서버를 둔 아래 업체에 정보를 보내거나 맡겨 보관합니다. 이전은 서비스가 기능을 제공하는 동안 해당 요청이 생길 때마다 암호화된 연결(HTTPS)로 이뤄지며, 아래 표에 적은 항목만 이전합니다. 국외 이전을 원하지 않으면 서비스 이용을 멈추거나 계정을 삭제할 수 있고, 아래 문의처로 알려 주면 이전에 관해 안내합니다.</p>
<table>
  <thead>
    <tr><th>받는 곳</th><th>국가</th><th>이전 시점·방법</th><th>이전 항목</th><th>이용 목적</th><th>보유 기간</th></tr>
  </thead>
  <tbody>
    <tr><td>PostHog, Inc.</td><td>미국</td><td>앱 이벤트·서버 AI 사용 집계가 생길 때 HTTPS로 전송</td><td>계정 내부 id 또는 임의 식별자, 이벤트 이름과 짧은 속성, AI 사용 집계 숫자</td><td>서비스 이용 현황 분석, AI 사용량 집계</td><td>PostHog 보관 정책에 따름</td></tr>
    <tr><td>Functional Software, Inc.(Sentry)</td><td>미국</td><td>앱 오류가 생길 때 HTTPS로 전송</td><td>오류 메시지, 호출 스택, 앱 버전·빌드·플랫폼, 화면 구성 요소 스택</td><td>앱 오류 진단과 안정성 개선</td><td>Sentry 보관 정책에 따름</td></tr>
    <tr><td>Render, Inc.</td><td>싱가포르</td><td>서비스 운영 중 저장·보관</td><td>서비스에 저장된 정보(계정 정보, 장소·사진·폴더·공유·파티 등)</td><td>서비스 서버 호스팅</td><td>계정 삭제 등 보관 목적이 끝날 때까지</td></tr>
    <tr><td>Supabase, Inc.</td><td>호주</td><td>서비스 운영 중 저장·보관</td><td>서비스에 저장된 정보(데이터베이스)</td><td>데이터베이스 보관</td><td>계정 삭제 등 보관 목적이 끝날 때까지</td></tr>
    <tr><td>OpenAI</td><td>미국</td><td>애매한 캡션·캡처의 AI 보완 요청 시 HTTPS로 전송</td><td>붙여넣은 캡션·본문 텍스트, 캡처 이미지</td><td>장소 정보 보완</td><td>OpenAI API 데이터 보관 정책에 따름</td></tr>
    <tr><td>Google LLC(AdMob·Google Places)</td><td>미국</td><td>광고 표시, 가게 영업시간 확인·이전 사진 주소 조회 시</td><td>기기 정보·광고 식별자, 가게 이름·주소·기준 좌표</td><td>광고 게재, 매장 정보 확인</td><td>Google 보관 정책에 따름</td></tr>
  </tbody>
</table>
<p>보유 기간이 각 사의 정책에 따르는 항목은 해당 업체가 공개한 보관 정책을 따르며, 운영자는 전송된 기록의 삭제를 해당 업체에 요청할 수 있습니다. 이 밖의 외부 서비스(Nominatim 등)의 처리는 각 서비스 운영 주체의 정책을 따릅니다.</p>

<h2>5. 보관 기간</h2>
<ul>
  <li>계정 정보와 저장한 장소는 <strong>계정이 있는 동안</strong> 보관합니다. 이용자가 직접 지우거나 계정을 삭제하면 즉시 지웁니다.</li>
  <li>서버 로그는 장애 대응에 필요한 최소 기간만 보관하고 순환 삭제합니다.</li>
  <li>외부 서비스로 보내진 분석·진단·AI 요청 기록은 각 업체의 보관 정책에 따라 남을 수 있습니다(<a href="#overseas">4.1 국외로 이전되는 정보</a> 참고).</li>
  <li>정기 백업을 켠 배포에서는 이미 만들어진 <strong>백업본</strong>이 백업 보관 기간 동안 남을 수 있습니다. 백업본은 복구 목적 외에는 쓰지 않습니다.</li>
  <li>공유 링크는 계정을 삭제하면 함께 폐기됩니다. 다만 다른 사람이 이미 자기 지도에 담아 간 사본은 그 사람의 계정 데이터로 남습니다.</li>
</ul>

<h2>6. 이용자의 권리</h2>
<ul>
  <li>저장한 장소는 앱에서 언제든 열람·수정·삭제할 수 있습니다.</li>
  <li>계정 정보의 열람·정정, 처리 정지를 원하면 아래 문의처로 요청할 수 있습니다.</li>
  <li>요청을 받으면 본인 확인 뒤 지체 없이 처리하고 결과를 알려 드립니다.</li>
</ul>

<h2 id="delete">7. 계정과 데이터 삭제</h2>
<p>계정을 지우면 <strong>계정 정보, 저장한 장소와 사진, 폴더, 공유 지도·장소 공유 링크, 공유 폴더 참여, 만든 파티와 후보·투표, 친구(따라가기) 관계, AI 분석 사용량, 공유 시트 분석 기록(붙여넣은 글·링크·결과와 알림 전송 기록), 장소별 클릭 카운터</strong>가 한 번에 삭제됩니다. 삭제한 데이터는 되돌릴 수 없습니다.</p>
<ul>
  <li><strong>앱에서 삭제</strong>: 계정 삭제 메뉴에서 시작하면 계정과 저장한 장소·공유 링크가 즉시 지워집니다. (계정 삭제 메뉴가 없는 빌드에서는 아래 방법을 쓰면 됩니다.)</li>
  <li><strong>API로 삭제</strong>: 로그인 토큰을 붙여 <code>{ACCOUNT_DELETE_ENDPOINT}</code>를 호출합니다. 응답은 <code>{{"deleted": true}}</code>와 함께 삭제된 장소·공유 링크 수를 돌려줍니다.</li>
  <li><strong>이메일로 요청</strong>: 앱에서 삭제를 찾지 못했거나 대신 처리해 드리길 원하면 <a href="mailto:{CONTACT_EMAIL}">{CONTACT_EMAIL}</a>로 로그인에 쓴 이메일과 함께 알려 주세요. 확인 후 영업일 기준 3일 이내에 처리합니다.</li>
</ul>
<p>다만 이미 PostHog·Sentry 등 외부 분석·진단 서비스로 보내진 기록은 계정 삭제와 함께 바로 지워지지 않고 각 사의 보관 정책에 따라 남을 수 있습니다.</p>

<h2>8. 아동의 개인정보</h2>
<p>{SITE_NAME}은 만 14세 이상을 대상으로 합니다. 만 14세 미만 아동의 개인정보를 알면서 수집하지 않으며, 그런 정보가 확인되면 즉시 삭제합니다. 보호자가 삭제를 원하면 문의처로 알려 주세요.</p>

<h2>9. 광고와 제휴 링크</h2>
<ul>
  <li>광고는 <strong>Google AdMob</strong>으로 게재하며(배너·보상형), 화면에 <strong>광고</strong> 배지를 붙입니다. 예약 제휴 링크에는 <strong>제휴</strong> 라벨을 붙입니다. 라벨을 숨기지 않습니다.</li>
  <li>맞춤 광고를 위한 추적(앱 간 추적 권한, ATT)은 쓰지 않습니다. 광고 식별자를 서비스가 직접 받지 않습니다(2. 수집하는 정보와 이용 목적 참고).</li>
  <li>광고·제휴 여부는 장소 표시 순서와 인기 랭킹 순위를 바꾸지 않습니다.</li>
  <li>광고 제거는 {price} 1회 결제(인앱 결제)로 준비되어 있으며, 스토어에 공개된 뒤 구매할 수 있습니다. 결제·환불은 스토어 정책을 따릅니다.</li>
</ul>

<h2>10. 방침 변경</h2>
<p>내용이 바뀌면 이 페이지에 수정일과 함께 올립니다. 이용자에게 중요한 변경(수집 항목 추가 등)은 시행 전에 앱 또는 이 페이지에서 알립니다.</p>

<h2>11. 문의처</h2>
<p>개인정보 처리에 관한 문의·요청: <a href="mailto:{CONTACT_EMAIL}">{CONTACT_EMAIL}</a></p>
<p class="meta">개인정보 보호 책임자: {SITE_NAME} 운영자 · 시행일 {EFFECTIVE_DATE}</p>
"""
    return _layout(
        base_url,
        title=PAGE_TITLES["privacy"],
        description=f"{SITE_NAME}이 수집하는 정보, 위치 정보 처리, 보관 기간, 계정 삭제 방법, 문의처를 안내합니다.",
        active="privacy",
        body=body,
    )


# --------------------------------------------------------------------------- #
# 서비스 이용약관 (`GET /terms`)
# --------------------------------------------------------------------------- #
def render_terms_page(base_url: str) -> str:
    """이용약관. 무료 기본 제공, 광고 제거 1회 결제, 제휴 링크 고지를 담는다."""
    price = billing.AD_FREE_PRICE_LABEL
    privacy_url = html.escape(page_urls(base_url)["privacy"])
    body = f"""
<h1>서비스 이용약관</h1>
<p class="meta">시행일 {EFFECTIVE_DATE} · 최종 수정 {LAST_UPDATED}</p>

<p class="lead">
  이 약관은 {SITE_NAME}(이하 "서비스")의 이용 조건과 이용자·운영자의 책임을 정합니다.
  서비스를 쓰면 이 약관에 동의한 것으로 봅니다.
</p>

<h2>1. 서비스의 내용</h2>
<ul>
  <li>인스타그램·유튜브·네이버 블로그·지도 등에서 본 <strong>장소를 저장</strong>하고 지도·목록으로 봅니다.</li>
  <li>저장한 장소를 <strong>폴더</strong>로 나누고, 함께 쓰는 사람과 <strong>공동 폴더</strong>로 같이 담습니다.</li>
  <li>저장한 곳으로 <strong>맛집 동선</strong>을 짜고, 여럿이 모일 때 <strong>파티</strong>에서 후보를 모아 투표합니다.</li>
  <li>앱을 쓰는 동안의 위치로 <strong>가까운 장소·주변 행사</strong>를 찾고, 카카오맵·네이버지도 <strong>길찾기 연결</strong>을 씁니다.</li>
  <li>앨범에서 고른 <strong>사진</strong>을 장소에 붙이고, 내 지도·폴더·동선을 <strong>공유 링크</strong>로 보내 받는 사람이 통째로 자기 지도에 담을 수 있습니다.</li>
  <li>여러 사람이 저장한 곳의 <strong>인기 랭킹</strong>을 보여 줍니다.</li>
</ul>

<h2>2. 계정</h2>
<ul>
  <li>Apple·Google·카카오·네이버 계정으로 로그인하며, 로그인 정보 관리는 각 제공자가 맡습니다.</li>
  <li>계정으로 저장한 장소는 그 계정에만 보입니다. 다른 사람의 저장 목록은 공유 링크로 공개한 범위에서만 보입니다.</li>
  <li>계정을 지우면 계정과 저장한 장소·공유 링크가 함께 삭제됩니다(<a href="{privacy_url}#delete">개인정보 처리방침 7항</a>).</li>
</ul>

<h2>3. 요금</h2>
<ul>
  <li><strong>기본 기능은 무료</strong>입니다. 장소 저장, 폴더·공동 폴더, 맛집 동선, 파티, 사진, 랭킹, 공유 링크, 길찾기 연결에 이용료가 없습니다.</li>
  <li><strong>평생 광고 제거</strong>는 {price} 1회 결제(인앱 결제)입니다. 결제한 계정에 적용되며, 같은 계정으로 로그인하면 새 기기에서도 유지됩니다.</li>
  <li>가격은 스토어에 표시된 금액이 기준입니다. 결제·청약 철회·환불은 Apple App Store 또는 Google Play의 정책과 절차를 따르며, 운영자는 스토어를 대신해 환불을 처리하지 않습니다.</li>
  <li>서비스가 유료 기능을 새로 만들면, 그 기능을 쓰기 전에 가격과 조건을 화면에 먼저 알립니다.</li>
</ul>

<h2>4. 광고와 제휴 링크</h2>
<ul>
  <li>광고에는 <strong>광고</strong> 배지를, 예약 등 제휴 링크에는 <strong>제휴</strong> 라벨을 붙입니다.</li>
  <li>제휴 링크는 예약 서비스로 이동하는 연결일 뿐, <strong>예약·결제·가격은 해당 파트너가 정하고 책임집니다</strong>. 운영자는 예약을 대행하지 않습니다.</li>
  <li>광고·제휴 여부는 추천과 인기 랭킹 순위에 영향을 주지 않습니다.</li>
</ul>

<h2>5. 장소 정보의 정확성</h2>
<ul>
  <li>장소 정보는 게시물·지도 서비스에서 자동으로 뽑아낸 초안이며, 영업시간·가격·메뉴가 실제와 다를 수 있습니다. 저장 전에 확인·수정할 수 있고, 최종 확인은 이용자의 몫입니다.</li>
  <li>서비스가 보여 주는 샘플 장소는 기능을 설명하기 위한 예시이며 실제 영업 정보와 다를 수 있습니다.</li>
</ul>

<h2>6. 이용자의 콘텐츠와 책임</h2>
<ul>
  <li>이용자가 저장한 메모·공유 링크의 내용에 대한 책임은 이용자에게 있습니다.</li>
  <li>공유 링크를 만들면 그 주소를 아는 사람이 내용을 볼 수 있습니다. 공개하고 싶지 않은 메모는 공유할 때 포함하지 않을 수 있습니다.</li>
  <li>다른 사람의 게시물을 저장하는 것은 개인적인 정리를 위한 것이며, 게시물의 저작권은 원작성자에게 있습니다.</li>
</ul>

<h2>7. 금지 행위</h2>
<ul>
  <li>다른 사람의 계정·저장 목록에 무단으로 접근하는 행위</li>
  <li>서비스나 외부 지도·검색 서비스에 과도한 요청을 보내 방해하는 행위</li>
  <li>불법 정보나 타인을 괴롭히는 내용을 저장·공유하는 행위</li>
  <li>서비스를 복제·변조하거나, 자동화 수단으로 대량 수집하는 행위</li>
</ul>
<p>이런 행위가 확인되면 이용을 제한하거나 계정을 삭제할 수 있습니다.</p>

<h2>8. 서비스의 변경과 중단</h2>
<ul>
  <li>기능을 고치거나 더 나은 방식으로 바꿀 수 있고, 중요한 변경은 앱 또는 이 페이지에서 미리 알립니다.</li>
  <li>점검·장애·외부 서비스(지도·검색·스토어) 사정으로 서비스가 잠시 멈출 수 있습니다.</li>
  <li>서비스를 끝내게 되면 최소 30일 전에 알리고, 저장한 장소를 공유 링크나 파일로 내보낼 수 있는 기간을 안내합니다.</li>
</ul>

<h2>9. 책임의 범위</h2>
<ul>
  <li>운영자는 서비스를 안정적으로 제공하기 위해 노력하지만, 외부 서비스 장애·통신 장애·이용자 기기 문제로 생긴 손해까지 책임지지 않습니다.</li>
  <li>천재지변 등 운영자가 통제할 수 없는 사유로 생긴 손해도 마찬가지입니다.</li>
  <li>다만 운영자의 고의 또는 중대한 과실로 생긴 손해는 관계 법령에 따라 책임집니다.</li>
</ul>

<h2>10. 준거법과 분쟁</h2>
<p>이 약관은 대한민국 법률을 따릅니다. 분쟁이 생기면 서로 이야기해 해결하고, 해결되지 않으면 관계 법령이 정한 절차를 따릅니다.</p>

<h2>11. 문의</h2>
<p>약관·서비스 이용에 관한 문의: <a href="mailto:{CONTACT_EMAIL}">{CONTACT_EMAIL}</a></p>
"""
    return _layout(
        base_url,
        title=PAGE_TITLES["terms"],
        description=f"{SITE_NAME} 이용약관 — 무료 기본 기능, 광고 제거 1회 결제, 제휴 링크 고지, 이용자 책임.",
        active="terms",
        body=body,
    )


# --------------------------------------------------------------------------- #
# 고객 지원 (`GET /support`)
# --------------------------------------------------------------------------- #
def render_support_page(base_url: str) -> str:
    """App Store 심사 필수 Support URL. 이용 방법·FAQ·계정 삭제·문의처."""
    price = billing.AD_FREE_PRICE_LABEL
    urls = page_urls(base_url)
    privacy_url = html.escape(urls["privacy"])
    terms_url = html.escape(urls["terms"])
    body = f"""
<h1>고객 지원</h1>
<p class="meta">최종 수정 {LAST_UPDATED}</p>

<p class="lead">{SITE_NAME}을 쓰다가 막힌 곳이 있으면 아래를 먼저 확인해 주세요. 해결되지 않으면 <a href="mailto:{CONTACT_EMAIL}">{CONTACT_EMAIL}</a>로 알려 주시면 도와드립니다.</p>

<h2>1. 이렇게 써요</h2>
<ol>
  <li><strong>공유로 저장</strong> — 인스타그램·유튜브·블로그·지도 앱에서 <em>공유 → {SITE_NAME}</em>을 누르면 초안 화면이 열립니다. 앱에서 링크를 붙여넣거나, 캡처한 화면을 여러 장 골라 담을 수도 있습니다.</li>
  <li><strong>확인하고 저장</strong> — 추출된 이름·지역·메뉴·태그를 확인하고 필요한 부분만 고친 뒤 저장합니다. 확신이 낮은 항목은 노란 테두리로 표시됩니다.</li>
  <li><strong>지도·폴더에서 보기</strong> — 저장한 곳은 지도에 핀으로, 폴더 탭에서 목록으로 나타납니다. 이름·동네·메모로 찾고, 앨범 사진을 붙여 둘 수 있습니다.</li>
  <li><strong>함께 쓰기</strong> — 폴더를 공유하거나 공동 폴더로 함께 담고, 내 지도·동선을 링크로 보내면 받는 사람이 통째로 자기 지도에 담습니다.</li>
  <li><strong>동선과 파티</strong> — 저장한 곳으로 맛집 동선을 짜고, 파티를 만들어 후보를 모아 투표할 수 있습니다.</li>
</ol>

<h2>2. 자주 묻는 질문</h2>

<div class="faq">
  <h3>인스타그램 링크인데 장소가 추출되지 않아요.</h3>
  <p>인스타그램은 로그인하지 않은 요청에 로그인 벽을 자주 내려보냅니다. 이때 앱이 <strong>캡션 붙여넣기</strong> 칸을 보여 줍니다. 게시물의 글을 복사해 붙여넣고 "후보 위치 다시 찾기"를 누르면 저장할 수 있습니다. 그래도 안 되면 장소 이름만 직접 입력해 저장해 주세요.</p>
</div>

<div class="faq">
  <h3>위치가 서버에 저장되나요?</h3>
  <p>땅콩 서버는 현재 위치를 저장하지 않습니다. '가까운 순' 정렬과 주변 장소·행사 조회에만 쓰고, 접속 로그의 좌표도 가립니다(<a href="{privacy_url}">개인정보 처리방침</a> 3항).</p>
</div>

<div class="faq">
  <h3>위치 권한을 '사용 중'만 허용해도 되나요?</h3>
  <p>됩니다. 땅콩은 앱을 쓰는 동안에만 위치를 쓰고, 항상 허용(백그라운드 위치)을 요청하지 않습니다. 권한을 꺼도 저장·폴더·공유는 그대로 동작하고, 내 위치 표시와 '가까운 순'만 멈춥니다.</p>
</div>

<div class="faq">
  <h3>사진을 붙일 수 있나요?</h3>
  <p>장소 상세에서 앨범(사진첩)에서 고른 사진을 붙일 수 있습니다. 일반 사진·방문 사진 각각 장소당 5장까지이고 한 장에 2MB 이하만 올려집니다(앱이 크기를 줄입니다). 카메라는 쓰지 않습니다. 붙인 일반 사진은 공유 링크·공유 폴더·파티에서 그 장소를 보여 줄 때도 함께 보이고, 방문 사진은 나만 봅니다.</p>
</div>

<div class="faq">
  <h3>광고를 없앨 수 있나요?</h3>
  <p>지금은 광고가 표시됩니다. 광고 제거는 {price} 1회 결제(인앱 결제)로 준비 중이고, 스토어에 공개된 뒤 구매할 수 있습니다. 맞춤 광고를 위한 추적(ATT)은 쓰지 않습니다.</p>
</div>

<div class="faq">
  <h3>계정과 저장한 장소를 지우고 싶어요.</h3>
  <p>계정 삭제는 아래 <a href="#delete">3. 계정 삭제</a>를 봐 주세요. 계정과 함께 저장한 장소, 사진, 폴더, 공유 링크, 파티, 클릭 카운터가 지워지고 되돌릴 수 없습니다.</p>
</div>

<div class="faq">
  <h3>저장한 곳을 백업하거나 다른 사람에게 보내고 싶어요.</h3>
  <p>"내 지도 공유하기"로 공유 링크를 만들면 목록을 그대로 보낼 수 있습니다. 받는 사람은 링크를 열고 <strong>통째로 내 지도에 담기</strong>를 누르면 자기 지도로 복사됩니다. 링크는 언제든 폐기할 수 있습니다.</p>
</div>

<div class="faq">
  <h3>어떤 기기에서 쓸 수 있나요?</h3>
  <p>iOS(iPhone)와 Android(갤럭시 등) 앱을 제공합니다. 공유 시트로 저장하는 기능은 앱을 설치한 뒤 홈 화면의 공유 목록에서 {SITE_NAME}을 선택하면 됩니다.</p>
</div>

<div class="faq">
  <h3>요금이 있나요?</h3>
  <p>기본 기능은 무료입니다. 광고 제거는 {price} 1회 결제(평생 적용)로 준비 중이며, 스토어에 공개된 뒤 구매할 수 있습니다.</p>
</div>

<div class="faq">
  <h3>길찾기·예약 링크는 어떻게 열리나요?</h3>
  <p>카카오맵·네이버지도 앱이 설치되어 있으면 앱으로, 없으면 웹 지도로 열립니다. 예약 링크에는 <strong>제휴</strong> 라벨이 붙고 예약과 가격은 해당 서비스가 처리합니다.</p>
</div>

<div class="faq">
  <h3>메뉴와 가격은 어디서 가져오나요?</h3>
  <p>매장 사진·메뉴와 가격은 <a href="https://m.place.naver.com/">네이버 플레이스</a>에서 확인한 정보를 씁니다. 착한가격업소 메뉴는 <a href="https://www.data.go.kr/data/15172358/fileData.do">행정안전부 공개 자료</a>에서 가져옵니다.</p>
</div>

<h2 id="delete">3. 계정 삭제</h2>
<ul>
  <li>앱의 <strong>계정 삭제</strong> 메뉴에서 시작하면 계정과 저장한 장소·공유 링크가 즉시 지워집니다(메뉴가 없는 빌드는 아래 방법).</li>
  <li>앱을 쓰기 어려우면 로그인 토큰과 함께 <code>{ACCOUNT_DELETE_ENDPOINT}</code>를 호출해 삭제할 수 있습니다.</li>
  <li>이메일로 요청해도 됩니다. <a href="mailto:{CONTACT_EMAIL}">{CONTACT_EMAIL}</a>로 로그인에 쓴 이메일을 적어 보내면 확인 후 영업일 기준 3일 이내에 처리합니다.</li>
</ul>

<h2>4. 문의처</h2>
<p>이메일: <a href="mailto:{CONTACT_EMAIL}">{CONTACT_EMAIL}</a><br />
보통 영업일 기준 2일 안에 답장합니다. 아래 내용을 함께 적어 주시면 더 빠르게 도와드릴 수 있습니다.</p>
<ul>
  <li>쓰고 있는 기기와 OS(iOS·Android)</li>
  <li>문제가 생긴 화면과, 눌렀던 순서</li>
  <li>저장하려던 링크(공개 게시물이면)</li>
</ul>

<h2>5. 관련 문서</h2>
<ul>
  <li><a href="{privacy_url}">개인정보 처리방침</a> — 수집 항목, 위치 정보, 삭제 방법</li>
  <li><a href="{terms_url}">서비스 이용약관</a> — 무료 기능, 광고 제거 결제, 제휴 링크</li>
</ul>
"""
    return _layout(
        base_url,
        title=PAGE_TITLES["support"],
        description=f"{SITE_NAME} 고객 지원 — 이용 방법, 자주 묻는 질문, 계정 삭제, 문의처.",
        active="support",
        body=body,
    )
