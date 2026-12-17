"""공유·초대 웹의 '관심 클릭'과 ref 유입 계측 (D-1·D-7, 2026-12-18).

앱이 아직 출시 전이라 공유 링크를 받은 사람이 할 수 있는 일이 '앱에서 열기'(딥링크)뿐이었다.
출시 전에는 **출시 알림 신청(관심 클릭)** 으로 바꾸고, 스토어 주소가 생기면 같은 버튼이
설치 링크가 된다(`PINMAP_APP_STORE_URL`).

원칙
- **개인정보를 받지 않는다.** 이메일·전화번호·계정을 묻지 않고, 누가 눌렀는지가 아니라
  몇 번 눌렸는지만 센다. 그래서 개인정보 처리방침에 새 수집 항목이 생기지 않는다.
- ref id는 공유물을 가리키는 짧은 문자열이다(`m-<slug>`, `p-<slug>`, `f-<code>`, `party-<code>`).
  링크에 `?ref=`로 붙어 다니고, 앱 첫 실행 계측(다음 빌드)이 같은 id를 보내면
  웹 유입 → 설치를 한 줄로 이어 볼 수 있다.
- 상단 브랜드 줄(`땅콩 · 저장한 곳을 같이 가는 계획으로`)을 모든 공유·초대 웹에 같은 모양으로 둔다.
"""

from __future__ import annotations

import html
import json
import os
import re

SITE_NAME = "땅콩"
#: 공유·초대 웹 상단에 고정하는 한 줄 가치(D-7). 문구는 구름이(이곤듀) 2차 결정 그대로다.
SITE_VALUE_LINE = "땅콩 · 저장한 곳을 같이 가는 계획으로"

#: 웹 버튼이 보낼 수 있는 이벤트. `interest`=출시 알림 신청, `install_click`=설치 링크 클릭.
WEB_KINDS = ("interest", "install_click")
#: 앱이 첫 실행 때 보낼 이벤트(다음 빌드에서 연결). 지금은 엔드포인트만 열어 둔다.
APP_KINDS = ("app_open",)
EVENT_KINDS = WEB_KINDS + APP_KINDS

#: 공유물 종류. `m`=공유 지도/코스, `p`=장소 1곳, `f`=폴더, `party`=파티 초대.
TARGET_KINDS = ("m", "p", "f", "party")

APP_STORE_ENV = "PINMAP_APP_STORE_URL"

_SAFE = re.compile(r"^[A-Za-z0-9:_-]{1,64}$")


def target_for(kind: str, key: str) -> str:
    """`('m', 'ab12')` → `'m:ab12'`. 모르는 종류이거나 키가 이상하면 빈 문자열."""
    clean_kind = (kind or "").strip().lower()
    clean_key = (key or "").strip()
    if clean_kind not in TARGET_KINDS or not clean_key:
        return ""
    target = f"{clean_kind}:{clean_key}"
    return target if _SAFE.match(target) else ""


def normalize_target(value: str | None) -> str:
    """요청으로 온 target을 `종류:키` 꼴로 맞춘다. 비었거나 이상하면 `'web'`으로 센다."""
    text = (value or "").strip()
    if _SAFE.match(text) and ":" in text and text.split(":", 1)[0] in TARGET_KINDS:
        return text
    return "web"


def normalize_ref(value: str | None) -> str:
    """ref id는 짧은 문자열만 받는다(링크에 실려 다니므로 자유 입력을 그대로 저장하지 않는다)."""
    text = (value or "").strip()
    return text if _SAFE.match(text) else ""


def ref_for(target: str) -> str:
    """target에서 기본 ref를 만든다(`m:ab12` → `m-ab12`). 링크에 ref가 없어도 항상 하나는 남는다.

    공유물이 아닌 target(`web`·`app`)에는 ref를 만들지 않는다(의미 없는 id를 쌓지 않게).
    """
    kind = target.split(":", 1)[0] if ":" in (target or "") else ""
    if kind not in TARGET_KINDS:
        return ""
    ref = target.replace(":", "-")
    return ref if _SAFE.match(ref) else ""


