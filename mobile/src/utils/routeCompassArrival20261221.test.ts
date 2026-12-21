import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { arrivalVisitPatch, routePlaceFromSaved, routeStopSavePayload } from './routeArrival';
import { routeEditReducer, routeEditState } from './routeEdit';
import type { Place } from '../api/types';
import type { RoutePlace } from './routePlanner';

/**
 * 2026-12-21 서우 님 실기기 피드백 5종 회귀 검사.
 *
 * 1) 동선 화면 스와이프 뒤로가기 차단 — routeSwipeBack20261221.test.ts
 * 2) 이동 콘솔 `도착`/`다음 장소` 2버튼 + 도착 별점·방문 사진 기록(임시 경유지 저장 포함)
 * 3) 가게 추가 검색창: 타이핑 중 자동 검색을 멈추고 키보드 검색/`검색` 버튼으로만 확정
 * 4) 동선 화면 `+/-` 옆 내 위치 버튼(가게 추가 시트 열림 때도 같은 자리에)
 * 5) 내 위치 버튼 두 번째 누름 = Face(나침반) 모드, 세 번째 = 추적 해제
 */
const SRC = fileURLToPath(new URL('..', import.meta.url));

function read(relative: string): string {
  return readFileSync(path.join(SRC, relative), 'utf8');
}

const tempStop = {
  id: 'route-temp:search:36.36710,127.42520',
  name: '  숩숩키친 대전용전동본점  ',
  category: '맛집',
  region: '용전동',
  address: '대전 대덕구 계족산로 1',
  sub_category: '한식',
  lat: 36.3671,
  lng: 127.4252,
  coord_accuracy: 'exact',
  source_url: 'https://place.map.kakao.com/123',
  source_platform: 'kakao_map',
  station: null,
  rating: 0,
  status: 'before',
  visited_at: null,
  visit_photos: [],
} as unknown as RoutePlace;

test('임시 경유지는 저장 요청 값으로 바뀌고, 도착 패치는 방문 상태·별점·날짜를 남긴다', () => {
  const payload = routeStopSavePayload(tempStop);
  assert.equal(payload.name, '숩숩키친 대전용전동본점');
  assert.equal(payload.category, '맛집');
  assert.equal(payload.lat, 36.3671);
  assert.equal(payload.lng, 127.4252);
  assert.equal(payload.coord_accuracy, 'exact');
  assert.equal(payload.source_url, 'https://place.map.kakao.com/123');

  const first = arrivalVisitPatch({ rating: 4, visitedAt: null, today: '2026-12-21' });
  assert.equal(first.visited, true);
  assert.equal(first.status, 'visited');
  assert.equal(first.rating, 4);
  assert.equal(first.visited_at, '2026-12-21');

  const revisit = arrivalVisitPatch({ rating: 9, visitedAt: '2026-11-03T12:00:00+09:00', today: '2026-12-21' });
  assert.equal(revisit.rating, 5, '별점은 0~5로 자른다');
  assert.equal(revisit.visited_at, '2026-11-03', '이미 있던 방문 날짜는 유지한다');
});

test('저장 응답을 동선 경유지로 합칠 때 좌표가 비면 이전 좌표를 지킨다', () => {
  const saved = {
    id: 'pl_real',
    name: '숩숩키친 대전용전동본점',
    category: '맛집',
    rating: 4,
    visited: true,
    status: 'visited',
    lat: null,
    lng: null,
    visit_photos: [{ id: 'ph_1' }],
    visit_photo_count: 1,
  } as unknown as Place;
  const merged = routePlaceFromSaved(tempStop, saved);
  assert.equal(merged.id, 'pl_real');
  assert.equal(merged.lat, 36.3671);
  assert.equal(merged.lng, 127.4252);
  assert.equal(merged.rating, 4);
  assert.equal(merged.visit_photos?.length, 1);
});

test('동선 편집: 임시 경유지 자리를 저장된 장소로 같은 순서에 바꾼다', () => {
  const a = { ...tempStop, id: 'a', name: 'A' };
  const b = { ...tempStop, id: 'b', name: 'B' };
  const c = { ...tempStop, id: 'c', name: 'C' };
  const state = routeEditState([a, b, c]);
  const saved = { ...tempStop, id: 'pl_b', name: 'B 저장됨', rating: 5 };
  const next = routeEditReducer(state, { type: 'replace', id: 'b', place: saved });
  assert.deepEqual(next.stops.map((stop) => stop.id), ['a', 'pl_b', 'c']);
  assert.equal(next.notice, state.notice);
});

