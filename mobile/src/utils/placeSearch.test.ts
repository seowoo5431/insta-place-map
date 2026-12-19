import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ADD_PLACE_TABS,
  categoryForSearchItem,
  confirmedPlacePhone,
  searchItemDistanceLabel,
  searchItemRegion,
  searchItemAddress,
  searchItemSubtitle,
  searchItemToPayload,
  searchSummary,
  searchResultNumber,
  SEARCH_HINTS,
  SEARCH_LABELS,
} from './placeSearch';
import type { PlaceSearchItem } from '../api/types';

const KAKAO_ITEM: PlaceSearchItem = {
  name: '성심당 본점',
  lat: 36.3270541,
  lng: 127.4211523,
  address: '대전 중구 은행동 145-1',
  road_address: '대전 중구 대종로480번길 15',
  phone: '042-123-4567',
  place_url: 'http://place.map.kakao.com/1234567',
  kakao_place_url: 'http://place.map.kakao.com/1234567',
  category: '음식점 > 제과,베이커리',
  category_group: '카페',
  region: '대전',
  source: 'kakao',
  precision: 'exact',
};

test('전화번호는 상호와 번지가 일치하고 번호가 하나일 때만 표시한다', () => {
  const place = { name: '성심당 본점', address: '대전 중구 은행동 145-1' };
  assert.equal(confirmedPlacePhone(place, [KAKAO_ITEM]), '042-123-4567');
  assert.equal(confirmedPlacePhone({ ...place, address: '대전 중구 은행동 1451' }, [KAKAO_ITEM]), null);
  assert.equal(confirmedPlacePhone(place, [{ ...KAKAO_ITEM, precision: 'approx' }]), null);
  assert.equal(confirmedPlacePhone(place, [KAKAO_ITEM, { ...KAKAO_ITEM, phone: '042-555-5555' }]), null);
});

test('ADD_PLACE_TABS: 링크로 담기 | 직접 검색 두 갈래', () => {
  assert.deepEqual(
    ADD_PLACE_TABS.map((tab) => tab.label),
    ['링크로 담기', '직접 검색'],
  );
});

test('searchItemToPayload: 검색 결과를 정확한 좌표의 저장 요청으로 바꾼다', () => {
  const payload = searchItemToPayload(KAKAO_ITEM);
  assert.ok(payload);
  assert.equal(payload.name, '성심당 본점');
  assert.equal(payload.category, '카페');
  // 도로명 주소를 우선 저장한다.
  assert.equal(payload.address, '대전 중구 대종로480번길 15');
  assert.equal(payload.region, '대전');
  assert.equal(payload.lat, 36.3270541);
  assert.equal(payload.lng, 127.4211523);
  // 이미 좌표가 있으니 재지오코딩 없이 exact로 저장한다.
  assert.equal(payload.coord_accuracy, 'exact');
  assert.equal(payload.source_url, 'http://place.map.kakao.com/1234567');
  assert.equal(payload.source_platform, 'kakao_map');
});

test('searchItemToPayload: 좌표가 없으면 저장하지 않는다', () => {
  assert.equal(searchItemToPayload({ ...KAKAO_ITEM, lat: null }), null);
  assert.equal(searchItemToPayload({ ...KAKAO_ITEM, lng: null, lat: null }), null);
  assert.equal(searchItemToPayload({ ...KAKAO_ITEM, name: '   ' }), null);
});

test('searchItemToPayload: 동네 중심(approx)은 approx로 남기고 원본 링크가 없으면 비운다', () => {
  const payload = searchItemToPayload({
    name: '성수동',
    lat: 37.5445,
    lng: 127.0557,
    address: null,
    place_url: null,
    kakao_place_url: null,
    category: 'REGION',
    source: 'offline',
    precision: 'approx',
  });
  assert.ok(payload);
  assert.equal(payload.coord_accuracy, 'approx');
  assert.equal(payload.category, '기타');
  assert.equal(payload.address, null);
  assert.equal(payload.source_url, null);
  assert.equal(payload.source_platform, null);
});

