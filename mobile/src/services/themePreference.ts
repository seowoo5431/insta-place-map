/**
 * 화면 밝기 설정(#43).
 *
 * - `system`: 기기 설정(다크 모드)을 따른다(설정에서 '자동'을 고른 사람).
 * - `light` / `dark`: 사용자가 직접 고른다. **처음 쓰는 사람의 기본값은 `light`(화이트)**다.
 *   폰이 다크여도 앱은 흰 바탕으로 시작하고, 어둡게/자동은 설정에서 고른다(2026-12-07).
 * - 2026-12-07 이전 빌드는 기본값이 `system`('자동')이었다. 그때 저장된 값이 남아 있으면
 *   폰이 다크일 때 앱 전체가 검게 떠 "기본 화이트"가 깨진 것처럼 보인다(2026-12-17 실기기).
 *   그래서 **저장된 `system`은 한 번만 `light`로 옮긴다**(아래 `loadThemeMode`).
 * - 저장소는 `KeyValueStore`로 주입한다(앱은 AsyncStorage, 테스트는 메모리 저장소).
 * - 무엇을 저장했든 읽지 못하면 기본값(`light`)으로 돌아간다.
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
/** 예전 기본값('자동')을 한 번만 '밝게'로 옮겼다는 표시. 사용자가 직접 고른 뒤에는 다시 옮기지 않는다. */
export const THEME_MIGRATION_KEY = 'ttangkong.theme.system_migrated.v1';
export const DEFAULT_THEME_MODE: ThemeMode = 'light';

/** 저장값 → 설정. 모르는 값이면 기본값(light). */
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
  return THEME_MODE_OPTIONS.find((option) => option.value === mode)?.label ?? '밝게';
}

/**
 * 저장된 설정을 읽는다. 실패하면 기본값.
 *
 * 예전(2026-12-07 이전) 빌드의 기본값 `system`이 남아 있으면 **한 번만** `light`로 옮긴다.
 * 그 뒤 설정에서 '자동'을 직접 고르면 표시(`THEME_MIGRATION_KEY`)가 있어 그대로 유지된다.
 */
export async function loadThemeMode(store: ThemeStore): Promise<{ mode: ThemeMode; stored: boolean }> {
  try {
    const raw = await store.getItem(THEME_STORAGE_KEY);
    const migrated = (await store.getItem(THEME_MIGRATION_KEY)) === '1';
    const mode = parseThemeMode(raw);
    if (mode === 'system' && !migrated) {
      await store.setItem(THEME_STORAGE_KEY, serializeThemeMode('light'));
      await store.setItem(THEME_MIGRATION_KEY, '1');
      return { mode: 'light', stored: true };
    }
    return { mode, stored: raw !== null };
  } catch {
    return { mode: DEFAULT_THEME_MODE, stored: false };
  }
}

/** 설정을 저장한다. 실패해도 예외를 던지지 않는다(이번 실행에는 그대로 적용). */
export async function saveThemeMode(store: ThemeStore, mode: ThemeMode): Promise<boolean> {
  try {
    await store.setItem(THEME_STORAGE_KEY, serializeThemeMode(mode));
    // 직접 고른 값은 예전 기본값 이전으로 되돌리지 않는다('자동'을 고른 사람도 그대로).
    await store.setItem(THEME_MIGRATION_KEY, '1');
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
