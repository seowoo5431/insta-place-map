import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_THEME_MODE,
  THEME_MIGRATION_KEY,
  THEME_MODE_OPTIONS,
  THEME_STORAGE_KEY,
  clearThemeMode,
  loadThemeMode,
  parseThemeMode,
  resolveThemeMode,
  saveThemeMode,
  serializeThemeMode,
  themeModeLabel,
  type ThemeMode,
  type ThemeStore,
} from './themePreference';

function memoryStore(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  const store: ThemeStore & { data: Map<string, string> } = {
    data,
    async getItem(key) {
      return data.get(key) ?? null;
    },
    async setItem(key, value) {
      data.set(key, value);
    },
    async removeItem(key) {
      data.delete(key);
    },
  };
  return store;
}

test('#43 저장값을 읽고, 모르는 값·저장값 없음은 기본 화이트(light)로 돌아간다', () => {
  assert.equal(parseThemeMode('dark'), 'dark');
  assert.equal(parseThemeMode(' LIGHT '), 'light');
  assert.equal(parseThemeMode('system'), 'system');
  assert.equal(parseThemeMode('blue'), DEFAULT_THEME_MODE);
  assert.equal(DEFAULT_THEME_MODE, 'light');
  assert.equal(parseThemeMode(null), 'light');
  assert.equal(serializeThemeMode('dark'), 'dark');
});

test('#43 자동은 기기 설정을 따르고, 직접 고른 값이 이긴다', () => {
  assert.equal(resolveThemeMode('system', 'dark'), 'dark');
  assert.equal(resolveThemeMode('system', 'light'), 'light');
  assert.equal(resolveThemeMode('system', null), 'light');
  assert.equal(resolveThemeMode('light', 'dark'), 'light');
  assert.equal(resolveThemeMode('dark', 'light'), 'dark');
});

test('#43 설정은 기기에 저장되고, 읽기·쓰기 실패에도 앱은 그대로 뜬다', async () => {
  const store = memoryStore();
  assert.deepEqual(await loadThemeMode(store), { mode: 'light', stored: false });
  assert.equal(await saveThemeMode(store, 'dark'), true);
  assert.equal(store.data.get(THEME_STORAGE_KEY), 'dark');
  assert.deepEqual(await loadThemeMode(store), { mode: 'dark', stored: true });
  await clearThemeMode(store);
  assert.deepEqual(await loadThemeMode(store), { mode: 'light', stored: false });

  const broken: ThemeStore = {
    async getItem() {
      throw new Error('disk');
    },
    async setItem() {
      throw new Error('disk');
    },
  };
  assert.deepEqual(await loadThemeMode(broken), { mode: 'light', stored: false });
  assert.equal(await saveThemeMode(broken, 'dark'), false);
});

test('예전 기본값(자동)이 남아 있으면 기본 화이트로 한 번만 옮긴다', async () => {
  // 2026-12-07 이전 빌드의 기본값. 폰이 다크면 앱 전체가 검게 떠 기본 화이트가 깨져 보였다.
  const store = memoryStore({ [THEME_STORAGE_KEY]: 'system' });
  assert.deepEqual(await loadThemeMode(store), { mode: 'light', stored: true });
  assert.equal(store.data.get(THEME_STORAGE_KEY), 'light');
  assert.equal(store.data.get(THEME_MIGRATION_KEY), '1');
  // 옮긴 뒤에는 다시 되돌리지 않는다.
  assert.deepEqual(await loadThemeMode(store), { mode: 'light', stored: true });
});

test('설정에서 직접 고른 자동·어둡게는 그대로 지킨다', async () => {
  const store = memoryStore();
  assert.equal(await saveThemeMode(store, 'system'), true);
  assert.deepEqual(await loadThemeMode(store), { mode: 'system', stored: true });

  const dark = memoryStore({ [THEME_STORAGE_KEY]: 'dark' });
  assert.deepEqual(await loadThemeMode(dark), { mode: 'dark', stored: true });
});

test('#43 설정 화면에는 자동·밝게·어둡게 세 가지가 있고, 지금 값을 보여 준다', () => {
  assert.deepEqual(
    THEME_MODE_OPTIONS.map((option) => option.value),
    ['system', 'light', 'dark'] as ThemeMode[],
  );
  assert.equal(themeModeLabel('dark'), '어둡게');
  assert.equal(themeModeLabel('system'), '자동');
});
