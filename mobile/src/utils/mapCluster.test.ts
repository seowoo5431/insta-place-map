/** 지도 핀 클러스터 계산: 줌·거리·선택 핀 예외·전체 보기 영역. */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  CLUSTER_MIN_DELTA,
  clusterLabel,
  clusterPins,
  clusterRadiusMeters,
  clusterZoomRegion,
  distanceMeters,
  fitRegionToPoints,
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