test('이동 콘솔: 도착/다음 장소 버튼을 나누고 도착 기록 시트를 연결한다', () => {
  const consoleSource = read('components/RouteTravelConsole.tsx');
  assert.match(consoleSource, /<Text style=\{styles\.arriveText\}>도착<\/Text>/);
  assert.match(consoleSource, /<Text style=\{styles\.primaryText\}>\{primaryLabel\}<\/Text>/);
  assert.match(consoleSource, /const primaryLabel = isLast \? '동선 완료' : '다음 장소';/);
  assert.match(consoleSource, /<RouteArrivalSheet/);
  assert.match(consoleSource, /onStopUpdated=\{onStopUpdated\}/);
  assert.match(consoleSource, /showMyLocationControl=\{!finished\}/);
  assert.match(consoleSource, /setArrivalIndex\(safeIndex\)/);
});

test('도착 기록 시트: 별점·방문 사진을 기존 장소 기록 API로 저장하고 임시 경유지는 먼저 저장한다', () => {
  const sheet = read('components/RouteArrivalSheet.tsx');
  assert.match(sheet, /<StarRating/);
  assert.match(sheet, /<PhotoMemoField/);
  assert.match(sheet, /uploadVisitPhotoFromLibrary\(api, saved\.id\)/);
  assert.match(sheet, /api\s*\.createPlace\(routeStopSavePayload\(stop\), \{ reuseExisting: true \}\)/);
  assert.match(sheet, /api\.updatePlace\(saved\.id, patch\)/);
  assert.match(sheet, /const patch = arrivalVisitPatch\(/);
  assert.match(sheet, /refreshPlace\(updated, updated\.visit_photos \?\? photos\)/);
  assert.match(sheet, /withVisitPhotos\(place, nextPhotos\)/);
  assert.match(sheet, /onStopUpdated\(stopIdRef\.current, routePlaceFromSaved\(stop, merged\)\)/);

  const screen = read('screens/RouteScreen.tsx');
  assert.match(screen, /const handleStopUpdated = useCallback\(\(previousId: string, updated: RoutePlace\) => \{/);
  assert.match(screen, /dispatch\(\{ type: 'replace', id: previousId, place: updated \}\);/);
  assert.match(screen, /onStopUpdated=\{handleStopUpdated\}/);
  assert.match(screen, /onPlacesChanged\?\.\(\);/);
  assert.match(screen, /showMyLocationControl=\{showZoomControls\}/);

  const app = read('../App.tsx');
  assert.match(app, /onPlacesChanged=\{handleMapPlaceSaved\}/);
});

test('가게 추가 검색: 타이핑 중 자동 검색을 없애고 키보드 검색·검색 버튼으로만 부른다', () => {
  const picker = read('components/RouteAddPicker.tsx');
  assert.doesNotMatch(picker, /SEARCH_DEBOUNCE_MS/);
  assert.doesNotMatch(picker, /setTimeout\(/);
  assert.match(picker, /\bconst \[draft, setDraft\] = useState\(''\);/);
  assert.match(picker, /value=\{draft\}/);
  assert.match(picker, /onSubmitEditing=\{runSearch\}/);
  assert.match(picker, /returnKeyType="search"/);
  assert.match(picker, /accessibilityLabel=\{searching \? '가게 찾는 중' : '가게 검색'\}/);
  assert.match(picker, /<Text style=\{styles\.searchButtonText\}>검색<\/Text>/);
  assert.match(picker, /\}, \[api, lastStop, searchNonce, trimmedQuery\]\);/);
  assert.equal((picker.match(/\.searchPlaces\(/g) ?? []).length, 1, '검색 요청은 확정했을 때 한 곳에서만 보낸다');
  // 2026-12-21 글자 다이어트: 입력칸 아래 장황한 안내 한 줄을 없앴다.
  assert.doesNotMatch(picker, /다 쓴 뒤 검색을 누르면 찾아 드려요|지도를 눌러서 고른 곳도 추가할 수 있어요/);
});

test('내 위치 버튼: 한 번 Follow → 두 번째 Face(나침반) → 세 번째 추적 해제', () => {
  const map = read('components/PlaceMap.tsx');
  assert.match(map, /import type \{ Camera, LocationTrackingMode, NaverMapViewRef \}/);
  assert.match(map, /mapRef\.current\?\.setLocationTrackingMode\(mode\);/);
  assert.match(map, /if \(currentMode === 'Follow'\) \{[^}]*applyTrackingMode\('Face'\);/s);
  assert.match(map, /if \(currentMode === 'Face'\) \{[^}]*applyTrackingMode\('None'\);/s);
  assert.match(map, /applyTrackingMode\('Follow'\);/);
  assert.match(map, /name=\{trackingMode === 'Face' \? 'compass'/);
  assert.match(map, /showMyLocationControl && !showMapControls/);
  assert.match(map, /styles\.routeControls/);
  assert.match(map, /styles\.zoomPill/);
  assert.match(map, /onOptionChanged=\{\(\{ locationTrackingMode \}\) => \{/);
});
