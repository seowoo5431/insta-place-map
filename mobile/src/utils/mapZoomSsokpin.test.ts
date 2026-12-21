import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 2026-12-14 쏙핀 스타일 줌·클러스터 개편 회귀 검사.
 *
 * 잠그는 것 네 가지.
 * 1) 배지 숫자는 묶인 **실제 개수**다(`+2` 아님) — `clusterLabel`·`clusterBadgeCount`.
 * 2) 배지는 **원(그림) + 숫자(네이티브 캡션)** 으로 그린다. iOS 는 마커 자식 View 를 삽입
 *    순간 한 번만 캡처해 Text 를 놓치므로(1215 실기기 IMG_9815), 클러스터 배지 안에도
 *    `<Text>`/`<View>` 를 두지 않는다.
 * 3) 카메라 이벤트의 `region` 은 남서쪽 모서리다 — 화면 뷰포트(중심)로 옮겨 쓴다.
 * 4) 핀치 줌 중에도 뷰포트가 따라오되, 의미 있는 변화만(2%·3px) 통과시킨다.
 */
const SRC = fileURLToPath(new URL('..', import.meta.url));
const MOBILE = fileURLToPath(new URL('../..', import.meta.url));

function read(relative: string): string {
  return readFileSync(path.join(SRC, relative), 'utf8');
}

function luminance(hex: string): number {
  const value = hex.replace('#', '');
  const channels = [0, 2, 4].map((offset) => Number.parseInt(value.slice(offset, offset + 2), 16) / 255);
  const [r, g, b] = channels.map((channel) =>
    channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
  ) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const high = Math.max(luminance(a), luminance(b));
  const low = Math.min(luminance(a), luminance(b));
  return (high + 0.05) / (low + 0.05);
}

test('배지 글자는 묶인 실제 개수이고, 자릿수가 늘면 글자가 작아진다', async () => {
  const badge = await import('./clusterBadge');
  assert.equal(badge.clusterBadgeCount(2), 2);
  assert.equal(badge.clusterBadgeCount(12), 12);
  assert.equal(badge.clusterBadgeCount(3.4), 3);
  assert.equal(badge.clusterBadgeCount(1), 2);
  assert.equal(badge.clusterBadgeCount(Number.NaN), 2);

  assert.equal(badge.clusterBadgeFontSize(2), 13);
  assert.equal(badge.clusterBadgeFontSize(12), 13);
  assert.equal(badge.clusterBadgeFontSize(123), 11);
  assert.equal(badge.clusterBadgeFontSize(1234), 10);
  // 글자가 작아져도 원 지름(40pt)은 그대로 — 지도 위에서 누를 크기를 유지한다.
  assert.equal(badge.CLUSTER_BADGE_SIZE, 40);
  assert.ok(badge.CLUSTER_BADGE_BOX > badge.CLUSTER_BADGE_SIZE, '상자는 그림자 여백만큼 크다');
});

test('낮·밤 배지 모두 숫자가 읽힌다(대비 4.5:1 이상)', async () => {
  const { CLUSTER_BADGE_COLORS } = await import('./clusterBadge');
  for (const [scheme, color] of Object.entries(CLUSTER_BADGE_COLORS)) {
    const ratio = contrast(color.text, color.fill);
    assert.ok(ratio >= 4.5, `${scheme} 배지 숫자 대비 ${ratio.toFixed(2)}:1 이 4.5:1 보다 낮다`);
    // 링은 원과 지도를 나누는 선 — 채움과 구분되기만 하면 된다.
    assert.notEqual(color.ring.toLowerCase(), color.fill.toLowerCase(), `${scheme} 링이 채움과 같다`);
  }
});

test('배지 원 PNG 두 장(낮·밤)이 3x 크기로 들어 있다', () => {
  const box = 48; // CLUSTER_BADGE_BOX(pt)
  for (const name of ['cluster-light.png', 'cluster-dark.png']) {
    const bytes = readFileSync(path.join(MOBILE, 'assets', 'cluster-badge', name));
    // PNG 헤더(IHDR)의 폭·높이 — 48pt * 3x = 144px.
    const width = bytes.readUInt32BE(16);
    const height = bytes.readUInt32BE(20);
    assert.equal(width, box * 3, `${name} 폭 ${width}px`);
    assert.equal(height, box * 3, `${name} 높이 ${height}px`);
    assert.ok(bytes.length > 1000, `${name} 가 비어 있다`);
  }
});

