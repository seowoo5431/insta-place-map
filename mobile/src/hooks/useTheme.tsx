import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useColorScheme } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

import { darkColors, lightThemeColors, type ThemeColors } from '../theme/dark';
import {
  DEFAULT_THEME_MODE,
  loadThemeMode,
  resolveThemeMode,
  saveThemeMode,
  type ResolvedScheme,
  type ThemeMode,
} from '../services/themePreference';

/**
 * 앱 전체가 하나의 밝기 설정을 본다(#43).
 *
 * - 기기 다크 모드(`useColorScheme`) + 사용자 선택(자동/밝게/어둡게)을 한 번만 합친다.
 * - 화면은 `useThemeColors()` 로 지금 팔레트를 받는다. 토큰(`colors`)은 낮 팔레트 그대로라,
 *   아직 야간 팔레트를 입히지 않은 화면은 낮 색으로 그려진다(밝기 설정은 지도·시트·설정부터).
 * - 저장 실패·읽기 실패는 조용히 기본값(자동)으로 돌아간다.
 */
export interface ThemeHandle {
  /** 사용자가 고른 값. */
  mode: ThemeMode;
  /** 지금 그릴 색(기기 설정 반영). */
  scheme: ResolvedScheme;
  colors: ThemeColors;
  /** 저장된 설정을 읽었는지. */
  ready: boolean;
  setMode(mode: ThemeMode): void;
}

const ThemeContext = createContext<ThemeHandle | null>(null);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const systemScheme = useColorScheme();
  const [mode, setModeState] = useState<ThemeMode>(DEFAULT_THEME_MODE);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void loadThemeMode(AsyncStorage).then(({ mode: stored }) => {
      if (cancelled) return;
      setModeState(stored);
      setReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const setMode = useCallback((next: ThemeMode) => {
    setModeState(next);
    void saveThemeMode(AsyncStorage, next);
  }, []);

  const scheme = resolveThemeMode(mode, systemScheme);
  const value = useMemo<ThemeHandle>(
    () => ({
      mode,
      scheme,
      colors: scheme === 'dark' ? darkColors : lightThemeColors,
      ready,
      setMode,
    }),
    [mode, ready, scheme, setMode],
  );
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

/** Provider 밖(단독 렌더·테스트)에서는 낮 팔레트로 둔다. */
export function useTheme(): ThemeHandle {
  const value = useContext(ThemeContext);
  if (value) return value;
  return {
    mode: DEFAULT_THEME_MODE,
    scheme: 'light',
    colors: lightThemeColors,
    ready: true,
    setMode: () => undefined,
  };
}

/** 화면이 지금 쓸 팔레트만. */
export function useThemeColors(): ThemeColors {
  return useTheme().colors;
}
