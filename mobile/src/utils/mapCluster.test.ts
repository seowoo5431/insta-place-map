/** 지도 핀 클러스터 계산: 줌·거리·선택 핀 예외·전체 보기 영역·픽셀 클러스터·뷰포트 컬링. */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  CLUSTER_CELL_PX,
  CLUSTER_MIN_DELTA,
  clusterLabel,
  clusterPins,
  clusterRadiusMeters,
  clusterZoomRegion,
  cullPins,
  distanceMeters,
  fitRegionToPoints,
  metersPerPixel,
  pinMarkerKey,
  pixelDistance,
  type PinPoint,
} from './mapCluster';

const DAEGU = { latitude: 35.87, longitude: 128.6 };
const near = (id: string, dLat: number, dLng: number): PinPoint => ({
  id,
  latitude: DAEGU.latitude + dLat,
  longitude: DAEGU.longitude + dLng,
});

test('가까운 핀 3개는 하나의 배지로 묶이고, 배지에는 실제 개수(3)가 적힌다', () => {
  const points = [near('a', 0, 0), near('b', 0.0004, 0.0003), near('c', -0.0003, 0.0005), near('d', 0.02, 0.02)];
  const result = clusterPins(points, { latitudeDelta: 0.08 });
  assert.equal(result.clusters.length, 1);
  assert.equal(result.clusters[0]?.count, 3);
  assert.deepEqual(result.clusters[0]?.memberIds, ['a', 'b', 'c']);
  // 2026-12-14: 쏙핀처럼 숨은 수(+2)가 아니라 묶인 전체 수(3)를 보여 준다.
  assert.equal(clusterLabel(result.clusters[0]?.count ?? 0), '3');
  assert.deepEqual(
    result.singles.map((point) => point.id),
    ['d'],
  );
});

test('배지 글자는 2개부터 자릿수 그대로다(2, 3, 12 …)', () => {
  assert.equal(clusterLabel(2), '2');
  assert.equal(clusterLabel(3), '3');
  assert.equal(clusterLabel(12), '12');
  assert.equal(clusterLabel(123), '123');
  // 반올림·비정상 값도 배지가 비지 않는다(최소 2 — 하나짜리는 배지로 만들지 않는다).
  assert.equal(clusterLabel(1), '2');
  assert.equal(clusterLabel(4.6), '5');
  assert.equal(clusterLabel(Number.NaN), '2');
});

test('멀리 떨어진 핀은 묶지 않는다', () => {
  const points = [near('a', 0, 0), near('b', 0.01, 0.01), near('c', -0.011, 0.004)];
  const result = clusterPins(points, { latitudeDelta: 0.08 });
  assert.equal(result.clusters.length, 0);
  assert.equal(result.singles.length, 3);
});

test('확대하면(작은 latitudeDelta) 클러스터링을 끈다', () => {
  const points = [near('a', 0, 0), near('b', 0.0003, 0.0002)];
  const wide = clusterPins(points, { latitudeDelta: 0.08 });
  assert.equal(wide.clusters.length, 1);
  const zoomed = clusterPins(points, { latitudeDelta: CLUSTER_MIN_DELTA / 2 });
  assert.equal(zoomed.clusters.length, 0);
  assert.equal(zoomed.singles.length, 2);
});

test('2026-12-14: 묶음은 골목·블록 줌(0.007)까지만 유지된다', () => {
  // 세로 844px·0.0075도 → 0.99m/px. 30m 떨어진 쌍은 30px → 여전히 묶인다.
  const pair = [near('a', 0, 0), near('b', 0.00027, 0)];
  const screen = { width: 390, height: 844 };
  const block = clusterPins(pair, { latitudeDelta: CLUSTER_MIN_DELTA + 0.0005, longitudeDelta: 0.006, screen });
  assert.equal(block.clusters.length, 1, '블록 줌에서는 아직 묶는다');
  const alley = clusterPins(pair, { latitudeDelta: CLUSTER_MIN_DELTA - 0.0005, longitudeDelta: 0.006, screen });
  assert.equal(alley.clusters.length, 0, '골목 줌으로 들어가면 풀린다');
});

test('선택한 핀(focusId)은 배지에 숨기지 않는다', () => {
  const points = [near('a', 0, 0), near('b', 0.0002, 0.0001)];
  const result = clusterPins(points, { latitudeDelta: 0.08, focusId: 'a' });
  assert.equal(result.clusters.length, 0);
  assert.deepEqual(
    result.singles.map((point) => point.id),
    ['a', 'b'],
  );
});

