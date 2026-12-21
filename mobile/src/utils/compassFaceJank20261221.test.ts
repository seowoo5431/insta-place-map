import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  FACE_IDLE_MIN_SHIFT_PX,
  FACE_IDLE_MIN_ZOOM_DELTA,
  FACE_LOCATION_STEP_M,
  faceIdleDecision,
  faceIdleViewport,
  shouldUpdateHere,
  viewportFromRegion,
  type MapViewport,
} from './mapViewport';

/**
 * 2026-12-21 서우 님 실기기 제보 회귀 검사: "나침반키니까 앱이 뚝뚝끊기는데?"
 *
 * 나침반(Face) 추적 중에는 지도가 휴대폰 헤딩을 따라 회전한다. SDK 가 주는 region 은 축에 맞춘
 * bounding box 라서 중심은 그대로여도 latitudeDelta/longitudeDelta 가 매번 바뀐다.
 * 그 변화로 뷰포트(클러스터·마커)를 다시 커밋하지 않도록, Face 모드의 카메라 이벤트를
 * 거르는 판단을 순수 함수로 고정한다.
 */
const SRC = fileURLToPath(new URL('..', import.meta.url));

function read(relative: string): string {
  return readFileSync(path.join(SRC, relative), 'utf8');
}

const base: MapViewport = {
  latitude: 36.36,
  longitude: 127.42,
  latitudeDelta: 0.01,
  longitudeDelta: 0.008,
};
const screen = { width: 390, height: 844 };

/** 중심·줌은 그대로 두고 회전만으로 bounding box delta 가 바뀐 경우를 만든다. */
function rotatedRegion(deltaLat: number, deltaLng: number, center: { latitude: number; longitude: number } = base) {
  return viewportFromRegion({
    latitude: center.latitude - deltaLat / 2,
    longitude: center.longitude - deltaLng / 2,
    latitudeDelta: deltaLat,
    longitudeDelta: deltaLng,
  }) as MapViewport;
}

test('나침반(Face): 회전으로 bounding box delta 만 바뀐 idle 은 무시한다', () => {
  const rotated = rotatedRegion(0.013, 0.0062);
  assert.ok(Math.abs(rotated.latitude - base.latitude) < 1e-9);
  assert.ok(Math.abs(rotated.longitude - base.longitude) < 1e-9);
  // 예전 viewportChanged 는 delta 변화(줌 비율) 때문에 true 였다 — 회전만으로도 커밋돼 끊겼다.
  const decision = faceIdleDecision(base, rotated, { screen, zoom: 15, currentZoom: 15 });
  assert.equal(decision.centerMoved, false);
  assert.equal(decision.zoomChanged, false);
  assert.equal(decision.commit, false);
  // 네 번의 서로 다른 각도 회전도 모두 무시한다.
  for (const [dlat, dlng] of [[0.011, 0.0075], [0.0125, 0.0068], [0.009, 0.0095], [0.0135, 0.0058]] as const) {
    assert.equal(faceIdleDecision(base, rotatedRegion(dlat, dlng), { screen, zoom: 15, currentZoom: 15 }).commit, false);
  }
});

test('나침반(Face): 미세한 중심 흔들림(24px 미만)은 무시한다', () => {
  // 0.00005도 ≈ 4.2px (844px 화면).
  const jitter: MapViewport = { ...base, latitude: base.latitude + 0.00005 };
  const decision = faceIdleDecision(base, jitter, { screen, zoom: 15, currentZoom: 15 });
  assert.equal(decision.centerMoved, false);
  assert.equal(decision.commit, false);
  assert.ok(FACE_IDLE_MIN_SHIFT_PX >= 12);
});

test('나침반(Face): 걸어서 중심이 충분히 움직이면 커밋하되 줌 표현(delta)은 유지한다', () => {
  // 0.0005도 ≈ 42px (844px 화면) — 기준(24px) 이상.
  const walked: MapViewport = { ...base, latitude: base.latitude + 0.0005, latitudeDelta: 0.013, longitudeDelta: 0.0062 };
  const decision = faceIdleDecision(base, walked, { screen, zoom: 15, currentZoom: 15 });
  assert.equal(decision.centerMoved, true);
  assert.equal(decision.zoomChanged, false);
  assert.equal(decision.commit, true);
  const committed = faceIdleViewport(base, walked, decision);
  assert.ok(Math.abs(committed.latitude - walked.latitude) < 1e-9, '중심은 새 위치로 옮긴다');
  assert.equal(committed.latitudeDelta, base.latitudeDelta, '회전으로 부풀려진 delta 로 핀 단계가 바뀌지 않는다');
  assert.equal(committed.longitudeDelta, base.longitudeDelta);
});

test('나침반(Face): 줌이 실제로 바뀌면 회전 중이어도 새 뷰포트를 쓴다', () => {
  const zoomed = rotatedRegion(0.016, 0.011);
  const decision = faceIdleDecision(base, zoomed, { screen, zoom: 15.5, currentZoom: 15 });
  assert.equal(decision.centerMoved, false);
  assert.equal(decision.zoomChanged, true);
  assert.equal(decision.commit, true);
  const committed = faceIdleViewport(base, zoomed, decision);
  assert.equal(committed.latitudeDelta, zoomed.latitudeDelta);
  assert.equal(committed.longitudeDelta, zoomed.longitudeDelta);
  // 기준 미만의 미세한 줌 차이는 무시한다.
  assert.equal(faceIdleDecision(base, rotatedRegion(0.013, 0.0062), { screen, zoom: 15 + FACE_IDLE_MIN_ZOOM_DELTA / 2, currentZoom: 15 }).commit, false);
  // 잘못된 값은 커밋하지 않는다.
  assert.equal(faceIdleDecision(base, { ...base, latitudeDelta: Number.NaN }, { screen, zoom: 15, currentZoom: 15 }).commit, false);
});