def with_ref(url: str, ref: str) -> str:
    """URL 뒤에 `ref`를 붙인다(이미 쿼리가 있으면 `&`)."""
    if not ref:
        return url
    joiner = "&" if "?" in url else "?"
    return f"{url}{joiner}ref={ref}"


def query_ref(ref: str) -> str:
    """딥링크에 붙일 `?ref=…`(없으면 빈 문자열). 앱은 모르는 쿼리를 그대로 무시한다."""
    return f"?ref={ref}" if ref else ""


def app_store_url() -> str:
    """출시 뒤 스토어 주소. 없으면 빈 문자열 — 그동안 버튼은 '출시 알림 신청'이다."""
    value = (os.getenv(APP_STORE_ENV) or "").strip()
    return value if value.startswith("https://") else ""


# --------------------------------------------------------------------------- #
# 화면 조각
# --------------------------------------------------------------------------- #
_BRAND_STYLE = (
    "display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:4px 2px 14px;"
    "font-family:-apple-system,BlinkMacSystemFont,'Apple SD Gothic Neo','Pretendard',sans-serif;"
)
_BRAND_TITLE_STYLE = "font-weight:800;font-size:17px;letter-spacing:-0.02em;color:#17181C;"
_BRAND_VALUE_STYLE = "font-size:12.5px;font-weight:600;color:#858B94;letter-spacing:-0.01em;"
_CHIP_STYLE = (
    "margin-left:auto;font-size:11.5px;font-weight:700;color:#B4692A;background:#FFF4E8;"
    "border-radius:999px;padding:5px 10px;white-space:nowrap;"
)


def render_brand_header(icon_url: str, *, chip: str = "") -> str:
    """상단 고정 줄: 아이콘 + `땅콩 · 저장한 곳을 같이 가는 계획으로` (+ 선택 칩).

    페이지마다 CSS가 달라서, 이 줄만은 인라인 스타일로 같은 모양을 유지한다.
    """
    chip_html = f'<span style="{_CHIP_STYLE}">{html.escape(chip)}</span>' if chip else ""
    icon = (
        f'<img src="{html.escape(icon_url)}" alt="" width="28" height="28" '
        'style="width:28px;height:28px;border-radius:9px;display:block;" />'
        if icon_url
        else ""
    )
    return (
        f'<div class="tt-brand" style="{_BRAND_STYLE}">{icon}'
        f'<span style="{_BRAND_TITLE_STYLE}">{SITE_NAME}</span>'
        f'<span style="{_BRAND_VALUE_STYLE}">· 저장한 곳을 같이 가는 계획으로</span>'
        f"{chip_html}</div>"
    )


_CTA_STYLE = (
    "display:inline-flex;align-items:center;justify-content:center;gap:7px;width:100%;"
    "border:1px solid #EAECEF;border-radius:14px;background:#FFFDFA;color:#8A5A22;"
    "padding:12px 14px;font-family:inherit;font-size:13.5px;font-weight:800;"
    "text-decoration:none;cursor:pointer;letter-spacing:-0.01em;"
)
_CTA_HINT_STYLE = (
    "margin:7px 0 0;text-align:center;font-size:11.5px;line-height:1.5;color:#858B94;"
    "font-family:-apple-system,BlinkMacSystemFont,'Apple SD Gothic Neo','Pretendard',sans-serif;"
)
_CTA_DONE_STYLE = _CTA_STYLE.replace("background:#FFFDFA", "background:#FFF4E8").replace(
    "color:#8A5A22", "color:#B4692A"
)


