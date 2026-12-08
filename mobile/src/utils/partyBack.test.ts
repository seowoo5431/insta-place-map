import test from 'node:test';
import assert from 'node:assert/strict';

import { partyBackTarget } from './partyBack';

/** 파티 상세에서 기기 뒤로가기는 파티 화면을 닫지 않고 목록으로 돌아간다. */
test('partyBackTarget: 상세 → 목록, 목록 → 닫기', () => {
  assert.equal(
    partyBackTarget({ calendarOpen: false, nameEditing: false, pickerOpen: false, hasPlan: false, detail: true }),
    'list',
  );
  assert.equal(
    partyBackTarget({ calendarOpen: false, nameEditing: false, pickerOpen: false, hasPlan: false, detail: false }),
    'close',
  );
});

test('partyBackTarget: 화면 안 오버레이를 한 단계씩 먼저 닫는다', () => {
  const base = { calendarOpen: false, nameEditing: false, pickerOpen: false, hasPlan: false, detail: true };
  assert.equal(partyBackTarget({ ...base, calendarOpen: true }), 'calendar');
  assert.equal(partyBackTarget({ ...base, nameEditing: true }), 'name');
  assert.equal(partyBackTarget({ ...base, pickerOpen: true }), 'picker');
  assert.equal(partyBackTarget({ ...base, hasPlan: true }), 'plan');
  // 여러 개가 겹쳐 있으면 위에 뜬 것부터.
  assert.equal(
    partyBackTarget({ ...base, calendarOpen: true, nameEditing: true, pickerOpen: true, hasPlan: true }),
    'calendar',
  );
});

/** 새 파티 시트·코드 입력 시트가 가장 위에 뜬다(달력 → 새 파티 → 코드 → 이름). */
test('partyBackTarget: 사진 뷰어를 다른 오버레이와 경로보다 먼저 닫는다', () => {
  const base = {
    calendarOpen: true,
    nameEditing: true,
    pickerOpen: true,
    hasPlan: true,
    detail: true,
    createOpen: true,
    codeOpen: true,
    tab: 'route' as const,
  };
  assert.equal(partyBackTarget({ ...base, photoViewerOpen: true }), 'photo');
});

test('partyBackTarget: 새 파티·코드 입력 시트를 먼저 닫는다', () => {
  const base = {
    calendarOpen: false,
    nameEditing: true,
    pickerOpen: true,
    hasPlan: true,
    detail: true,
    createOpen: true,
    codeOpen: true,
  };
  assert.equal(partyBackTarget(base), 'create');
  assert.equal(partyBackTarget({ ...base, createOpen: false }), 'code');
  assert.equal(partyBackTarget({ ...base, createOpen: false, codeOpen: false }), 'name');
});

/** 추억·동선 탭에서 뒤로가기는 파티를 닫지 않고 후보 탭으로 돌아간다. */
test('partyBackTarget: 다른 탭에서는 먼저 후보 탭으로', () => {
  const base = {
    calendarOpen: false,
    nameEditing: false,
    pickerOpen: false,
    hasPlan: false,
    detail: true,
  };
  assert.equal(partyBackTarget({ ...base, tab: 'route' }), 'tab');
  assert.equal(partyBackTarget({ ...base, tab: 'memories' }), 'tab');
  assert.equal(partyBackTarget({ ...base, tab: 'candidates' }), 'list');
  // 동선 결과 카드가 떠 있으면 카드부터 닫는다.
  assert.equal(partyBackTarget({ ...base, tab: 'route', hasPlan: true }), 'plan');
});
