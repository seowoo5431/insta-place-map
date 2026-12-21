import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ROUTE_NOTICE_DUPLICATE,
  ROUTE_NOTICE_MAX,
  ROUTE_NOTICE_MIN,
  addableCandidates,
  canAddStop,
  routeEditReducer,
  routeEditState,
} from './routeEdit';
import { ROUTE_MAX_STOPS, planRoute, type RouteStopLike } from './routePlanner';

function stop(id: string, lat: number, lng: number): RouteStopLike {
  return { id, name: `곳 ${id}`, lat, lng };
}

const one = stop('1', 36.3, 127.4);
const two = stop('2', 36.301, 127.401);
const three = stop('3', 36.303, 127.403);
const four = stop('4', 36.31, 127.41);
const five = stop('5', 36.304, 127.404);
const six = stop('6', 36.305, 127.405);
const seven = stop('7', 36.306, 127.406);

const base = () => routeEditState([one, two, three]);

test('위로·아래로: 한 칸씩 바꾸고, 끝에서는 그대로 둔다', () => {
  const down = routeEditReducer(base(), { type: 'moveDown', id: '1' });
  assert.deepEqual(down.stops.map((place) => place.id), ['2', '1', '3']);
  const up = routeEditReducer(down, { type: 'moveUp', id: '3' });
  assert.deepEqual(up.stops.map((place) => place.id), ['2', '3', '1']);
  // 첫 항목을 위로, 마지막 항목을 아래로 → 변화 없음.
  assert.deepEqual(
    routeEditReducer(base(), { type: 'moveUp', id: '1' }).stops.map((place) => place.id),
    ['1', '2', '3'],
  );
  assert.deepEqual(routeEditReducer(base(), { type: 'moveDown', id: '3' }).stops.map((place) => place.id), ['1', '2', '3']);
  // 없는 id 는 무시.
  assert.deepEqual(routeEditReducer(base(), { type: 'moveDown', id: '없음' }).stops, base().stops);
});

test('빼기: 두 곳만 남았으면 빼지 않고 한 줄 안내를 남긴다', () => {
  const twoLeft = routeEditState([one, two]);
  const blocked = routeEditReducer(twoLeft, { type: 'remove', id: '1' });
  assert.equal(blocked.stops.length, 2);
  assert.equal(blocked.notice, ROUTE_NOTICE_MIN);
  const removed = routeEditReducer(base(), { type: 'remove', id: '2' });
  assert.deepEqual(removed.stops.map((place) => place.id), ['1', '3']);
  assert.equal(removed.notice, null);
  // 안내는 다음 성공한 편집에서 지워진다.
  assert.equal(routeEditReducer(blocked, { type: 'clearNotice' }).notice, null);
  assert.equal(routeEditReducer(blocked, { type: 'moveDown', id: '1' }).notice, null);
});

test('추가: 이미 있으면 중복 안내, 6곳이면 가득 참 안내', () => {
  assert.equal(routeEditReducer(base(), { type: 'add', place: two }).notice, ROUTE_NOTICE_DUPLICATE);
  assert.equal(routeEditReducer(base(), { type: 'add', place: two }).stops.length, 3);

  const full = routeEditState([one, two, three, four, five, six]);
  assert.equal(full.stops.length, ROUTE_MAX_STOPS);
  const blocked = routeEditReducer(full, { type: 'add', place: seven });
  assert.equal(blocked.notice, ROUTE_NOTICE_MAX);
  assert.equal(blocked.stops.length, ROUTE_MAX_STOPS);
});

test('추가: 이동이 가장 짧아지는 자리에 끼워 넣는다', () => {
  const left = stop('l', 36.3, 127.4);
  const right = stop('r', 36.3, 127.42);
  const middle = stop('m', 36.3, 127.41);
  const state = routeEditState([left, right]);
  const next = routeEditReducer(state, { type: 'add', place: middle });
  assert.deepEqual(next.stops.map((place) => place.id), ['l', 'm', 'r']);
});

test('최적 순서: 출발점(첫 칸)은 그대로 두고 나머지를 다시 잇는다', () => {
  const messy = routeEditState([one, four, two, three]);
  const optimized = routeEditReducer(messy, { type: 'optimize' });
  assert.equal(optimized.stops[0]?.id, '1');
  assert.deepEqual(optimized.stops.map((place) => place.id), ['1', '2', '3', '4']);
  assert.equal(optimized.notice, null);
});

