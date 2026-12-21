import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 2026-12-21 서우 님 실기기 피드백(IMG_9895·IMG_9896) 회귀 검사.
 *
 * 1) 동선 '가게 추가' 시트 위로 지도 `+/-` 버튼이 시트 머리·닫기 버튼과 겹치던 문제 —
 *    시트 윗선(키보드 높이 포함)을 부모로 올려 지도 버튼을 그 위에 둔다.
 * 2) 동선에 ① 검색해서 추가(미저장 장소 포함) ② 지도 탭으로 추가.
 * 3) 이동 콘솔 — 위쪽 지도 + 아래쪽 넉넉한 콘솔 카드, 버튼 문구 `다음 장소`/`동선 완료`.
 */
const SRC = fileURLToPath(new URL('..', import.meta.url));

function read(relative: string): string {
  return readFileSync(path.join(SRC, relative), 'utf8');
}

test('검색 결과는 동선 전용 임시 경유지로 바뀐다(좌표 없으면 null)', async () => {
  const { routePlaceFromSearchItem, isTemporaryRouteStop } = await import('./routeStops');
  const place = routePlaceFromSearchItem({
    name: '숩숩키친 대전용전동본점',
    lat: 36.3671,
    lng: 127.4252,
    address: '대전 대덕구 계족산로 1',
    road_address: '대전 대덕구 계족산로 1',
    category: '음식점 > 한식',
    category_group: '맛집',
    region: '용전동',
    source: 'kakao',
    precision: 'exact',
    kakao_place_url: 'https://place.map.kakao.com/123',
  });
  assert.ok(place, '좌표가 있으면 동선 경유지를 만든다');
  assert.equal(place.name, '숩숩키친 대전용전동본점');
  assert.equal(place.category, '맛집');
  assert.equal(place.region, '용전동');
  assert.equal(place.lat, 36.3671);
  assert.equal(place.lng, 127.4252);
  assert.equal(place.has_coords, true);
  assert.deepEqual(place.photos, []);
  assert.ok(isTemporaryRouteStop(place.id), '저장소 id 와 겹치지 않는 임시 id');
  assert.ok(place.id.startsWith('route-temp:search:'));

  assert.equal(routePlaceFromSearchItem({ name: '좌표 없음', lat: null, lng: null, address: null, source: 'kakao', precision: 'approx' }), null);
  assert.equal(routePlaceFromSearchItem({ name: '범위 밖', lat: 999, lng: 127, address: null, source: 'kakao', precision: 'exact' }), null);
});

test('지도 탭은 이름표면 그 이름, 빈 곳이면 "지도에서 고른 곳"으로 경유지를 만든다', async () => {
  const { routePlaceFromMapTap, ROUTE_MAP_TAP_NAME, isTemporaryRouteStop } = await import('./routeStops');
  const blank = routePlaceFromMapTap({ caption: '', latitude: 36.36712, longitude: 127.42521 });
  assert.ok(blank);
  assert.equal(blank.name, ROUTE_MAP_TAP_NAME);
  assert.equal(blank.region, '36.36712, 127.42521');
  assert.equal(blank.category, '기타');
  assert.equal(blank.coord_accuracy, 'manual');
  assert.ok(isTemporaryRouteStop(blank.id));

  const symbol = routePlaceFromMapTap({ caption: '성심당', latitude: 36.3275, longitude: 127.427 });
  assert.ok(symbol);
  assert.equal(symbol.name, '성심당');
  assert.equal(symbol.coord_accuracy, 'exact');
  assert.notEqual(symbol.id, blank.id, '이름표와 빈 곳은 id 가 다르다');

  const sameSymbol = routePlaceFromMapTap({ caption: '성심당', latitude: 36.3275, longitude: 127.427 });
  assert.equal(sameSymbol?.id, symbol.id, '같은 이름표를 다시 눌러도 같은 경유지');

  assert.equal(routePlaceFromMapTap({ caption: '', latitude: Number.NaN, longitude: 127 }), null);
});

