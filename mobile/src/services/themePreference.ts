/**
 * 화면 밝기 설정(#43).
 *
 * - `system`: 기기 설정(다크 모드)을 따른다. 처음 쓰는 사람의 기본값.
 * - `light` / `dark`: 사용자가 직접 고른다.
 * - 저장소는 `KeyValueStore`로 주입한다(앱은 AsyncStorage, 테스트는 메모리 저장소).
 * - 무엇을 저장했든 읽지 못하면 `system` 으로 돌아간다.
 * - 기기 설정을 읽지 못하면 낮으로 본다(화이트 미니멀 기본).
 */

export type ThemeMode = 'system' | 'light' | 'dark';
export type ResolvedScheme = 'light' | 'dark';

export interface ThemeStore {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem?(key: string): Promise<void>;
}

export const THEME_STORAGE_KEY = 'ttangkong.theme.mode.v1';
export const DEFAULT_THEME_MODE: ThemeMode = 'system';

/** 저장값 → 설정. 모르는 값이면 기본값(system). */
export function parseThemeMode(raw: string | null | undefined): ThemeMode {
  const value = (raw ?? '').trim().toLowerCase();
  if (value === 'light' || value === 'dark' || value === 'system') return value;
  return DEFAULT_THEME_MODE;
}

export function serializeThemeMode(mode: ThemeMode): string {
  return mode;
}

/**
 * 지금 그릴 색. 기기 설정(`systemScheme`)이 null/모름이면 낮으로 본다.
 * `mode`가 light/dark면 기기 설정과 상관없이 그 값이 이긴다.
 */
export function resolveThemeMode(mode: ThemeMode, systemScheme: ResolvedScheme | null | undefined): ResolvedScheme {
  if (mode === 'light' || mode === 'dark') return mode;
  return systemScheme === 'dark' ? 'dark' : 'light';
}

/** 설정 화면의 세 선택지. */
export const THEME_MODE_OPTIONS: { value: ThemeMode; label: string; description: string }[] = [
  { value: 'system', label: '자동', description: '기기 설정(다크 모드)을 따라가요' },
  { value: 'light', label: '밝게', description: '항상 흰 바탕' },
  { value: 'dark', label: '어둡게', description: '시트·목록·설정을 어둡게' },
];

export function themeModeLabel(mode: ThemeMode): string {
  return THEME_MODE_OPTIONS.find((option) => option.value === mode)?.label ?? '자동';
}

/** 저장된 설정을 읽는다. 실패하면 기본값. */
export async function loadThemeMode(store: ThemeStore): Promise<{ mode: ThemeMode; stored: boolean }> {
  try {
    const raw = await store.getItem(THEME_STORAGE_KEY);
    return { mode: parseThemeMode(raw), stored: raw !== null };
  } catch {
    return { mode: DEFAULT_THEME_MODE, stored: false };
  }
}

/** 설정을 저장한다. 실패해도 예외를 던지지 않는다(이번 실행에는 그대로 적용). */
export async function saveThemeMode(store: ThemeStore, mode: ThemeMode): Promise<boolean> {
  try {
    await store.setItem(THEME_STORAGE_KEY, serializeThemeMode(mode));
    return true;
  } catch {
    return false;
  }
}

/** 설정을 지운다(다음 실행부터 기기 설정). */
export async function clearThemeMode(store: ThemeStore): Promise<void> {
  try {
    await store.removeItem?.(THEME_STORAGE_KEY);
  } catch {
    /* 무시: 지우지 못해도 이번 실행 동작은 그대로다. */
  }
}
