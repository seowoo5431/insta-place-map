import test from 'node:test';
import assert from 'node:assert/strict';

import {
  MENU_FORMAT_HINT,
  MENU_UNREAD_HINT,
  categoryDetailText,
  coordinateCaption,
  editedReviewFields,
  keepsCategoryDetail,
  menuFieldHint,
  searchNoticeText,
  showMapChrome,
  type SearchNotice,
} from './copyConsistency20261218';

/**
 * 7차 A·B·D 회귀 — 화면에 남은 문구가 지금 입력과 어긋나지 않는지.
 *
 * 구름이가 6차 캡처에서 직접 본 두 장면이 출발점이다.
 * - 07: 대표 메뉴 칸 아래에 "메뉴 정보를 찾지 못했어요…"가 남아 있었다(당시 그 칸은 실제로 비어 있었고,
 *   `팡도르 7,000원`은 placeholder 였다 — 그래서 예시임이 보이도록 `예) `를 붙였다).
 * - 06: 주소가 `확인됨`이고 값도 있는데 "후보를 찾지 못했어요. 동네 이름을 함께 넣어 보세요."가 남아 있었다.
 *   원인은 앱이 초안을 보고 스스로 돌린 주소 검색의 결과 문장을, 주소·좌표가 확정된 뒤에도 그대로 들고 있던 것.
 */

// ── A. 대표 메뉴 칸 ─────────────────────────────────────────────
test('대표 메뉴: 칸이 비어 있고 서버가 못 읽었을 때만 "못 읽었다"를 말한다', () => {
  assert.equal(menuFieldHint('', true), MENU_UNREAD_HINT);
  assert.equal(menuFieldHint('   \n ', true), MENU_UNREAD_HINT);
});

test('대표 메뉴: 값이 있으면 그 문구는 즉시 사라지고 입력 방법 안내로 바뀐다', () => {
  assert.equal(menuFieldHint('팡도르 7,000원', true), MENU_FORMAT_HINT);
  assert.notEqual(menuFieldHint('팡도르 7,000원', true), MENU_UNREAD_HINT);
});

test('대표 메뉴: 서버가 못 읽은 항목이 아니면 빈 칸에도 그 문구를 쓰지 않는다', () => {
  assert.equal(menuFieldHint('', false), MENU_FORMAT_HINT);
});

// ── A. 주소 검색 안내 ───────────────────────────────────────────
const NOT_FOUND: SearchNotice = { text: '후보를 찾지 못했어요. 동네 이름을 함께 넣어 보세요.', auto: true };

test('주소: 자동 검색의 "후보를 찾지 못했어요"는 주소·좌표가 확정되면 사라진다(06 캡처 회귀)', () => {
  const settled = { coordsOk: true, address: '서울 성동구 아차산로9길 8', addressNeedsReview: false };
  assert.equal(searchNoticeText(NOT_FOUND, settled), null);
});

test('주소: 아직 위치를 못 잡았으면 자동 검색 안내는 그대로 보여 준다', () => {
  assert.equal(
    searchNoticeText(NOT_FOUND, { coordsOk: false, address: '', addressNeedsReview: true }),
    NOT_FOUND.text,
  );
  assert.equal(
    searchNoticeText(NOT_FOUND, { coordsOk: true, address: '서울 중구 을지로3가', addressNeedsReview: true }),
    NOT_FOUND.text,
  );
});

test('주소: 사용자가 직접 누른 검색의 결과는 확정된 뒤에도 숨기지 않는다', () => {
  const manual: SearchNotice = { text: '후보를 찾지 못했어요. 동네 이름을 함께 넣어 보세요.', auto: false };
  assert.equal(
    searchNoticeText(manual, { coordsOk: true, address: '서울 성동구 아차산로9길 8', addressNeedsReview: false }),
    manual.text,
  );
});

test('주소: 안내가 없으면 아무것도 그리지 않는다', () => {
  assert.equal(searchNoticeText(null, { coordsOk: true, address: '서울', addressNeedsReview: false }), null);
});

// ── A 전수 확인. 세부 업종 ────────────────────────────────────
test('세부 업종: 카테고리를 서버 초안과 다르게 고르면 보이지도 저장되지도 않는다', () => {
  assert.equal(categoryDetailText('카페', '맛집', '베이커리·브런치'), null);
  assert.equal(keepsCategoryDetail('카페', '맛집', '베이커리·브런치'), false);
});