test('검색어는 저장 장소의 이름·카테고리·동네·주소에 걸리고, 저장소 중복은 검색 결과에서 뺀다', async () => {
  const { filterSavedByQuery, excludeSavedSearchResults, routePlaceFromSearchItem, nearbyRouteStop, routeAddDistanceLabel } =
    await import('./routeStops');
  const saved = [
    { name: '레시피제과', category: '카페' as const, region: '대전', address: '대전 대덕구 법동 1' },
    { name: '술술키친', category: '맛집' as const, region: '용전동', address: '대전 대덕구 용전동 2' },
  ];
  assert.deepEqual(filterSavedByQuery(saved, '레시피').map((place) => place.name), ['레시피제과']);
  assert.deepEqual(filterSavedByQuery(saved, '맛집 대전').map((place) => place.name), ['술술키친']);
  assert.deepEqual(filterSavedByQuery(saved, '없는집'), []);
  assert.equal(filterSavedByQuery(saved, '   ').length, 2);

  const savedPlace = routePlaceFromSearchItem({
    name: '레시피제과', lat: 36.3671, lng: 127.4252, address: '대전 대덕구 법동 1', source: 'kakao', precision: 'exact',
  });
  const otherBranch = routePlaceFromSearchItem({
    name: '레시피제과', lat: 36.35, lng: 127.38, address: '대전 서구 둔산동 99', source: 'kakao', precision: 'exact',
  });
  const fresh = routePlaceFromSearchItem({
    name: '성심당', lat: 36.3275, lng: 127.427, address: '대전 중구 은행동 1', source: 'kakao', precision: 'exact',
  });
  assert.ok(savedPlace && otherBranch && fresh);
  const kept = excludeSavedSearchResults([savedPlace, otherBranch, fresh, fresh], [savedPlace]);
  assert.deepEqual(kept.map((place) => place.name), ['레시피제과', '성심당'], '같은 이름·같은 자리 저장분과 중복 결과만 빠진다');

  const stops = [{ id: 'a', lat: 36.3671, lng: 127.4252 }];
  assert.equal(nearbyRouteStop(stops, { lat: 36.36712, lng: 127.42525 })?.id, 'a');
  assert.equal(nearbyRouteStop(stops, { lat: 36.368, lng: 127.4252 }), null);

  assert.equal(routeAddDistanceLabel(940), '+940m');
  assert.equal(routeAddDistanceLabel(1240), '+1.2km');
});

test('동선 화면: 시트(키보드 포함) 윗선 위로 지도 버튼을 올리고, 지도 탭으로 여기를 추가한다', () => {
  const screen = read('screens/RouteScreen.tsx');
  assert.match(screen, /const visibleSheetInset = pickerOpen \? \(pickerInset \|\| pickerFallbackInset\) : sheetHeight;/);
  assert.match(screen, /controlsBottom=\{visibleSheetInset \+ spacing\.md\}/);
  assert.match(screen, /showZoomControls=\{showZoomControls\}/);
  assert.match(screen, /onPressBackground=\{\(point\) => pickOnMap\(/);
  assert.match(screen, /onTapSymbol=\{pickOnMap\}/);
  assert.match(screen, /pickedPoint=\{mapPick \?/);
  assert.match(screen, /지도를 눌러서 고른 곳도 추가할 수 있어요|여기를 동선에 추가/);
  assert.match(screen, /<Text style=\{styles\.pickBannerButtonText\}>여기를 동선에 추가<\/Text>/);
  assert.match(screen, /onSheetInsetChange=\{setPickerInset\}/);
  assert.match(screen, /opacity: pickerOpen \? 0 : 1/, '가게 추가 시트가 열리면 아래 본 시트는 숨긴다(짧은 시트가 위로 비치지 않게)');
  assert.match(screen, /api=\{api\}/);
});

test('가게 추가 시트: 저장 장소 필터 + 장소 검색 API + 지도 탭을 막지 않는다', () => {
  const picker = read('components/RouteAddPicker.tsx');
  assert.match(picker, /pointerEvents="box-none"/, '시트 바깥 지도를 탭할 수 있어야 한다');
  assert.doesNotMatch(picker, /accessibilityLabel="가게 추가 닫기"[^>]*containerStyle=\{styles\.scrim\}/);
  assert.match(picker, /api\s*\.searchPlaces\(trimmedQuery, 6, \{/);
  assert.match(picker, /routePlaceFromSearchItem\(item\)/);
  assert.match(picker, /excludeSavedSearchResults\(results,/);
  assert.match(picker, /routePlaceMatchesQuery\(candidate\.place, trimmedQuery\)/);
  assert.match(picker, /<TextInput/);
  assert.match(picker, /onSheetInsetChange\?\.\(keyboardHeight \+ measuredHeight\)/);
  assert.match(picker, /bottom: keyboardHeight/);
});

test('지도: 번호 배지는 실제 번호(badge)를 쓰고, 탭한 지점을 미리 핀으로 보여 준다', () => {
  const map = read('components/PlaceMap.tsx');
  assert.match(map, /badge\?: number;/);
  assert.match(map, /stop\.badge/);
  assert.match(map, /pickedPoint\?:/);
  assert.match(map, /pickedPoint \? \{|pickedPoint \? </);
});

test('이동 콘솔: 위쪽 지도 + 아래쪽 콘솔 카드, 버튼은 "다음 장소"/"동선 완료"', () => {
  const consoleSource = read('components/RouteTravelConsole.tsx');
  assert.match(consoleSource, /<PlaceMap<RoutePlace>/);
  assert.match(consoleSource, /route=\{\{/);
  assert.match(consoleSource, /routeDirectionPaths/);
  assert.match(consoleSource, /mapHeight/);
  assert.match(consoleSource, /const primaryLabel = isLast \? '동선 완료' : '다음 장소';/);
  assert.match(consoleSource, /<Text style=\{styles\.primaryText\}>\{primaryLabel\}<\/Text>/);
  assert.doesNotMatch(consoleSource, /도착 ·/, '`도착 · ` 문구는 뺀다');
  assert.match(consoleSource, /console: \{\s*flex: 1,/);
});