test('내 위치 점(here): 같은 좌표·Face 중 미세 이동은 setHere 를 건너뛴다', () => {
  const here = { latitude: 36.36, longitude: 127.42 };
  assert.equal(shouldUpdateHere(null, here), true, '첫 위치는 찍는다');
  assert.equal(shouldUpdateHere(here, { ...here }), false, '같은 좌표는 다시 그리지 않는다');
  assert.equal(shouldUpdateHere(here, { latitude: Number.NaN, longitude: here.longitude }), false);
  // 0.0001도 ≈ 11m: 일반 모드에서는 갱신, Face 모드에서는 40m 미만이라 건너뛴다.
  const near = { latitude: here.latitude + 0.0001, longitude: here.longitude };
  assert.equal(shouldUpdateHere(here, near, { face: false }), true);
  assert.equal(shouldUpdateHere(here, near, { face: true }), false);
  // 0.0005도 ≈ 56m: Face 모드에서도 갱신한다.
  const far = { latitude: here.latitude + 0.0005, longitude: here.longitude };
  assert.equal(shouldUpdateHere(here, far, { face: true }), true);
  assert.ok(FACE_LOCATION_STEP_M >= 25);
});

test('PlaceMap: Face 모드에서 onCameraChanged 는 뷰포트를 밀지 않고 onCameraIdle 만 걸러 커밋한다', () => {
  const map = read('components/PlaceMap.tsx');
  // onCameraChanged: Face 면 바로 돌아가 pushLiveCamera 를 부르지 않는다(예전 한 줄 핸들러가 아니다).
  assert.doesNotMatch(map, /onCameraChanged=\{\(\{ region \}\) => pushLiveCamera\(region\)\}/);
  const changedStart = map.indexOf('onCameraChanged={({ region }) => {');
  const changedEnd = map.indexOf('onOptionChanged={({ locationTrackingMode }) => {');
  assert.ok(changedStart >= 0 && changedEnd > changedStart, 'onCameraChanged 핸들러를 찾지 못했다');
  const changedBlock = map.slice(changedStart, changedEnd);
  const faceGuard = changedBlock.indexOf("if (trackingModeRef.current === 'Face') return;");
  const livePush = changedBlock.indexOf('pushLiveCamera(region);');
  assert.ok(faceGuard >= 0, 'Face 모드 가드가 없다');
  assert.ok(livePush > faceGuard, 'Face 가드 뒤에서만 pushLiveCamera 를 부른다');

  // onCameraIdle: Face 모드에서는 faceIdleDecision 으로 거르고, 회전만 바뀐 경우 setViewport·onRegionIdle 을 부르지 않는다.
  const idleStart = map.indexOf('onCameraIdle={({ region, ...camera }) => {');
  const idleEnd = map.indexOf('>\n        {pickedPoint ?', idleStart);
  assert.ok(idleStart >= 0 && idleEnd > idleStart, 'onCameraIdle 핸들러를 찾지 못했다');
  const idleBlock = map.slice(idleStart, idleEnd);
  assert.match(idleBlock, /if \(trackingModeRef\.current === 'Face'\) \{/);
  assert.match(idleBlock, /faceIdleDecision\(viewportRef\.current, next, \{/);
  assert.match(idleBlock, /if \(!decision\.commit\) return;/);
  assert.match(idleBlock, /faceIdleViewport\(viewportRef\.current, next, decision\)/);
  const faceBlockStart = idleBlock.indexOf("if (trackingModeRef.current === 'Face') {");
  const earlyReturn = idleBlock.indexOf('if (!decision.commit) return;', faceBlockStart);
  const faceCommit = idleBlock.indexOf('setViewport(committed);', earlyReturn);
  assert.ok(earlyReturn > faceBlockStart && faceCommit > earlyReturn, '회전만 바뀐 idle 은 setViewport·onRegionIdle 전에 끝난다');
  // Face 경로는 onRegionIdle 을 decision.commit 뒤에만 부른다.
  const faceRegionIdle = idleBlock.indexOf('onRegionIdle?.(', faceCommit);
  assert.ok(faceRegionIdle > faceCommit);

  // Face 진입 시 대기 중인 스로틀 갱신을 버린다.
  assert.match(map, /if \(mode === 'Face'\) stopLivePush\(\);/);
});

test('PlaceMap: watchPositionAsync 콜백은 shouldUpdateHere 로 거른 applyHere 를 쓴다', () => {
  const map = read('components/PlaceMap.tsx');
  assert.match(map, /const applyHere = useCallback\(\(next: \{ latitude: number; longitude: number \}\) => \{/);
  assert.match(map, /if \(!shouldUpdateHere\(hereRef\.current, next, \{ face: trackingModeRef\.current === 'Face' \}\)\) return;/);
  assert.match(map, /\(position\) => applyHere\(\{ latitude: position\.coords\.latitude, longitude: position\.coords\.longitude \}\)/);
  // watchPositionAsync 콜백 안에서 setHere 를 바로 부르지 않는다.
  const followStart = map.indexOf('const followMe = useCallback(async () => {');
  const followEnd = map.indexOf('/**\n   * 내 위치 점을 갱신한다.', followStart);
  assert.ok(followStart >= 0);
  const followBlock = map.slice(followStart, followEnd >= 0 ? followEnd : followStart + 800);
  assert.doesNotMatch(followBlock, /setHere\(/);
  assert.match(followBlock, /distanceInterval: MY_LOCATION_STEP_M/);
});
