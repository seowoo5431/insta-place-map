/**
 * 앱 오류·크래시 감지기(Sentry) — DSN 이 있을 때만 조용히 보낸다(2026-12-17).
 *
 * 왜 이렇게 만들었나
 * - `@sentry/react-native` SDK 는 네이티브 모듈·prebuild·새 빌드가 필요하다. 지금은
 *   **운영 배포 없이 준비만** 하는 단계라, Sentry 가 공개한 **Envelope HTTP API** 에
 *   `fetch` 한 번으로 보내는 경량 방식을 쓴다. `EXPO_PUBLIC_SENTRY_DSN` 만 넣으면 바로 켜진다.
 * - DSN 이 없으면 **아무 것도 하지 않는다**(no-op). 테스트·로컬·심사 빌드에서 네트워크가
 *   나가지 않는다.
 * - 이미 앱에는 오류 화면·기기 저장(`services/crashReport`, `globalErrorHandler`)이 있다.
 *   이 파일은 그 기록을 **서버로도** 보내는 한 겹이다: 보내기 실패는 버리고 앱을 막지 않는다.
 *
 * 프라이버시
 * - 오류 종류와 번들 위치 번호만 진단에 쓴다. 원문, 파일 경로, 함수명, 화면 스택은 제외한다.
 *
 * 이 파일은 react-native 를 import 하지 않는다(node 단위 테스트에서 그대로 부른다).
 */

export interface SentryTarget {
  /** `https://<key>@o123.ingest.sentry.io/4505…` 에서 뽑은 수신 주소(`https://o123.ingest.sentry.io`). */
  origin: string;
  /** DSN 사용자 부분(공개 키). */
  key: string;
  /** 프로젝트 id(DSN 경로). */
  projectId: string;
}

export interface ErrorContext {
  kind?: 'render' | 'global' | 'manual';
  fatal?: boolean;
  componentStack?: string | null;
  appVersion?: string | null;
  build?: string | null;
  platform?: string | null;
}

type FetchLike = (url: string, init: Record<string, unknown>) => unknown;

/** 앱을 한 번 뜰 때 보내는 오류 상한(오류 폭주로 네트워크·요금을 쓰지 않게). */
const MAX_EVENTS_PER_RUN = 20;
const MAX_MESSAGE = 2_000;
const MAX_STACK = 20_000;
const MAX_FRAMES = 60;

let sent = 0;

export function sentryDsn(): string | null {
  try {
    // Expo(Metro)는 `process.env.EXPO_PUBLIC_…` 를 빌드 때 글자로 바꿔 넣는다.
    // 이름을 변수로 돌려 읽으면(동적 접근) 치환이 안 되므로 그대로 쓴다.
    const value = process.env.EXPO_PUBLIC_SENTRY_DSN;
    return typeof value === 'string' && value.trim() ? value.trim() : null;
  } catch {
    return null;
  }
}

/** DSN 문자열 → 전송에 필요한 주소·키·프로젝트 id. 형식이 틀리면 `null`. */
export function parseSentryDsn(dsn: string | null | undefined): SentryTarget | null {
  const text = (dsn ?? '').trim();
  if (!text) return null;
  try {
    const url = new URL(text);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    const key = decodeURIComponent(url.username || '');
    // DSN 경로의 **마지막 칸**이 프로젝트 id 다(`/4505` 또는 자체 호스팅 `/sentry/4505`).
    const segments = url.pathname.replace(/^\/+/, '').replace(/\/+$/, '').split('/');
    const projectId = segments[segments.length - 1] ?? '';
    const prefix = segments.length > 1 ? `/${segments.slice(0, -1).join('/')}` : '';
    if (!key || !projectId || !url.host) return null;
    return { origin: `${url.protocol}//${url.host}${prefix}`, key, projectId };
  } catch {
    return null;
  }
}

export function isErrorMonitoringEnabled(dsn: string | null = sentryDsn()): boolean {
  return parseSentryDsn(dsn) !== null;
}