test('클러스터 배지는 마커 자식 View 가 아니라 그림 + 네이티브 캡션으로 그린다', () => {
  const map = read('components/PlaceMap.tsx');
  const from = map.indexOf('function ClusterMarkerInner');
  const to = map.indexOf('const ClusterMarker = memo');
  assert.ok(from >= 0 && to > from, 'ClusterMarkerInner 를 찾지 못했다');
  const marker = map.slice(from, to);
  assert.doesNotMatch(marker, /<Text/, '마커 자식 View 의 Text 는 iOS 캡처에서 사라진다');
  assert.doesNotMatch(marker, /<View/, '마커 자식 View 자체를 쓰지 않는다');
  assert.match(marker, /image=\{CLUSTER_BADGES\[scheme\]\}/, 'SDK 가 원 그림을 아이콘으로 그려야 한다');
  assert.match(marker, /caption=\{\{[^}]*align: 'Center'/, '숫자는 SDK 네이티브 캡션이 원 가운데에 그린다');
  assert.match(marker, /text: label/, '캡션 글자는 배지 개수');
  assert.equal((map.match(/cluster-badge\/cluster-(?:light|dark)\.png/g) ?? []).length, 2);
});

test('지도를 줄였다 늘리는 동안에도 뷰포트를 따라간다(onCameraChanged + 스로틀)', () => {
  const map = read('components/PlaceMap.tsx');
  // 나침반(Face) 추적 중에는 회전만으로 region delta 가 바뀌므로 pushLiveCamera 를 부르지 않는다(2026-12-21).
  assert.match(map, /onCameraChanged=\{\(\{ region \}\) => \{/);
  assert.match(map, /if \(trackingModeRef\.current === 'Face'\) return;\s*\n(?:\s*\/\/[^\n]*\n)*\s*pushLiveCamera\(region\);/);
  assert.match(map, /onCameraIdle=\{\(\{ region, \.\.\.camera \}\) => \{/);
  assert.match(map, /faceIdleDecision\(viewportRef\.current, next, \{/);
  // 손을 떼면 대기 중인 값을 버리고 바로 맞춘다.
  assert.match(map, /stopLivePush\(\);/);
  assert.match(map, /CAMERA_LIVE_MS/);
  assert.match(map, /viewportChanged\(current, next, \{ screen: mapSize \}\)/);
  // 손을 뗀 뒤(onCameraIdle)에만 갱신하던 예전 구조가 아니다.
  assert.doesNotMatch(map, /setViewport\(\(current\) => \{\s*const same =/);
});

test('카메라 region(남서쪽 모서리)을 화면 중심으로 옮긴다', async () => {
  const { viewportFromRegion, viewportChanged, CAMERA_LIVE_MS } = await import('./mapViewport');
  // 남서쪽 (36.35, 127.42) + 폭 0.02 → 중심은 (36.36, 127.43).
  const viewport = viewportFromRegion({ latitude: 36.35, longitude: 127.42, latitudeDelta: 0.02, longitudeDelta: 0.02 });
  assert.ok(viewport);
  assert.ok(Math.abs(viewport.latitude - 36.36) < 1e-9);
  assert.ok(Math.abs(viewport.longitude - 127.43) < 1e-9);
  assert.equal(viewport.latitudeDelta, 0.02);
  // 잘못된 값은 뷰포트를 건드리지 않는다(null).
  assert.equal(viewportFromRegion({ latitude: 36.35, longitude: 127.42, latitudeDelta: 0, longitudeDelta: 0.02 }), null);
  assert.equal(viewportFromRegion({ latitude: Number.NaN, longitude: 127.42, latitudeDelta: 0.02, longitudeDelta: 0.02 }), null);

  const base = { latitude: 36.35, longitude: 127.42, latitudeDelta: 0.02, longitudeDelta: 0.02 };
  const screen = { width: 390, height: 844 };
  // 같은 값·미세한 흔들림(0.3% 줌, 1px 이동)은 다시 그리지 않는다.
  assert.equal(viewportChanged(base, { ...base }, { screen }), false);
  assert.equal(viewportChanged(base, { ...base, latitudeDelta: 0.02 * 1.003, longitudeDelta: 0.02 * 1.003 }, { screen }), false);
  assert.equal(viewportChanged(base, { ...base, latitude: base.latitude + 0.00001 }, { screen }), false);
  // 5% 줌·눈에 보이는 이동은 통과한다(핀치 줌이 손가락을 따라온다).
  assert.equal(viewportChanged(base, { ...base, latitudeDelta: 0.021, longitudeDelta: 0.021 }, { screen }), true);
  assert.equal(viewportChanged(base, { ...base, latitude: base.latitude + 0.0005 }, { screen }), true);
  // 잘못된 값은 무시한다(지도가 튀지 않게).
  assert.equal(viewportChanged(base, { ...base, latitudeDelta: Number.NaN }, { screen }), false);
  assert.ok(CAMERA_LIVE_MS >= 80 && CAMERA_LIVE_MS <= 140, `스로틀 ${CAMERA_LIVE_MS}ms`);
});