test('출발점 바꾸기: 고른 곳이 맨 앞으로 오고 나머지는 가까운 순', () => {
  const state = routeEditState([one, two, three, four]);
  const restarted = routeEditReducer(state, { type: 'setStart', id: '4' });
  assert.equal(restarted.stops[0]?.id, '4');
  assert.equal(restarted.stops.length, 4);
  // 4 → 3 → 2 → 1 (좌표가 일자로 놓여 있다).
  assert.deepEqual(restarted.stops.map((place) => place.id), ['4', '3', '2', '1']);
  assert.equal(restarted.notice, null);
  // 없는 id 면 그대로.
  assert.equal(routeEditReducer(state, { type: 'setStart', id: '없음' }), state);
});

test('다시 담기(reset): 새 목록으로 바꾸고 6곳을 넘으면 자른다', () => {
  const state = routeEditReducer(base(), { type: 'reset', stops: [one, two, three, four, five, six, seven] });
  assert.equal(state.stops.length, ROUTE_MAX_STOPS);
  assert.equal(state.notice, null);
});

test('2026-12-21 기본 최적: 추가·제거 뒤에는 최적 순서를 자동으로 잡는다', () => {
  // 출발점이 아닌 곳이 꼬여 있던 순서(A, C, B)에서도 추가하면 출발점을 고정한 최적 순서로 다시 잇는다.
  const scrambled = routeEditState([one, three, two]);
  const added = routeEditReducer(scrambled, { type: 'add', place: four });
  assert.equal(added.stops[0]?.id, '1', '출발점(첫 칸)은 그대로다');
  assert.deepEqual(
    added.stops.map((place) => place.id),
    planRoute([one, three, two, four], { startId: '1' }).stops.map((place) => place.id),
  );

  // 빼기 뒤에도 남은 곳을 출발점에 맞춰 최적 순서로 다시 잇는다(예전에는 꼬인 순서를 그대로 두었다).
  const messy = routeEditState([one, three, two, four]);
  const removed = routeEditReducer(messy, { type: 'remove', id: '4' });
  assert.deepEqual(removed.stops.map((place) => place.id), ['1', '2', '3']);

  // 출발점을 빼면 남은 첫 칸이 새 출발점이 된다.
  const removedStart = routeEditReducer(routeEditState([one, three, two]), { type: 'remove', id: '1' });
  assert.equal(removedStart.stops[0]?.id, '3');
  assert.deepEqual(removedStart.stops.map((place) => place.id), planRoute([three, two], { startId: '3' }).stops.map((place) => place.id));
});

test('2026-12-21 기본 최적: 수동으로 위·아래를 바꾼 직후에는 그 순서를 유지한다', () => {
  const manual = routeEditReducer(base(), { type: 'moveDown', id: '1' });
  assert.deepEqual(manual.stops.map((place) => place.id), ['2', '1', '3']);
  // 수동 편집은 다음 수동 편집에서도 다시 최적화하지 않는다.
  const manualAgain = routeEditReducer(manual, { type: 'moveUp', id: '3' });
  assert.deepEqual(manualAgain.stops.map((place) => place.id), ['2', '3', '1']);
  // 수동 버튼은 남아 있고, 누르면 출발점(첫 칸)을 고정한 최적 순서로 돌아간다.
  const optimized = routeEditReducer(manualAgain, { type: 'optimize' });
  assert.equal(optimized.stops[0]?.id, '2');
});

test('추가 목록: 담긴 곳은 뒤로 보내고, 담을 수 있는지 알려 준다', () => {
  const state = routeEditState([one, two]);
  const list = addableCandidates(state, [three, one, four]);
  assert.deepEqual(list.map((item) => item.place.id), ['3', '4', '1']);
  assert.deepEqual(list.map((item) => item.added), [false, false, true]);
  assert.equal(canAddStop(state, three), true);
  assert.equal(canAddStop(state, one), false);

  const full = routeEditState([one, two, three, four, five, six]);
  assert.equal(canAddStop(full, seven), false);
});