test('반경은 줌 레벨에 비례하고, 거리 계산은 위도 보정을 한다', () => {
  assert.ok(clusterRadiusMeters(0.08) > clusterRadiusMeters(0.02));
  assert.equal(clusterRadiusMeters(0), 0);
  const a = { id: 'a', latitude: 37.5, longitude: 127 };
  const b = { id: 'b', latitude: 37.5, longitude: 127.001 };
  const meters = distanceMeters(a, b);
  assert.ok(meters > 80 && meters < 100, `1/1000도 경도 ≈ 88m (계산 ${meters})`);
});

test('클러스터 탭은 그 묶음이 펼쳐지는 줌으로 간다(멤버를 주면)', () => {
  // DAEGU 기준 0.004도(약 445m) 폭으로 흩어진 세 곳.
  const members = [near('a', 0, 0), near('b', 0.004, 0.002), near('c', -0.001, 0.003)];
  const current = { latitudeDelta: 0.09, longitudeDelta: 0.07 };
  const region = clusterZoomRegion({ latitude: DAEGU.latitude, longitude: DAEGU.longitude }, current, members);
  // 한 번에 풀려야 한다 — 결과 줌은 클러스터링이 꺼지는 값(0.007)보다 좁다.
  assert.ok(region.latitudeDelta < CLUSTER_MIN_DELTA, `결과 ${region.latitudeDelta} < ${CLUSTER_MIN_DELTA}`);
  assert.ok(region.longitudeDelta < CLUSTER_MIN_DELTA);
  // 세 곳이 모두 결과 범위 안에 들어온다(여백 포함).
  for (const member of members) {
    assert.ok(member.latitude >= region.latitude - region.latitudeDelta / 2 - 1e-9);
    assert.ok(member.latitude <= region.latitude + region.latitudeDelta / 2 + 1e-9);
    assert.ok(member.longitude >= region.longitude - region.longitudeDelta / 2 - 1e-9);
    assert.ok(member.longitude <= region.longitude + region.longitudeDelta / 2 + 1e-9);
  }
  // 확대하지는 않는다(이미 더 가까이 보고 있으면 그대로).
  const tight = clusterZoomRegion({ latitude: DAEGU.latitude, longitude: DAEGU.longitude }, { latitudeDelta: 0.003, longitudeDelta: 0.003 }, members);
  assert.ok(tight.latitudeDelta <= 0.003 + 1e-9);
  // 거의 같은 자리(같은 건물)의 두 곳은 최소 폭(0.0025도)까지만 당긴다.
  const same = clusterZoomRegion({ latitude: DAEGU.latitude, longitude: DAEGU.longitude }, current, [near('a', 0, 0), near('b', 0.00001, 0)]);
  assert.equal(same.latitudeDelta, 0.0025);
});

test('클러스터 탭은 현재 범위의 45%로 당겨 본다(최소 0.003도) — 멤버를 모를 때', () => {
  const region = clusterZoomRegion({ latitude: 37.5, longitude: 127 }, { latitudeDelta: 0.08, longitudeDelta: 0.06 });
  assert.equal(region.latitude, 37.5);
  assert.ok(Math.abs(region.latitudeDelta - 0.036) < 1e-9);
  const tight = clusterZoomRegion({ latitude: 37.5, longitude: 127 }, { latitudeDelta: 0.004, longitudeDelta: 0.004 });
  assert.equal(tight.latitudeDelta, 0.003);
});

test('전체 보기 영역: 핀을 모두 담고, 한 곳이면 적당히 확대한다', () => {
  const region = fitRegionToPoints([near('a', 0, 0), near('b', 0.01, 0.02)]);
  assert.ok(region);
  assert.ok((region?.latitudeDelta ?? 0) > 0.0155);
  assert.ok((region?.longitudeDelta ?? 0) > 0.0315);
  const single = fitRegionToPoints([near('a', 0, 0)]);
  assert.equal(single?.latitudeDelta, 0.01);
  assert.equal(single?.latitude, DAEGU.latitude);
  assert.equal(fitRegionToPoints([]), null);
});

// --------------------------------------------------------------------------- //
// #34 화면 폭을 반영한 픽셀 클러스터
// --------------------------------------------------------------------------- //
const PORTRAIT = { width: 390, height: 844 };
const NARROW = { width: 320, height: 844 };
const view = (screen: { width: number; height: number }, latitudeDelta = 0.04, longitudeDelta = 0.06) =>
  ({ screen, latitudeDelta, longitudeDelta });

test('#34 두 핀이 화면에서 54px 안이면 묶이고, 멀면 묶지 않는다', () => {
  // 세로 844px에 0.04도(4.45km) → 5.28m/px. 가로 390px에 0.06도 → 17.1m/px.
  // 0.011도 경도 ≈ 992m → 390px 화면에서 58px(따로), 320px 화면에서 48px(묶임).
  const points = [near('a', 0, 0), near('b', 0, 0.011)];
  const portrait = clusterPins(points, { ...view(PORTRAIT), cellPx: CLUSTER_CELL_PX });
  assert.equal(portrait.clusters.length, 0);
  const narrow = clusterPins(points, { ...view(NARROW), cellPx: CLUSTER_CELL_PX });
  assert.equal(narrow.clusters.length, 1);
  assert.deepEqual(narrow.clusters[0]?.memberIds, ['a', 'b']);
});