/** 던져진 값(Error·문자열·객체)에서 메시지와 스택을 꺼낸다. 앱의 진단 기록과 같은 규칙. */
export function describeThrown(error: unknown): { type: string; message: string; stack: string | null } {
  if (error instanceof Error) {
    return {
      type: (error.name || 'Error').slice(0, 60),
      message: (error.message || error.name || '알 수 없는 오류').slice(0, MAX_MESSAGE),
      stack: error.stack ? error.stack.slice(0, MAX_STACK) : null,
    };
  }
  if (typeof error === 'string') {
    return { type: 'Error', message: error.slice(0, MAX_MESSAGE) || '알 수 없는 오류', stack: null };
  }
  if (error && typeof error === 'object') {
    const record = error as { message?: unknown; stack?: unknown; name?: unknown };
    const stack = typeof record.stack === 'string' ? record.stack.slice(0, MAX_STACK) : null;
    if (typeof record.message === 'string' && record.message) {
      return {
        type: typeof record.name === 'string' && record.name ? record.name.slice(0, 60) : 'Error',
        message: record.message.slice(0, MAX_MESSAGE),
        stack,
      };
    }
    try {
      return { type: 'Error', message: JSON.stringify(error).slice(0, MAX_MESSAGE), stack };
    } catch {
      return { type: 'Error', message: Object.prototype.toString.call(error), stack };
    }
  }
  return { type: 'Error', message: String(error).slice(0, MAX_MESSAGE), stack: null };
}

interface StackFrame {
  filename: string;
  function: string;
  lineno: number;
  colno: number;
}

/**
 * JS 스택 문자열 → Sentry 프레임(오래된 것부터).
 *
 * Hermes/JSC 모두 `at fn (file:line:col)` 또는 `at file:line:col` 모양이다.
 * 줄 번호를 못 읽는 줄(첫 줄 메시지 등)은 건너뛴다.
 */
export function parseStackFrames(stack: string | null): StackFrame[] {
  if (!stack) return [];
  const frames: StackFrame[] = [];
  for (const rawLine of stack.split('\n')) {
    const line = rawLine.trim();
    if (!line.startsWith('at ')) continue;
    const body = line.slice(3).trim();
    // `at fn (file:line:col)` 와 `at file:line:col` 두 모양만 받는다.
    const named = body.match(/^(.*?)\s+\((.+?):(\d+):(\d+)\)$/);
    const bare = named ? null : body.match(/^(.+?):(\d+):(\d+)$/);
    const match = named ?? bare;
    if (!match) continue;
    const fn = named ? (match[1] ?? '') : '';
    const filename = (named ? match[2] : match[1]) ?? '';
    const lineno = Number.parseInt((named ? match[3] : match[2]) ?? '', 10);
    const colno = Number.parseInt((named ? match[4] : match[3]) ?? '', 10);
    if (!filename || !Number.isFinite(lineno)) continue;
    frames.push({
      filename: filename.slice(0, 400),
      function: fn.slice(0, 200) || '<anonymous>',
      lineno,
      colno: Number.isFinite(colno) ? colno : 0,
    });
    if (frames.length >= MAX_FRAMES) break;
  }
  // JS 스택은 최신 호출이 위에 있다 → Sentry 는 오래된 것이 앞이다.
  return frames.reverse();
}

function randomEventId(): string {
  let id = '';
  for (let index = 0; index < 32; index += 1) {
    id += Math.floor(Math.random() * 16).toString(16);
  }
  return id;
}