def render_interest_cta(target: str, ref: str, *, store_url: str | None = None) -> str:
    """공유·초대 웹의 '출시 알림 신청(관심 클릭)' / 설치 버튼.

    - 스토어 주소가 없으면(출시 전) 관심 클릭을 세는 버튼(`interest`).
    - 주소가 생기면 같은 자리가 설치 링크(`install_click`)가 된다.
    """
    store = app_store_url() if store_url is None else store_url
    safe_target = html.escape(normalize_target(target))
    safe_ref = html.escape(normalize_ref(ref) or ref_for(safe_target))
    if store:
        href = html.escape(with_ref(store, safe_ref))
        control = (
            f'<a class="tt-interest-btn" data-kind="install_click" href="{href}" '
            f'rel="noopener" style="{_CTA_STYLE}">🥜 땅콩 설치하기</a>'
        )
        hint = "앱스토어에서 땅콩을 설치하면 이 지도를 그대로 담을 수 있어요"
    else:
        control = (
            f'<button type="button" class="tt-interest-btn" data-kind="interest" '
            f'style="{_CTA_STYLE}">🥜 출시 알림 신청</button>'
        )
        hint = (
            "앱은 지금 출시 준비 중이에요 · 이 브라우저에만 기억해 두고 알려 드릴게요 "
            "(이메일은 받지 않아요)"
        )
    return (
        f'<div class="tt-interest" data-target="{safe_target}" data-ref="{safe_ref}">'
        f"{control}"
        f'<p class="tt-interest-hint" style="{_CTA_HINT_STYLE}">{hint}</p>'
        "</div>"
    )


def interest_script() -> str:
    """관심 버튼 하나를 처리하는 스크립트. 페이지마다 한 번만 넣는다.

    - 누르면 `/api/share/interest`로 `{kind, target, ref}`만 보낸다(개인정보 없음).
    - 같은 브라우저에서 같은 날 두 번 세지 않는다(새로고침으로 숫자가 부풀지 않게).
    - 실패해도 페이지는 그대로 쓴다.
    """
    return """<script>
  (function () {
    var box = document.querySelector('.tt-interest');
    if (!box) return;
    var button = box.querySelector('.tt-interest-btn');
    if (!button) return;
    var kind = button.getAttribute('data-kind') || 'interest';
    var body = {
      kind: kind,
      target: button.getAttribute('data-target') || box.getAttribute('data-target') || '',
      ref: button.getAttribute('data-ref') || box.getAttribute('data-ref') || ''
    };
    var doneKey = 'ttangkong.interest.' + body.target + '.' + new Date().toISOString().slice(0, 10);
    var remembered = null;
    try { remembered = window.localStorage.getItem(doneKey); } catch (error) { remembered = null; }

    function markDone() {
      if (kind === 'install_click') return;
      button.textContent = '관심 표시 완료 ✓';
      button.style.background = '#FFF4E8';
      button.style.borderColor = '#FFE3C4';
      button.style.color = '#B4692A';
      var hint = box.querySelector('.tt-interest-hint');
      if (hint) hint.textContent = '출시되면 이 브라우저에서 바로 설치할 수 있게 해 둘게요';
    }

    function remember() {
      try { window.localStorage.setItem(doneKey, '1'); } catch (error) { /* 저장 못 해도 보낸다 */ }
    }

    if (remembered) markDone();

    button.addEventListener('click', function () {
      if (kind === 'install_click') {
        remember();
        // 설치는 링크가 그대로 연다. 숫자만 남기고 페이지를 막지 않는다.
        try {
          if (navigator.sendBeacon) {
            navigator.sendBeacon('/api/share/interest',
              new Blob([JSON.stringify(body)], { type: 'application/json' }));
            return;
          }
        } catch (error) { /* 아래 fetch로 한 번 더 시도한다 */ }
        fetch('/api/share/interest', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify(body),
          keepalive: true
        }).catch(function () { /* 세지 못해도 이동은 한다 */ });
        return;
      }
      if (button.disabled) return;
      button.disabled = true;
      markDone();
      if (remembered) return;
      remember();
      fetch('/api/share/interest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body)
      }).catch(function () { /* 세지 못해도 화면은 완료로 둔다 */ });
    });
  })();
</script>"""


def _js(value: str) -> str:
    return json.dumps(value, ensure_ascii=False).replace("<", "\\u003c")