test('#34 가로·세로 범위를 모두 반영하고, 예전(세로만) 계산과 다르다', () => {
  // 같은 지도 범위라도 화면이 넓으면 같은 지리적 거리가 더 많은 픽셀로 그려져 덜 묶인다.
  const pair = [near('a', 0, 0), near('b', 0, 0.008)];
  assert.equal(clusterPins(pair, { ...view(PORTRAIT) }).clusters.length, 1); // 42px
  assert.equal(clusterPins(pair, { ...view({ width: 844, height: 390 }) }).clusters.length, 0); // 91px
  // 세로: 844px에 0.04도면 54px ≈ 6.4% 범위. 예전 반경(10%)이면 묶였을 0.003도(63px) 쌍이 이제는 따로다.
  const vertical = [near('a', 0, 0), near('b', 0.003, 0)];
  assert.equal(clusterPins(vertical, { ...view(PORTRAIT) }).clusters.length, 0);
  assert.equal(clusterPins(vertical, { latitudeDelta: 0.04 }).clusters.length, 1);
});

test('#34 픽셀 거리는 가로·세로를 함께 쓰고, 화면 크기를 모르면 null', () => {
  const a = near('a', 0, 0);
  const b = near('b', 0, 0.0088);
  const px = pixelDistance(a, b, view(PORTRAIT));
  assert.ok(px && px > 44 && px < 48, `0.0088도 경도 ≈ 46px (계산 ${px})`);
  const scale = metersPerPixel(view(PORTRAIT));
  assert.ok(scale && scale.y > 5 && scale.y < 5.5);
  assert.equal(pixelDistance(a, b, { ...view(PORTRAIT), screen: { width: 0, height: 0 } }), null);
  // 화면 크기가 없으면 픽셀 계산 대신 예전 반경(0.04도의 10% ≈ 445m)을 쓴다 → 794m 떨어진 쌍은 따로.
  assert.equal(clusterPins([a, b], { ...view(PORTRAIT), screen: { width: 0, height: 0 } }).clusters.length, 0);
});

// --------------------------------------------------------------------------- //
// #33 뷰포트 컬링·마커 키
// --------------------------------------------------------------------------- //
test('#33 화면 밖 핀은 그리지 않고, 여백·선택 핀은 남긴다', () => {
  const points = [near('inside', 0, 0), near('edge', 0, 0.006), near('far', 0.2, 0.2)];
  const bounds = { west: 128.595, east: 128.605, south: 35.865, north: 35.875 };
  const visible = cullPins(points, bounds);
  assert.deepEqual(visible.map((point) => point.id), ['inside', 'edge']);
  // 여백을 0으로 두면 경계 밖 'edge'는 빠진다.
  assert.deepEqual(cullPins(points, bounds, { padding: 0 }).map((point) => point.id), ['inside']);
  // 선택한 핀이 화면 밖이어도 남긴다(카메라 이동 중).
  assert.deepEqual(cullPins(points, bounds, { padding: 0, keepIds: ['far'] }).map((point) => point.id), ['inside', 'far']);
  // 범위를 모르면 전부 그린다.
  assert.equal(cullPins(points, null).length, 3);
  assert.equal(cullPins(points, { west: Number.NaN, east: 1, south: 0, north: 1 }).length, 3);
});

test('#33 마커 키는 id·줌 단계·색 데이터만 쓰고, 선택 상태로는 바뀌지 않는다', () => {
  const base = { id: 'pl_1', mode: 'icon', status: 'before', folderColor: null };
  const key = pinMarkerKey(base);
  assert.equal(pinMarkerKey({ ...base, visited: false }), key);
  // 선택(active)은 키에 넣지 않는다 → 핀을 눌러도 다른 마커를 다시 만들지 않는다.
  assert.doesNotMatch(key, /\|(?:active|on|off)\|/);
  // 방문·폴더 색처럼 스냅숏 내용이 바뀌는 값은 키에 반영한다.
  assert.notEqual(pinMarkerKey({ ...base, visited: true }), key);
  assert.notEqual(pinMarkerKey({ ...base, folderColor: '#FF0000' }), key);
  assert.notEqual(pinMarkerKey({ ...base, mode: 'photo' }), key);
  assert.equal(pinMarkerKey({ id: 'pl_1', mode: 'dot' }), 'pl_1|dot|before|');
});