/** Sentry 이벤트 본문(Envelope 의 마지막 줄). */
export function buildErrorEvent(error: unknown, context: ErrorContext = {}, at: Date = new Date()): Record<string, unknown> {
  const known = new Set(['TypeError', 'RangeError', 'ReferenceError', 'SyntaxError', 'URIError', 'EvalError']);
  let type = 'Error';
  let frames: StackFrame[] = [];
  try {
    if (error instanceof Error) {
      const name = error.name;
      if (known.has(name)) type = name;
      const stack = error.stack;
      if (typeof stack === 'string') {
        frames = parseStackFrames(stack.slice(0, MAX_STACK))
          .filter(({ lineno, colno }) => Number.isSafeInteger(lineno) && Number.isSafeInteger(colno))
          .map(({ lineno, colno }) => ({ filename: 'bundle.js', function: 'anonymous', lineno, colno }));
      }
    }
  } catch {
    // 오류 객체의 접근자가 예외를 던져도 앱의 오류 처리를 계속한다.
  }
  const tags: Record<string, string> = {
    'crash.kind': context.kind === 'render' || context.kind === 'global' ? context.kind : 'manual',
    fatal: context.fatal ? 'true' : 'false',
  };
  if (context.platform === 'ios' || context.platform === 'android') tags.platform = context.platform;
  const version = (v?: string | null) => typeof v === 'string' && /^\d{1,10}(?:\.\d{1,10}){0,3}$/.test(v) ? v : null;
  const appVersion = version(context.appVersion);
  const build = version(context.build);
  return {
    event_id: randomEventId(),
    timestamp: at.toISOString(),
    platform: 'javascript',
    level: context.fatal === false ? 'warning' : 'error',
    logger: 'pinmap',
    release: appVersion ? `pinmap@${appVersion}${build ? `+${build}` : ''}` : undefined,
    environment: envName(),
    exception: {
      values: [
        {
          type,
          value: type,
          ...(frames.length ? { stacktrace: { frames } } : {}),
        },
      ],
    },
    tags,
  };
}

function envName(): string {
  try {
    const dev = (globalThis as { __DEV__?: boolean }).__DEV__;
    return dev ? 'development' : 'production';
  } catch {
    return 'production';
  }
}

/** Envelope 본문(머리줄 + 항목 머리줄 + 이벤트). 한 번의 POST 로 보낸다. */
export function buildEnvelope(target: SentryTarget, event: Record<string, unknown>, at: Date = new Date()): string {
  const header = JSON.stringify({ event_id: event.event_id, sent_at: at.toISOString() });
  const item = JSON.stringify({ type: 'event', content_type: 'application/json' });
  return `${header}\n${item}\n${JSON.stringify(event)}`;
}

export function envelopeUrl(target: SentryTarget): string {
  const query = `sentry_key=${encodeURIComponent(target.key)}&sentry_version=7&sentry_client=pinmap-mobile/1.0`;
  return `${target.origin}/api/${encodeURIComponent(target.projectId)}/envelope/?${query}`;
}

/**
 * 오류를 Sentry 로 보낸다. DSN 이 없거나 이미 상한을 넘었으면 `false`.
 *
 * 동기 반환값은 "보냈다"가 아니라 "보내기를 시작했다"이다(실패는 조용히 버린다).
 */
export function reportError(
  error: unknown,
  context: ErrorContext = {},
  options?: { fetchImpl?: FetchLike; dsn?: string | null; at?: Date },
): boolean {
  const target = parseSentryDsn(options?.dsn ?? sentryDsn());
  if (!target) return false;
  if (sent >= MAX_EVENTS_PER_RUN) return false;
  const caller =
    options?.fetchImpl ?? ((globalThis as { fetch?: FetchLike }).fetch as FetchLike | undefined);
  if (typeof caller !== 'function') return false;
  sent += 1;
  const at = options?.at ?? new Date();
  const event = buildErrorEvent(error, context, at);
  try {
    const request = caller(envelopeUrl(target), {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-sentry-envelope' },
      body: buildEnvelope(target, event, at),
    });
    if (request && typeof (request as Promise<unknown>).catch === 'function') {
      (request as Promise<unknown>).catch(() => undefined);
    }
    return true;
  } catch {
    return false;
  }
}

/** 앱 시작 때 한 번 — 지금 설정으로 켜졌는지 알려 준다(네트워크는 쓰지 않는다). */
export function initErrorMonitoring(): boolean {
  return isErrorMonitoringEnabled();
}

/** 테스트용: 보낸 개수 초기화. */
export function resetErrorMonitoringForTest(): void {
  sent = 0;
}