test('categoryForSearchItem: 서버값 → 업종 문자열 → 기타 순서로 접는다', () => {
  assert.equal(categoryForSearchItem({ category: '음식점 > 카페', category_group: '카페' }), '카페');
  // 구버전 서버(category_group 없음)에서도 업종 문자열로 접는다.
  assert.equal(categoryForSearchItem({ category: '음식점 > 한식 > 국밥' }), '맛집');
  assert.equal(categoryForSearchItem({ category: '술집 > 이자카야' }), '술집');
  assert.equal(categoryForSearchItem({ category: '여행 > 숙박 > 호텔' }), '숙소');
  assert.equal(categoryForSearchItem({ category: null }), '기타');
});

test('searchItemSubtitle: 카테고리 · 도로명 주소를 한 줄로', () => {
  assert.equal(searchItemSubtitle(KAKAO_ITEM), '카페 · 대전 중구 대종로480번길 15');
  assert.equal(
    searchItemSubtitle({ ...KAKAO_ITEM, road_address: null, address: '대전 중구 은행동 145-1', region: null }),
    '카페 · 대전 중구 은행동 145-1',
  );
  assert.equal(
    searchItemSubtitle({ ...KAKAO_ITEM, road_address: null, address: null, category_group: '기타', precision: 'approx' }),
    '동네 중심',
  );
});

test('searchSummary: 0건이면 서버 안내, 없으면 기본 문구', () => {
  assert.equal(searchSummary(2), null);
  assert.equal(searchSummary(0, ['카카오 장소 검색을 쓰지 못했어요.']), '카카오 장소 검색을 쓰지 못했어요.');
  assert.equal(searchSummary(0, []), SEARCH_LABELS.none);
});

test('searchItemRegion: 서버가 준 동네 → 주소의 구 단위 순서로 쓴다', () => {
  assert.equal(searchItemRegion(KAKAO_ITEM), '대전');
  assert.equal(searchItemRegion({ ...KAKAO_ITEM, region: null }), '중구');
  assert.equal(searchItemRegion({ ...KAKAO_ITEM, region: null, road_address: null, address: null }), null);
});

test('searchItemDistanceLabel: 1km 아래는 m, 위는 km로 줄여 쓴다', () => {
  assert.equal(searchItemDistanceLabel({ distance: 570 }), '570m');
  assert.equal(searchItemDistanceLabel({ distance: 0 }), '1m');
  assert.equal(searchItemDistanceLabel({ distance: 1234 }), '1.2km');
  assert.equal(searchItemDistanceLabel({ distance: 12_400 }), '12km');
  assert.equal(searchItemDistanceLabel({ distance: null }), null);
  assert.equal(searchItemDistanceLabel({}), null);
});

test('searchResultNumber: 목록은 1번부터 센다', () => {
  assert.equal(searchResultNumber(0), '1');
  assert.equal(searchResultNumber(9), '10');
});

test('SEARCH_HINTS: 검색어를 넣기 전 눌러 볼 예시를 보여 준다', () => {
  assert.ok(SEARCH_HINTS.length >= 3);
  assert.ok(SEARCH_HINTS.every((hint) => hint.trim().length > 0));
});


test('검색 주소: 도로명 건물번호를 보존하며 빈 도로명은 지번으로 대신한다', () => {
  const detailed = { ...KAKAO_ITEM, road_address: ' 대전 중구 가상로 48 ', address: '대전 중구 예시동 17-2' };
  assert.equal(searchItemAddress(detailed), '대전 중구 가상로 48');
  assert.equal(searchItemAddress({ ...detailed, road_address: '  ' }), '대전 중구 예시동 17-2');
  assert.equal(searchItemAddress({ ...detailed, road_address: null, address: null }), null);
});
