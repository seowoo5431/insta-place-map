/**
 * 앱 전체 위에 오류 기록이 있으면 진단 화면을 얹는다.
 *
 * - 방금 난 오류(전역·렌더)가 있으면 그것을 보여 준다.
 * - 이번 실행에서 아무 기록이 없는데 **지난 실행에서 남은 기록**이 있으면(앱이 화면을
 *   띄우기 전에 죽었을 수 있다) 그것을 보여 준다. '닫고 계속 쓰기'가 기록을 지운다.
 * - 두 경우 모두 앱은 살아 있고, 복사 버튼으로 전문을 가져갈 수 있다.
 */
import { useEffect, useState } from 'react';

import { CrashScreen } from './CrashScreen';
import {
  clearLatestCrash,
  isLeftoverFromCurrentBuild,
  latestCrash,
  subscribeCrash,
  type CrashReport,
} from '../services/crashReport';
import { clearCrashReport, loadCrashReport } from '../services/crashLogNative';
import { readAppInfo } from '../services/appInfo';

// 설치된 빌드 번호(앱 첫 줄에서 한 번만 읽는다).
const CURRENT_BUILD = readAppInfo().build;

export function CrashOverlayHost() {
  const [live, setLive] = useState<CrashReport | null>(() => latestCrash());
  const [restored, setRestored] = useState<CrashReport | null>(null);

  useEffect(() => subscribeCrash(() => {
    const next = latestCrash();
    setLive(next);
    if (next) setRestored(null);
  }), []);

  useEffect(() => {
    let active = true;
    void loadCrashReport().then((saved) => {
      if (!active || !saved) return;
      // 방금 난 오류가 있으면 그것을 보여 준다(지난 기록은 '닫기'로 지워진다).
      if (latestCrash()) return;
      // 예전 빌드에서 남은 기록이면 지운다 — 고친 빌드에서 지난 크래시를 다시 띄우지 않는다.
      if (!isLeftoverFromCurrentBuild(saved, CURRENT_BUILD)) {
        void clearCrashReport();
        return;
      }
      setRestored(saved);
    });
    return () => { active = false; };
  }, []);

  const report = live && live.kind === 'global' ? live : restored;
  if (!report) return null;

  const close = () => {
    if (live) {
      clearLatestCrash();
      setLive(null);
      void clearCrashReport();
      return;
    }
    setRestored(null);
    void clearCrashReport();
  };

  // 렌더 오류는 `AppErrorBoundary` 가 자기 자리에서 같은 화면을 띄운다. 여기서 또 얹으면
  // 화면이 두 장 겹쳐 '닫기'를 눌러도 같은 화면이 다시 보인다. 그래서 전역 예외와
  // 지난 실행에 남은 기록만 이 자리에서 보여 준다.

  return (
    <CrashScreen
      report={report}
      onClose={close}
      title={live ? undefined : '지난 실행에서 남은 오류예요'}
      note={live
        ? undefined
        : '앱이 오류 화면을 띄우기 전에 꺼졌을 수 있어요. 아래 “오류 내용 복사”를 눌러 채팅에 붙여넣어 주세요. 누르면 이 기록은 지워져요.'}
    />
  );
}
