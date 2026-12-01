import { createContext, useContext } from 'react';

import { useMotionPreference, type MotionPreferenceHandle } from './useMotionPreference';

/**
 * 앱 전체가 하나의 애니메이션 설정을 본다.
 *
 * 기기 '동작 줄이기' + 사용자 토글을 한 번만 읽고, 화면·버튼·폭죽이 같은 값을 쓴다.
 * (화면마다 따로 읽으면 어떤 곳은 움직이고 어떤 곳은 멈추는 어긋남이 생긴다.)
 */
const MotionSettingsContext = createContext<MotionPreferenceHandle | null>(null);

/** 앱 최상단(App)에서 한 번 감싼다. */
export function MotionSettingsProvider({ children }: { children: React.ReactNode }) {
  const value = useMotionPreference();
  return <MotionSettingsContext.Provider value={value}>{children}</MotionSettingsContext.Provider>;
}

/**
 * 지금 모션을 그릴지. Provider 밖(단독 렌더·테스트)에서는 움직이는 쪽으로 둔다.
 * 값이 없어도 기능(저장·이동)은 항상 그대로다.
 */
export function useMotionSettings(): MotionPreferenceHandle {
  const value = useContext(MotionSettingsContext);
  if (value) return value;
  return {
    animated: true,
    userEnabled: true,
    systemReduceMotion: false,
    ready: true,
    toggle: () => undefined,
  };
}
