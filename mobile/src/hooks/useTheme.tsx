import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Appearance, useColorScheme } from 'react-native';
import * as SystemUI from 'expo-system-ui';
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
 * - 합친 밝기를 **네이티브 레이어에도 알린다**(2026-12-11 A-1). JS 화면만 흰색이고
 *   키보드·시스템 알림·스위치·스크롤바만 까맣게 남던 문제를 막는다.
 *   '자동'은 `'auto'` 로 되돌려 기기 설정을 그대로 따르게 한다.
 * - 화면은 `useThemeColors()` 로 지금 팔레트를 받는다. 토큰(`colors`)은 낮 팔레트 그대로라,
 *   아직 야간 팔레트를 입히지 않은 화면은 낮 색으로 그려진다(밝기 설정은 지도·시트·설정부터).
 * - 저장 실패·읽기 실패는 조용히 기본값(밝게)으로 돌아간다.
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

  // 네이티브 레이어(키보드·알림창·스위치·스크롤 인디케이터)의 밝기까지 맞춘다.
  // '자동'은 'auto' — 기기 설정을 그대로 읽게 되돌린다.
  useEffect(() => {
    try {
      // 'auto' 는 강제값을 지우고 기기 설정으로 되돌린다(RN 0.88 은 null 대신 'auto').
      Appearance.setColorScheme(mode === 'system' ? 'auto' : mode);
    } catch {
      // 웹 미리보기처럼 지원하지 않는 런타임: JS 팔레트만 적용해도 화면은 맞는다.
    }
  }, [mode]);

  // 모달·시트가 바뀌는 사이 루트 윈도에 비치는 바탕색도 테마를 따른다.
  useEffect(() => {
    void SystemUI.setBackgroundColorAsync(scheme === 'dark' ? darkColors.bg : lightThemeColors.bg).catch(() => undefined);
  }, [scheme]);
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
