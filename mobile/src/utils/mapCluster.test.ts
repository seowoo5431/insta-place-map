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

test('가까운 핀 3개는 하나의 +2 배지로 묶인다', () => {
  const points = [near('a', 0, 0), near('b', 0.0004, 0.0003), near('c', -0.0003, 0.0005), near('d', 0.02, 0.02)];
  const result = clusterPins(points, { latitudeDelta: 0.08 });
  assert.equal(result.clusters.length, 1);
  assert.equal(result.clusters[0]?.count, 3);
  assert.deepEqual(result.clusters[0]?.memberIds, ['a', 'b', 'c']);
  assert.equal(clusterLabel(result.clusters[0]?.count ?? 0), '+2');
  assert.deepEqual(
    result.singles.map((point) => point.id),
    ['d'],
  );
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

test('클러스터 탭은 현재 범위의 45%로 당겨 본다(최소 0.003도)', () => {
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

test('#34 두 핀이 화면에서 44px 안이면 묶이고, 멀면 묶지 않는다', () => {
  // 세로 844px에 0.04도(4.45km) → 5.28m/px. 가로 390px에 0.06도(약 5.4km) → 17.1m/px.
  // 0.0088도 경도 ≈ 794m → 390px 화면에서 46px(따로), 320px 화면에서 38px(묶임).
  const points = [near('a', 0, 0), near('b', 0, 0.0088)];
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
  // 세로: 844px에 0.04도면 44px ≈ 5.2% 범위. 예전 반경(10%)이면 묶였을 0.0025도(52px) 쌍이 이제는 따로다.
  const vertical = [near('a', 0, 0), near('b', 0.0025, 0)];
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
