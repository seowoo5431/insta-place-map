import test from 'node:test';
import assert from 'node:assert/strict';

test('Android 지도 키를 네이티브 플러그인과 런타임에 함께 전달한다', async () => {
  const before = process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY;
  process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY = 'test-map-key';
  try {
    const { default: makeConfig } = await import('../../app.config');
    const config = makeConfig({ config: { name: 'test', slug: 'test' } } as never);
    const plugin = config.plugins?.find((item) => Array.isArray(item) && item[0] === 'react-native-maps');
    assert.ok(Array.isArray(plugin), 'Google Maps 네이티브 설정 플러그인이 없다');
    assert.equal(plugin[1]?.androidGoogleMapsApiKey, 'test-map-key');
    assert.equal(config.extra?.googleMapsApiKey, 'test-map-key');
  } finally {
    if (before === undefined) delete process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY;
    else process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY = before;
  }
});

test('지도 키가 없으면 가짜 키를 넣지 않는다', async () => {
  const before = process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY;
  const serverBefore = process.env.GOOGLE_MAPS_API_KEY;
  delete process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY;
  delete process.env.GOOGLE_MAPS_API_KEY;
  try {
    const { default: makeConfig } = await import('../../app.config');
    const config = makeConfig({ config: { name: 'test', slug: 'test' } } as never);
    assert.equal(config.extra?.googleMapsApiKey, undefined);
  } finally {
    if (before !== undefined) process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY = before;
    if (serverBefore !== undefined) process.env.GOOGLE_MAPS_API_KEY = serverBefore;
  }
});

test('파티 테마 카드는 PressableScale의 바깥 터치 영역에 열 배치를 적용한다', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../screens/PartyScreen.tsx', import.meta.url), 'utf8');
  assert.ok(/containerStyle=\{styles\.themeCardContainer\}/.test(source), '터치 영역에 테마 카드 열 배치가 없다');
  assert.ok(/themeCardContainer:\s*\{[^}]*width:\s*'47%'/.test(source), '터치 영역에 2열 너비가 없다');
  assert.ok(!/themeCard:\s*\{[^}]*flexBasis:/.test(source), '안쪽 시각 요소에 열 배치가 남았다');
});
