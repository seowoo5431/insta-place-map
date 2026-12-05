import test from 'node:test';
import assert from 'node:assert/strict';

test('네이버 지도 ID는 네이티브 플러그인에만 전달하고 JS에는 활성 상태를 전달한다', async () => {
  const before = process.env.EXPO_PUBLIC_NAVER_MAP_CLIENT_ID;
  process.env.EXPO_PUBLIC_NAVER_MAP_CLIENT_ID = 'test-map-id';
  try {
    const { default: makeConfig } = await import('../../app.config');
    const config = makeConfig({ config: { name: 'test', slug: 'test' } } as never);
    const plugin = config.plugins?.find((item) => Array.isArray(item) && item[0] === '@mj-studio/react-native-naver-map');
    assert.ok(Array.isArray(plugin), '네이버 지도 네이티브 설정 플러그인이 없다');
    assert.equal(plugin[1]?.client_id, 'test-map-id');
    assert.equal(config.extra?.naverMapEnabled, true);
    assert.equal(Object.values(config.extra ?? {}).includes('test-map-id'), false);
  } finally {
    if (before === undefined) delete process.env.EXPO_PUBLIC_NAVER_MAP_CLIENT_ID;
    else process.env.EXPO_PUBLIC_NAVER_MAP_CLIENT_ID = before;
  }
});

test('지도 키가 없으면 가짜 키를 넣지 않는다', async () => {
  const before = process.env.EXPO_PUBLIC_NAVER_MAP_CLIENT_ID;
  delete process.env.EXPO_PUBLIC_NAVER_MAP_CLIENT_ID;
  try {
    const { default: makeConfig } = await import('../../app.config');
    const config = makeConfig({ config: { name: 'test', slug: 'test' } } as never);
    assert.equal(config.extra?.naverMapEnabled, false);
    assert.equal(config.plugins?.some((item) => Array.isArray(item) && item[0] === '@mj-studio/react-native-naver-map'), false);
  } finally {
    if (before !== undefined) process.env.EXPO_PUBLIC_NAVER_MAP_CLIENT_ID = before;
  }
});

test('파티 테마 카드는 PressableScale의 바깥 터치 영역에 열 배치를 적용한다', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../screens/PartyScreen.tsx', import.meta.url), 'utf8');
  assert.ok(/containerStyle=\{styles\.themeCardContainer\}/.test(source), '터치 영역에 테마 카드 열 배치가 없다');
  assert.ok(/themeCardContainer:\s*\{[^}]*width:\s*'47%'/.test(source), '터치 영역에 2열 너비가 없다');
  assert.ok(!/themeCard:\s*\{[^}]*flexBasis:/.test(source), '안쪽 시각 요소에 열 배치가 남았다');
});
