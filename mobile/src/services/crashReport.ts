/**
 * 진단용 오류 기록 — 앱이 **죽지 않고** 오류 내용을 화면과 기기에 남긴다.
 *
 * 왜 필요한가
 * - 2026-12-08 TestFlight `0.2.0 (1200)` 이 시작 1.3초 만에 SIGABRT 로 죽었는데,
 *   애플이 준 로그에는 expo-updates 의 `ErrorRecovery.crash()` 스택만 남고 **진짜 예외
 *   메시지·JS 스택이 없었다**(expo-updates 가 예외를 자기가 만든 NSException 으로 감싸
 *   일부러 앱을 죽이는 구조라서). 원인을 한 줄도 볼 수 없었다.
 * - 그래서 최상위 `ErrorBoundary`(화면 그리기 오류)와 `ErrorUtils.setGlobalHandler`
 *   (전역 예외)에서 이 기록을 만들어 ① 기기(AsyncStorage)에 저장하고 ② 흰 화면에
 *   전문·복사 버튼으로 띄운다. 다음 실행에서도 남아 있는 기록을 보여 준다.
 *
 * 이 파일은 기기 API 를 직접 부르지 않는다(저장·로드는 `crashLogNative.ts`).
 * 그래야 node 단위 테스트에서 그대로 돌릴 수 있다.
 */

export type CrashKind = 'render' | 'global';

export interface CrashReport {
  /** 기록을 구분하는 짧은 id(같은 오류를 여러 번 띄울 때 화면이 헷갈리지 않게). */
  id: string;
  /** 기록 시각(ISO 8601, 기기 시간). */
  at: string;
  kind: CrashKind;
  /** 앱을 죽일 수 있는 오류였는가. */
  fatal: boolean;
  /** 한 줄 요약(오류 메시지). */
  message: string;
  /** JS 스택(없으면 null). */
  stack: string | null;
  /** React 컴포넌트 스택(렌더 오류일 때만). */
  componentStack: string | null;
  /** 화면에 함께 남기는 실행 정보 — 어느 빌드에서 났는지 알아야 고칠 수 있다. */
  appVersion: string | null;
  build: string | null;
  platform: string | null;
}

export interface CrashInput {
  kind: CrashKind;
  fatal: boolean;
  error: unknown;
  componentStack?: string | null;
  appVersion?: string | null;
  build?: string | null;
  platform?: string | null;
  /** 테스트용 고정 시각·id. */
  now?: Date;
  id?: string;
}

/** 화면·저장본에 담는 글자 상한(스택이 수천 줄인 경우를 막는다). */
const MAX_TEXT = 20_000;
const MAX_MESSAGE = 2_000;

/** 던져진 값(Error·문자열·객체 무엇이든)에서 메시지와 스택을 뽑는다. */
export function describeThrown(error: unknown): { message: string; stack: string | null } {
  if (error instanceof Error) {
    return {
      message: (error.message || error.name || '알 수 없는 오류').slice(0, MAX_MESSAGE),
      stack: error.stack ? error.stack.slice(0, MAX_TEXT) : null,
    };
  }
  if (typeof error === 'string') return { message: error.slice(0, MAX_MESSAGE) || '알 수 없는 오류', stack: null };
  if (error && typeof error === 'object') {
    const record = error as { message?: unknown; stack?: unknown };
    const stack = typeof record.stack === 'string' ? record.stack.slice(0, MAX_TEXT) : null;
    if (typeof record.message === 'string' && record.message) {
      return { message: record.message.slice(0, MAX_MESSAGE), stack };
    }
    try {
      return { message: JSON.stringify(error).slice(0, MAX_MESSAGE), stack };
    } catch {
      // 순환 참조 등 — 문자열로 만들 수 없으면 타입 이름만 남긴다.
      return { message: Object.prototype.toString.call(error), stack };
    }
  }
  return { message: String(error).slice(0, MAX_MESSAGE), stack: null };
}

function makeId(now: Date): string {
  const stamp = now.toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);
  return `${stamp}-${Math.random().toString(36).slice(2, 6)}`;
}

export function createCrashReport(input: CrashInput): CrashReport {
  const now = input.now ?? new Date();
  const described = describeThrown(input.error);
  return {
    id: input.id ?? makeId(now),
    at: now.toISOString(),
    kind: input.kind,
    fatal: input.fatal,
    message: described.message,
    stack: described.stack,
    componentStack: input.componentStack ? input.componentStack.slice(0, MAX_TEXT) : null,
    appVersion: input.appVersion ?? null,
    build: input.build ?? null,
    platform: input.platform ?? null,
  };
}

/** 화면에 그대로 보여 주고 '복사'로 넘기는 전문. */
export function formatCrashReport(report: CrashReport): string {
  const where = report.kind === 'render' ? '화면 그리기 오류' : '전역 오류';
  const lines = [
    `[땅콩 진단] ${where}${report.fatal ? ' (치명)' : ''}`,
    `시각: ${report.at}`,
    `앱: ${report.appVersion ?? '?'} (${report.build ?? '?'}) · ${report.platform ?? '?'} · id ${report.id}`,
    '',
    `오류: ${report.message}`,
  ];
  if (report.stack) lines.push('', '--- JS 스택 ---', report.stack);
  if (report.componentStack) lines.push('', '--- 컴포넌트 스택 ---', report.componentStack);
  return lines.join('\n');
}

/**
 * 지난 실행에서 기기에 남은 기록을 지금 화면에 띄울지.
 *
 * 2026-12-09: 1201 진단 빌드에서 남긴 기록(훅 개수 오류)을 고친 1202 에서 그대로 띄우면
 * "또 죽었다"로 오해하게 된다. 그래서 **지금 설치된 빌드에서 난 기록만** 띄운다.
 * (지금 빌드를 알 수 없으면 지우지 않고 보여 준다 — 진짜 크래시를 놓치지 않게.)
 */
export function isLeftoverFromCurrentBuild(report: Pick<CrashReport, 'build'>, currentBuild: string | null): boolean {
  if (!currentBuild) return true;
  return report.build === currentBuild;
}

/** 저장해 둔 문자열을 기록으로 되살린다. 모양이 깨졌으면 null(앱을 막지 않는다). */
export function parseCrashReport(raw: string | null | undefined): CrashReport | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const value = parsed as Partial<CrashReport>;
  if (typeof value.message !== 'string' || typeof value.at !== 'string') return null;
  const text = (input: unknown): string | null => (typeof input === 'string' ? input : null);
  return {
    id: text(value.id) ?? value.at,
    at: value.at,
    kind: value.kind === 'render' ? 'render' : 'global',
    fatal: Boolean(value.fatal),
    message: value.message,
    stack: text(value.stack),
    componentStack: text(value.componentStack),
    appVersion: text(value.appVersion),
    build: text(value.build),
    platform: text(value.platform),
  };
}

// ---------------------------------------------------------------------------
// 화면에 바로 알리는 자리(구독). 앱이 뜨기 전에 난 오류도 담아 두었다가
// 화면이 붙는 순간 보여 줄 수 있게 모듈 안에 마지막 기록을 들고 있는다.
// ---------------------------------------------------------------------------

let latest: CrashReport | null = null;
const listeners = new Set<() => void>();

export function publishCrash(report: CrashReport): void {
  latest = report;
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // 화면 쪽 문제로 기록이 사라지면 안 된다.
    }
  }
}

export function latestCrash(): CrashReport | null {
  return latest;
}

export function clearLatestCrash(): void {
  latest = null;
}

/** 화면이 오류 기록을 받아 가는 통로. 반환값은 구독 해제. */
export function subscribeCrash(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