test('세부 업종: 초안 그대로면 지금처럼 보여 주고 저장한다', () => {
  assert.equal(categoryDetailText('카페', '카페', '베이커리·브런치'), '세부 업종: 베이커리·브런치');
  assert.equal(keepsCategoryDetail('카페', '카페', '베이커리·브런치'), true);
});

test('세부 업종: 값이 없으면 문장도 저장도 없다', () => {
  assert.equal(categoryDetailText('카페', '카페', null), null);
  assert.equal(categoryDetailText('카페', '카페', '  '), null);
  assert.equal(keepsCategoryDetail('카페', '카페', null), false);
});

// ── A 전수 확인. 사용자가 고친 칸의 "확인 필요" 배지 ──────────
const BASE_FIELDS = {
  name: '을지작업장', region: '을지로3가', address: '', latText: '37.5663', lngText: '126.9912',
};

test('배지: 사용자가 주소를 채우면 주소의 "확인 필요"는 배지에서 빠진다(06 캡처의 ":확인됨" 바로가기)', () => {
  const values = { ...BASE_FIELDS, address: '서울 중구 을지로3가 12' };
  assert.deepEqual(editedReviewFields(['address', 'coords', 'menus'], BASE_FIELDS, values, true), ['coords', 'menus']);
});

test('배지: 손대지 않은 칸의 "확인 필요"는 그대로 남긴다', () => {
  assert.deepEqual(editedReviewFields(['address', 'coords'], BASE_FIELDS, { ...BASE_FIELDS }, false), ['address', 'coords']);
});

test('배지: 좌표를 고쳐도 지금 좌표가 성립하지 않으면 좌표 배지는 남긴다', () => {
  const values = { ...BASE_FIELDS, latText: '37.5' };
  assert.deepEqual(editedReviewFields(['coords'], BASE_FIELDS, values, false), ['coords']);
  assert.deepEqual(editedReviewFields(['coords'], BASE_FIELDS, values, true), []);
});

test('배지: 상호명·동네를 고치면 그 칸 배지만 빠지고, 공백만 다른 경우는 안 고친 것으로 본다', () => {
  const edited = { ...BASE_FIELDS, name: '을지작업장 본점', region: '서울 중구 을지로3가' };
  assert.deepEqual(editedReviewFields(['name', 'region', 'address'], BASE_FIELDS, edited, true), ['address']);
  assert.deepEqual(editedReviewFields(['name'], BASE_FIELDS, { ...BASE_FIELDS, name: ' 을지작업장 ' }, true), ['name']);
});

// ── B. 미니 지도 미리보기의 원시 좌표 ────────────────────────
test('미니 지도: 원시 좌표 숫자 대신 사람이 읽는 말을 쓴다', () => {
  assert.equal(coordinateCaption('exact'), '가게 위치에 표시돼요');
  assert.equal(coordinateCaption('approx'), '동네 중심에 표시돼요');
  assert.equal(coordinateCaption('manual'), '직접 넣은 좌표에 표시돼요');
  assert.equal(coordinateCaption(null), '좌표로 표시한 위치예요');
  for (const value of [coordinateCaption('exact'), coordinateCaption('approx'), coordinateCaption('manual')]) {
    assert.equal(/\d/.test(value), false, `좌표 숫자가 남아 있다: ${value}`);
  }
});

// ── D. 빈 지도에서는 검색창과 필터 칩을 함께 숨긴다 ──────────
const EMPTY_MAP = {
  placeCount: 0, loading: false, query: '', mapSearching: false, hasFilters: false, error: false,
};

test('빈 상태: 저장한 곳이 0곳이면 검색창·필터 칩 줄을 함께 숨긴다(05 캡처 회귀)', () => {
  assert.equal(showMapChrome(EMPTY_MAP), false);
});

test('빈 상태: 불러오는 중·검색 중·필터·오류일 때는 칩을 남긴다(빠져나갈 길이 필요하다)', () => {
  assert.equal(showMapChrome({ ...EMPTY_MAP, loading: true }), true);
  assert.equal(showMapChrome({ ...EMPTY_MAP, mapSearching: true }), true);
  assert.equal(showMapChrome({ ...EMPTY_MAP, query: '성수' }), true);
  assert.equal(showMapChrome({ ...EMPTY_MAP, hasFilters: true }), true);
  assert.equal(showMapChrome({ ...EMPTY_MAP, error: true }), true);
});

test('빈 상태: 장소가 있으면 늘 그린다', () => {
  assert.equal(showMapChrome({ ...EMPTY_MAP, placeCount: 6 }), true);
});
