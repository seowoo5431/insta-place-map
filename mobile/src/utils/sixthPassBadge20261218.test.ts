import test from 'node:test';
import assert from 'node:assert/strict';

import { displayReviewFields, hasDisplayReview } from './evidence';

/**
 * 6차 A 회귀 — 5차 실측 30건(`work/5차/a_results_00|10|20.json`)의 `needs_review` 를
 * 그대로 넣고, 화면에 뜨는 배지 건수가 19건 → 3건으로 줄어드는지 센다.
 *
 * 실측 조건: 2026-12-17 실서버(`https://pinmap-api.onrender.com`) 추출 30건
 * (링크 25 + 캡션 5, 카페 6건 포함). 아래 값은 그 응답의 `needs_review`·좌표 유무만 옮긴 것이다.
 */
type MeasuredPlace = {
  id: string;
  has_coords: boolean;
  needs_review: string[];
};

const MEASURED_30: MeasuredPlace[] = [
  { id: 'link-004', has_coords: true, needs_review: ['menus'] },
  { id: 'link-009', has_coords: true, needs_review: [] },
  { id: 'link-014', has_coords: true, needs_review: [] },
  { id: 'link-019', has_coords: true, needs_review: ['menus'] },
  { id: 'link-024', has_coords: true, needs_review: [] },
  { id: 'link-029', has_coords: true, needs_review: [] },
  { id: 'link-001', has_coords: true, needs_review: [] },
  { id: 'link-002', has_coords: true, needs_review: ['menus'] },
  { id: 'link-003', has_coords: true, needs_review: [] },
  { id: 'link-005', has_coords: true, needs_review: ['menus'] },
  { id: 'link-006', has_coords: true, needs_review: ['menus'] },
  { id: 'link-007', has_coords: true, needs_review: [] },
  { id: 'link-008', has_coords: true, needs_review: ['menus'] },
  { id: 'link-010', has_coords: true, needs_review: ['menus'] },
  { id: 'link-011', has_coords: true, needs_review: [] },
  { id: 'link-012', has_coords: true, needs_review: [] },
  { id: 'link-013', has_coords: true, needs_review: ['menus'] },
  { id: 'link-015', has_coords: true, needs_review: ['menus'] },
  { id: 'link-016', has_coords: true, needs_review: ['menus'] },
  { id: 'link-017', has_coords: true, needs_review: ['address', 'menus', 'coords'] },
  { id: 'link-018', has_coords: true, needs_review: ['name', 'menus'] },
  { id: 'link-020', has_coords: true, needs_review: ['menus'] },
  { id: 'link-021', has_coords: true, needs_review: ['menus'] },
  { id: 'link-022', has_coords: true, needs_review: [] },
  { id: 'link-023', has_coords: true, needs_review: ['menus'] },
  { id: 'cap-카페', has_coords: true, needs_review: ['menus'] },
  { id: 'cap-술집', has_coords: true, needs_review: [] },
  { id: 'cap-tower', has_coords: true, needs_review: ['name', 'menus'] },
  { id: 'cap-cheomseongdae', has_coords: true, needs_review: ['menus'] },
  { id: 'cap-seongsan', has_coords: true, needs_review: ['menus'] },
];

test('menus 만 걸린 장소에는 배지가 없다 (5차 30건 중 16건)', () => {
  const menusOnly = MEASURED_30.filter(
    (place) => place.needs_review.length > 0 && displayReviewFields(place.needs_review).length === 0,
  );
  assert.equal(menusOnly.length, 16);
  for (const place of menusOnly) {
    assert.deepEqual(place.needs_review, ['menus'], place.id);
    assert.equal(hasDisplayReview(place.needs_review), false, place.id);
  }
});

test('name + menus 는 name 배지만 남는다 (2건)', () => {
  const nameCases = MEASURED_30.filter((place) => place.needs_review.includes('name'));
  assert.equal(nameCases.length, 2);
  for (const place of nameCases) {
    assert.deepEqual(displayReviewFields(place.needs_review), ['name'], place.id);
  }
});

test('30건 배지 건수: 19건 → 3건', () => {
  const before = MEASURED_30.filter((place) => place.needs_review.length > 0).length;
  const after = MEASURED_30.filter((place) => hasDisplayReview(place.needs_review)).length;
  assert.equal(before, 19);
  assert.equal(after, 3);
  assert.deepEqual(
    MEASURED_30.filter((place) => hasDisplayReview(place.needs_review)).map((place) => place.id),
    ['link-017', 'link-018', 'cap-tower'],
  );
  // 좌표가 있는데 coords 가 이유에 남은 1건은 그대로 배지를 유지한다(좌표 보정 필요).
  const coordsCase = MEASURED_30.find((place) => place.id === 'link-017');
  assert.deepEqual(displayReviewFields(coordsCase?.needs_review), ['address', 'coords']);
});
