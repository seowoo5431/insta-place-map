/**
 * 유저 행동 분석(PostHog) — 열쇠가 있을 때만 조용히 쏜다(2026-12-17).
 *
 * 왜 이렇게 만들었나
 * - SDK(`posthog-react-native`)를 넣으면 네이티브 모듈·prebuild·새 TestFlight 빌드가 필요하다.
 *   지금은 **운영 배포 없이 준비만** 하는 단계라, PostHog 의 공개 HTTP API(`/capture/`)에
 *   `fetch` 한 번으로 보내는 경량 방식을 쓴다. 열쇠만 넣으면 바로 동작한다.
 * - 열쇠가 없으면 **아무 것도 하지 않는다**(no-op). 테스트·로컬·심사 빌드에서 네트워크가
 *   나가지 않고, 앱 동작도 달라지지 않는다.
 * - 분석은 장식이라 실패해도 앱을 막지 않는다: 보내기 실패는 버리고(최대 20건까지만 대기),
 *   어떤 오류도 위로 던지지 않는다.
 *
 * 프라이버시
 * - 보내는 것은 **정해진 이벤트 이름과 짧은 속성**(문자/숫자/참/거짓)뿐이다.
 * - 장소 이름·주소·좌표·링크·검색어·메모는 절대 싣지 않는다(속성은 호출부가 정한 것만).
 * - 누구인지는 계정 id(또는 설치 때 만든 임의 문자열)만 쓴다. 이름·이메일은 쓰지 않는다.
 *
 * 이 파일은 react-native 를 import 하지 않는다(node 단위 테스트에서 그대로 부른다).
 */

/** 보내는 이벤트 이름. 퍼널 한 줄로 이어 보려고 이름을 한곳에 모아 둔다. */
export type AnalyticsEvent =
  | 'onboarding_completed'
  | 'onboarding_skipped'
  | 'login_guest'
  | 'login_apple'
  | 'login_kakao'
  | 'login_naver'
  | 'login_google'
  | 'extract_started'
  | 'extract_succeeded'
  | 'extract_failed'
  | 'place_saved'
  | 'folder_added'
  | 'route_created'
  | 'together_shared';

export interface AnalyticsConfig {
  /** `EXPO_PUBLIC_POSTHOG_KEY`(프로젝트 API 키). 비어 있으면 꺼진 상태다. */
  key: string | null;
  /** `EXPO_PUBLIC_POSTHOG_HOST`. 기본은 PostHog 미국 리전. */
  host: string;
}

export type AnalyticsValue = string | number | boolean;
export type AnalyticsProperties = Record<string, AnalyticsValue | null | undefined>;

type FetchLike = (url: string, init: Record<string, unknown>) => unknown;

const DEFAULT_HOST = 'https://us.i.posthog.com';
/** 속성 글자·개수 상한. 실수로 긴 글이 실려 나가지 않게 한다. */
const MAX_STRING = 120;
const MAX_KEYS = 12;
/** 보내지 못한 이벤트를 들고 있을 최대 개수(오프라인이 길어도 메모리를 먹지 않게). */
const MAX_QUEUE = 20;
/** `trackOnce` 가 같은 일을 두 번 세지 않게 기억하는 개수. */
const MAX_ONCE = 500;

/**
 * 빌드에 실린 공개 환경변수. Expo(Metro)는 `process.env.EXPO_PUBLIC_…` 를 **빌드 때 글자로**
 * 바꿔 넣기 때문에, 이름을 변수로 돌려 읽으면(동적 접근) 치환이 안 돼 실기기에서 늘 비어 있다.
 * 그래서 여기서는 이름을 그대로 써서 읽는다.
 */
function readKey(): string | null {
  try {
    const value = process.env.EXPO_PUBLIC_POSTHOG_KEY;
    return typeof value === 'string' && value.trim() ? value.trim() : null;
  } catch {
    return null;
  }
}

function readHost(): string | null {
  try {
    const value = process.env.EXPO_PUBLIC_POSTHOG_HOST;
    return typeof value === 'string' && value.trim() ? value.trim().replace(/\/+$/, '') : null;
  } catch {
    return null;
  }
}

/** 지금 빌드에 실린 분석 설정. 열쇠가 없으면 `key: null`(꺼짐). */
export function analyticsConfig(): AnalyticsConfig {
  return { key: readKey(), host: readHost() ?? DEFAULT_HOST };
}

export function isAnalyticsEnabled(config: AnalyticsConfig = analyticsConfig()): boolean {
  return Boolean(config?.key);
}

