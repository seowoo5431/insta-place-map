/**
 * 위젯·퀵캡처 딥링크(#52).
 *
 * 홈 화면 위젯(또는 잠금화면 위젯)을 누르면 앱이 열리며 바로 '담기'로 이어져야 한다.
 * 네이티브 위젯은 아직 빌드에 없으므로, 지금은 딥링크 규칙만 확정해 둔다(위젯이 생기면 같은 주소를 쓴다).
 *
 * - `pinmap://add` — 링크를 붙여 담기(기본).
 * - `pinmap://capture` — 스크린샷 여러 장을 한 번에 담기.
 * - 웹 유니버설 링크 `/add`, `/capture` 도 같은 뜻.
 * - `?text=`(또는 `?url=`)로 링크·문장을 함께 넘길 수 있다(위젯이 복사해 둔 링크).
 */

export type QuickCaptureKind = 'link' | 'capture';

export interface QuickCaptureDeepLink {
  kind: QuickCaptureKind;
  /** 위젯이 함께 넘긴 링크·문장(없으면 null). */
  text: string | null;
}

const MAX_TEXT = 4000;

function readPayload(value: string): string | null {
  const match = /[?&](?:text|url)=([^&#]+)/i.exec(value);
  if (!match || !match[1]) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(match[1]);
  } catch {
    decoded = match[1];
  }
  const text = decoded.trim();
  return text ? text.slice(0, MAX_TEXT) : null;
}

/** 위젯이 여는 주소. 지금은 앱 스킴을 쓴다. */
export function buildQuickCaptureDeepLink(kind: QuickCaptureKind = 'link', text?: string | null): string {
  const base = kind === 'capture' ? 'pinmap://capture' : 'pinmap://add';
  const value = (text ?? '').trim();
  return value ? `${base}?text=${encodeURIComponent(value.slice(0, MAX_TEXT))}` : base;
}

export function parseQuickCaptureDeepLink(raw: string | null | undefined): QuickCaptureDeepLink | null {
  const value = (raw ?? '').trim();
  if (!value) return null;
  const appMatch = /^pinmap:\/{0,3}(add|capture)(?:[/?#]|$)/i.exec(value);
  if (appMatch) {
    const kind = appMatch[1]?.toLowerCase() === 'capture' ? 'capture' : 'link';
    return { kind, text: readPayload(value) };
  }
  const webMatch = /^https?:\/\/[^/?#]+\/(add|capture)(?:[/?#]|$)/i.exec(value);
  if (webMatch) {
    const kind = webMatch[1]?.toLowerCase() === 'capture' ? 'capture' : 'link';
    return { kind, text: readPayload(value) };
  }
  return null;
}

/** 안내 문구(딥링크를 처리한 뒤 화면에 띄우지 않고 조용히 연다 — 위젯은 이미 사용자의 의도다). */
export function quickCaptureLabel(kind: QuickCaptureKind): string {
  return kind === 'capture' ? '캡처로 담기' : '담기';
}
