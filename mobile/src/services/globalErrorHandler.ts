/**
 * 전역 예외를 잡는 자리 — 앱이 **죽기 전에** 오류를 남기고 화면에 띄운다.
 *
 * `index.ts` 에서 `registerRootComponent` **보다 먼저** 부른다. 첫 화면을 그리다 난
 * 오류까지 같은 자리에서 잡기 위해서다(React 의 ErrorBoundary 는 렌더 오류만 잡는다).
 *
 * 중요한 점
 * - RN 은 잡히지 않은 JS 예외를 이 전역 핸들러로 보낸다. 기본 핸들러는 네이티브에
 *   `RCTFatal` 로 넘겨 앱을 죽인다(그리고 expo-updates 가 켜져 있으면 그 예외를 자기가
 *   만든 NSException 으로 감싸 `SIGABRT` 로 바꿔 버려 메시지가 사라진다).
 * - 그래서 우리 핸들러는 **이전 핸들러로 넘기지 않는다**. 대신 기록을 저장·게시하고
 *   진단 화면을 띄운다. 개발 중(`__DEV__`)에는 빨간 오류창을 그대로 보려고 이전
 *   핸들러를 한 번 더 부른다.
 * - 네이티브(Objective-C/Swift)에서 직접 난 예외는 JS 로 오지 않아 여기서 잡을 수 없다.
 *   그 경우를 위해 `updates.enabled=false` 진단 빌드에서는 expo-updates 가 예외를 감싸지
 *   않아 애플 크래시 로그에 원래 메시지가 남는다.
 */
import { createCrashReport, publishCrash } from './crashReport';
import { saveCrashReport } from './crashLogNative';
import { readAppInfo } from './appInfo';
import { reportError } from './errorMonitoring';

type GlobalErrorHandler = (error: unknown, isFatal?: boolean) => void;

interface ErrorUtilsLike {
  getGlobalHandler?: () => GlobalErrorHandler | undefined;
  setGlobalHandler?: (handler: GlobalErrorHandler) => void;
}

let installed = false;

/** 앱 시작 때 한 번만 설치한다(여러 번 불러도 한 번만). */
export function installGlobalErrorHandler(): void {
  if (installed) return;
  const utils = (globalThis as { ErrorUtils?: ErrorUtilsLike }).ErrorUtils;
  if (!utils || typeof utils.setGlobalHandler !== 'function') return;
  installed = true;

  const previous = typeof utils.getGlobalHandler === 'function' ? utils.getGlobalHandler() : undefined;
  utils.setGlobalHandler((error, isFatal) => {
    const report = createCrashReport({
      kind: 'global',
      fatal: Boolean(isFatal),
      error,
      ...readAppInfo(),
    });
    publishCrash(report);
    void saveCrashReport(report);
    // 기기 기록과 함께 서버(Sentry, DSN 이 있을 때만)로도 보낸다.
    reportError(error, { kind: 'global', fatal: Boolean(isFatal), ...readAppInfo() });
    // 개발 중에는 원래처럼 빨간 오류창·콘솔 로그를 본다. 배포 빌드에서는 넘기지 않는다(죽지 않게).
    if (typeof __DEV__ !== 'undefined' && __DEV__ && previous) previous(error, isFatal);
  });
}