/** 임의의 설치 id(계정 id 가 없을 때만 쓴다). 개인정보가 아니다. */
function makeAnonymousId(): string {
  return `anon-${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
}

let distinctId = makeAnonymousId();
const pending: string[] = [];
const sentOnce = new Set<string>();

/** 로그인·로그아웃 때 부른다. 계정 id 가 없으면 임의의 설치 id 로 돌아간다. */
export function identify(userId: string | null | undefined): void {
  const value = (userId ?? '').trim();
  distinctId = value || makeAnonymousId();
}

export function currentDistinctId(): string {
  return distinctId;
}

/** 테스트용: 대기 중인 이벤트·기억을 비운다. */
export function resetAnalyticsForTest(): void {
  pending.length = 0;
  sentOnce.clear();
  distinctId = makeAnonymousId();
}

/**
 * 속성 다듬기 — 정해진 짧은 값만 남긴다.
 * 긴 글(주소·메모 등)은 잘라서라도 싣지 않고 버린다: 분석에 개인정보가 섞이지 않게.
 */
export function sanitizeProperties(properties?: AnalyticsProperties | null): Record<string, AnalyticsValue> {
  const clean: Record<string, AnalyticsValue> = {};
  if (!properties) return clean;
  let count = 0;
  for (const [rawKey, rawValue] of Object.entries(properties)) {
    if (count >= MAX_KEYS) break;
    const key = rawKey.trim().slice(0, 40);
    if (!key) continue;
    if (typeof rawValue === 'boolean' || typeof rawValue === 'number') {
      if (typeof rawValue === 'number' && !Number.isFinite(rawValue)) continue;
      clean[key] = rawValue;
      count += 1;
      continue;
    }
    if (typeof rawValue === 'string') {
      const text = rawValue.trim();
      if (!text || text.length > MAX_STRING) continue;
      clean[key] = text;
      count += 1;
    }
  }
  return clean;
}

/** PostHog `/capture/` 본문. 보낼 수 없는 설정이면 `null`. */
export function buildCaptureBody(
  config: AnalyticsConfig,
  event: AnalyticsEvent,
  properties: AnalyticsProperties | undefined,
  at: Date,
  who: string = distinctId,
): Record<string, unknown> | null {
  if (!isAnalyticsEnabled(config) || !event) return null;
  return {
    api_key: config.key,
    event,
    properties: {
      distinct_id: who,
      ...sanitizeProperties(properties),
      // 어느 앱이 보냈는지 PostHog 화면에서 구분되게(공개 값).
      $lib: 'pinmap-mobile',
    },
    timestamp: at.toISOString(),
  };
}

function fetchImplFrom(options?: { fetchImpl?: FetchLike }): FetchLike | null {
  const injected = options?.fetchImpl;
  if (injected) return injected;
  const caller = (globalThis as { fetch?: FetchLike }).fetch;
  return typeof caller === 'function' ? caller : null;
}

/** 대기 중인 본문을 차례로 보낸다(실패는 버린다 — 분석은 앱을 막지 않는다). */
function flush(config: AnalyticsConfig, options?: { fetchImpl?: FetchLike }): void {
  const caller = fetchImplFrom(options);
  if (!caller) return;
  while (pending.length > 0) {
    const body = pending.shift();
    if (!body) continue;
    try {
      const request = caller(`${config.host}/capture/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
      });
      if (request && typeof (request as Promise<unknown>).catch === 'function') {
        (request as Promise<unknown>).catch(() => undefined);
      }
    } catch {
      // 보내지 못해도 그만이다.
    }
  }
}

/**
 * 이벤트 하나를 보낸다. 열쇠가 없으면 아무 일도 하지 않는다.
 *
 * `options` 는 테스트용(가짜 fetch·고정 시각·설정)이며 앱 코드는 비워 둔다.
 */
export function track(
  event: AnalyticsEvent,
  properties?: AnalyticsProperties,
  options?: { fetchImpl?: FetchLike; config?: AnalyticsConfig; at?: Date },
): void {
  const config = options?.config ?? analyticsConfig();
  const body = buildCaptureBody(config, event, properties, options?.at ?? new Date());
  if (!body) return;
  pending.push(JSON.stringify(body));
  while (pending.length > MAX_QUEUE) pending.shift();
  flush(config, options);
}

/**
 * 같은 일을 한 번만 센다(폴링 응답이 여러 번 와도 추출 성공·실패가 부풀지 않게).
 * `key` 는 같은 일을 가리키는 짧은 문자열이다(예: `extract-ok:<job id>`).
 */
export function trackOnce(
  key: string,
  event: AnalyticsEvent,
  properties?: AnalyticsProperties,
  options?: { fetchImpl?: FetchLike; config?: AnalyticsConfig; at?: Date },
): void {
  if (!key || sentOnce.has(key)) return;
  sentOnce.add(key);
  if (sentOnce.size > MAX_ONCE) {
    const oldest = sentOnce.values().next().value;
    if (typeof oldest === 'string') sentOnce.delete(oldest);
  }
  track(event, properties, options);
}
