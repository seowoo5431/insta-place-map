/**
 * 최상위 오류 경계 — 첫 화면(지도)을 그리다 예외가 나도 앱이 죽지 않게 한다.
 *
 * React 의 오류 경계는 **렌더·생명주기** 오류만 잡는다. 이벤트·타이머에서 난 예외는
 * `ErrorUtils.setGlobalHandler`(services/globalErrorHandler.ts)가 잡는다. 둘 다 같은
 * 진단 기록(crashReport)을 남기므로 화면 모양도 같다.
 *
 * '닫고 계속 쓰기'를 누르면 자식을 다시 그린다. 같은 오류가 또 나면 화면이 다시 뜬다
 * (조용히 삼키지 않는다 — 원인을 고쳐야 사라진다).
 */
import { Component, type ErrorInfo, type ReactNode } from 'react';

import { CrashScreen } from './CrashScreen';
import { clearLatestCrash, createCrashReport, publishCrash, type CrashReport } from '../services/crashReport';
import { clearCrashReport, saveCrashReport } from '../services/crashLogNative';
import { readAppInfo } from '../services/appInfo';
import { reportError } from '../services/errorMonitoring';

interface AppErrorBoundaryProps {
  children: ReactNode;
}

interface AppErrorBoundaryState {
  report: CrashReport | null;
}

export class AppErrorBoundary extends Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
  override state: AppErrorBoundaryState = { report: null };

  /**
   * 렌더가 실패한 **그 순간** 기록을 만들어 화면 상태로 삼는다.
   * (여기서 상태를 만들지 않으면 자식을 다시 그리며 같은 오류를 반복한다.)
   */
  static getDerivedStateFromError(error: unknown): Partial<AppErrorBoundaryState> {
    return {
      report: createCrashReport({ kind: 'render', fatal: true, error, ...readAppInfo() }),
    };
  }

  /** 컴포넌트 스택까지 붙여 저장·게시한다(이 시점에는 상태 기록이 이미 있다). */
  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    const base = this.state.report ?? createCrashReport({ kind: 'render', fatal: true, error, ...readAppInfo() });
    const report: CrashReport = {
      ...base,
      componentStack: info.componentStack ? info.componentStack.slice(0, 20_000) : null,
    };
    this.setState({ report });
    publishCrash(report);
    void saveCrashReport(report);
    // 기기(AsyncStorage) 기록과 함께 서버(Sentry, DSN 이 있을 때만)로도 보낸다.
    reportError(error, { kind: 'render', fatal: true, componentStack: report.componentStack, ...readAppInfo() });
  }

  override render(): ReactNode {
    const { report } = this.state;
    if (report) {
      return (
        <CrashScreen
          report={report}
          onClose={() => {
            // 닫으면 기록도 지운다 — 다음 실행에서 '지난 실행 오류'로 또 뜨지 않게.
            clearLatestCrash();
            void clearCrashReport();
            this.setState({ report: null });
          }}
        />
      );
    }
    return this.props.children;
  }
}
