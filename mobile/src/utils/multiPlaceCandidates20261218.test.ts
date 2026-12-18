import test from 'node:test';
import assert from 'node:assert/strict';

import {
  captionMentions,
  initialMultiSelection,
  multiCountLabel,
  splitSameAddressCandidates,
} from './multiPlaceCandidates20261218';

const item = (name: string, address: string | null) => ({ draft: { name, address } });

const CAPTION = `제주 맛집 3곳
1. 골목식당
📍 제주 제주시 관덕로 12
2. 모녀떡집
📍 제주 제주시 관덕로 12
3. 바다횟집
📍 제주 서귀포시 중정로 5`;

test('captionMentions: 띄어쓰기·대소문자를 무시하고 글에 나온 이름만 찾는다', () => {
  assert.equal(captionMentions('골목식당', CAPTION), true);
  assert.equal(captionMentions('모녀 떡집', CAPTION), true);
  assert.equal(captionMentions('없는가게', CAPTION), false);
  assert.equal(captionMentions('', CAPTION), false);
  assert.equal(captionMentions('골목식당', null), false);
});

test('D: 글에 없는 같은 주소 후보는 따로 묶는다(모녀떡집 사례)', () => {
  const items = [item('골목식당', '제주 제주시 관덕로 12'), item('바다횟집', '제주 서귀포시 중정로 5'), item('숨은분식', '제주 제주시 관덕로 12')];
  const groups = splitSameAddressCandidates(items, '제주 제주시 관덕로 12', CAPTION);
  assert.deepEqual(groups.main.map((entry) => entry.draft.name), ['골목식당', '바다횟집']);
  assert.deepEqual(groups.sameAddress.map((entry) => entry.draft.name), ['숨은분식']);
});

test('D: 글이 실제로 소개한 같은 주소 가게는 본 목록에 남긴다', () => {
  const items = [item('골목식당', '제주 제주시 관덕로 12'), item('모녀떡집', '제주 제주시 관덕로 12')];
  const groups = splitSameAddressCandidates(items, '제주 제주시 관덕로 12', CAPTION);
  assert.equal(groups.main.length, 2);
  assert.equal(groups.sameAddress.length, 0);
});

test('D: 대표 주소가 없으면 나누지 않는다(근거 없이 숨기지 않는다)', () => {
  const items = [item('골목식당', '제주 제주시 관덕로 12'), item('숨은분식', '제주 제주시 관덕로 12')];
  const groups = splitSameAddressCandidates(items, null, CAPTION);
  assert.equal(groups.main.length, 2);
  assert.equal(groups.sameAddress.length, 0);
});

test('D: 첫 체크 상태는 본 목록만 체크한다', () => {
  const selected = initialMultiSelection({ main: 2, sameAddress: 1 });
  assert.equal(selected[0], true);
  assert.equal(selected[1], true);
  assert.equal(selected[2], false);
});

test('D: 체크리스트가 전체 개수와 맞는지 알려 주고 남은 개수를 표시한다', () => {
  assert.deepEqual(multiCountLabel({ total: 5, shown: 5, remaining: 0 }), { summary: '5곳', more: null });
  assert.deepEqual(multiCountLabel({ total: 9, shown: 5, remaining: 4 }), {
    summary: '9곳 중 5곳',
    more: '아직 4곳 더 있어요',
  });
  assert.deepEqual(multiCountLabel({ total: 9, shown: 8, remaining: 0 }), {
    summary: '9곳 중 8곳',
    more: '아직 1곳 더 있어요',
  });
  assert.deepEqual(multiCountLabel({ total: null, shown: 4, remaining: 0 }), { summary: '4곳', more: null });
});
