import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BLINK_CLOSE,
  DANCE_BOUNCE_Y,
  DANCE_DURATION,
  DANCE_REPEAT_INTERVAL,
  DANCE_SHIFT_X,
  DANCE_SQUASH_X,
  DANCE_START_DELAY,
  DANCE_STRETCH_Y,
  DANCE_SWAY_DEG,
  danceFrame,
  danceTimeline,
  danceTimelineDuration,
  shouldDance,
  BLINK_DURATION,
  BLINK_HOLD,
  BLINK_MAX_INTERVAL,
  BLINK_MIN_INTERVAL,
  BLINK_OPEN,
  BREATHE_DURATION,
  BREATHE_RISE,
  BREATHE_SCALE,
  ENTER_FROM_SCALE,
  IDLE_SWAY_DEG,
  NEXT_BLINK_FALLBACK,
  PLANT_JUMP_Y,
  PLANT_POP,
  SEARCH_PEEK_Y,
  SEARCH_SHIFT_X,
  SEARCH_TILT_DEG,
  TAP_DURATION,
  TAP_POP_SCALE,
  TAP_WIGGLE_DEG,
  blinkTimeline,
  blinkTimelineDuration,
  idleSway,
  nextBlinkDelay,
  plantFrame,
  searchFrame,
  shouldBlink,
  shouldReactToTap,
  tapFrame,
  tapTimeline,
  tapTimelineDuration,
} from './characterAnimation';

/**
 * 캐릭터 모션 회귀 검사.
 *
 * 땅콩이는 마이크로 인터랙션 톤을 지킨다: 눈에 보이되(작은 크기에서도) 과하지 않은 범위,
 * 절제된 리듬(1.6초 숨쉬기, 4.5초마다 다시 추는 춤), 동작 줄이기면 완전 정지.
 * 숫자가 바뀌면 여기서 "보이는가 / 과하지 않은가"를 함께 확인한다.
 */

test('blink: idle 이고 애니메이션이 켜져 있을 때만 깜빡인다', () => {
  assert.equal(shouldBlink('idle', true), true);
  assert.equal(shouldBlink('idle', false), false);
  assert.equal(shouldBlink('searching', true), false);
  assert.equal(shouldBlink('planting', true), false);
  assert.equal(shouldBlink('calm_error', true), false);
});

test('blink: 다음 깜빡임 간격은 2.5~3.5초 사이', () => {
  assert.equal(nextBlinkDelay(() => 0), BLINK_MIN_INTERVAL);
  assert.equal(nextBlinkDelay(() => 1), BLINK_MAX_INTERVAL);
  assert.equal(nextBlinkDelay(() => 0.5), Math.round((BLINK_MIN_INTERVAL + BLINK_MAX_INTERVAL) / 2));

  const middle = nextBlinkDelay(() => 0.37);
  assert.ok(middle > BLINK_MIN_INTERVAL && middle < BLINK_MAX_INTERVAL, `범위 밖: ${middle}`);
});

test('blink: 범위를 벗어난 난수도 안전한 간격으로 자른다', () => {
  assert.equal(nextBlinkDelay(() => -3), BLINK_MIN_INTERVAL);
  assert.equal(nextBlinkDelay(() => 42), BLINK_MAX_INTERVAL);
  assert.equal(nextBlinkDelay(() => Number.NaN), NEXT_BLINK_FALLBACK);
  assert.equal(NEXT_BLINK_FALLBACK, BLINK_MIN_INTERVAL);
});

test('blink: 한 번의 깜빡임은 감기·머무름·뜨기 합 140ms', () => {
  const timeline = blinkTimeline();
  assert.equal(timeline.length, 3);
  assert.deepEqual(timeline[0], { kind: 'opacity', toValue: 1, duration: BLINK_CLOSE });
  assert.deepEqual(timeline[1], { kind: 'hold', duration: BLINK_HOLD });
  assert.deepEqual(timeline[2], { kind: 'opacity', toValue: 0, duration: BLINK_OPEN });
  assert.equal(blinkTimelineDuration(), BLINK_DURATION);
  assert.equal(BLINK_DURATION, 140);

  // 뜨는 시간이 0이면 그림이 '툭' 바뀌어 깜빡임으로 보이지 않는다.
  assert.ok(BLINK_CLOSE > 0 && BLINK_OPEN > 0);
  assert.ok(BLINK_HOLD > 0);
});

test('motion: 숨쉬기는 보이되 과하지 않다(1.07배·5px·1.6초)', () => {
  // 38px 미니 땅콩에서 1.07배는 2.7px 차이라 눈으로 확인된다. 1.10배를 넘으면 커 보인다.
  assert.ok(BREATHE_SCALE >= 1.06 && BREATHE_SCALE <= 1.09, `숨쉬기 배율: ${BREATHE_SCALE}`);
  assert.ok(BREATHE_RISE >= 4 && BREATHE_RISE <= 6, `숨쉬기 상승: ${BREATHE_RISE}`);
  assert.ok(BREATHE_DURATION >= 1400 && BREATHE_DURATION <= 1800, `숨쉬기 박자: ${BREATHE_DURATION}`);
  assert.ok(IDLE_SWAY_DEG >= 1.5 && IDLE_SWAY_DEG <= 3, `갸우뚱 각도: ${IDLE_SWAY_DEG}`);
  assert.ok(ENTER_FROM_SCALE > 0.8 && ENTER_FROM_SCALE < 1, `시작 크기 이상: ${ENTER_FROM_SCALE}`);
});

test('idleSway: 오른쪽 끝 → 제자리 → 왼쪽 끝, ±2.2도 안', () => {
  assert.equal(idleSway(0), 0);
  assert.equal(idleSway(0.25), IDLE_SWAY_DEG);
  assert.equal(idleSway(0.5), 0);
  assert.equal(idleSway(0.75), -IDLE_SWAY_DEG);
  for (let index = 0; index <= 40; index += 1) {
    assert.ok(Math.abs(idleSway(index / 40)) <= IDLE_SWAY_DEG + 1e-9);
  }
  // 범위를 벗어난 입력도 안전하게 자른다.
  assert.equal(idleSway(-1), idleSway(0));
  assert.equal(idleSway(2), idleSway(0));
  assert.equal(idleSway(Number.NaN), 0);
});

test('searching: 돋보기를 든 채 좌우로만 기웃(±3px·±4도·4px)', () => {
  assert.deepEqual(searchFrame(0), { x: 0, rotate: 0, y: 0, scale: 1 });
  const right = searchFrame(0.25);
  assert.equal(right.x, SEARCH_SHIFT_X);
  assert.equal(right.rotate, SEARCH_TILT_DEG);
  assert.equal(right.y, -SEARCH_PEEK_Y);
  assert.equal(searchFrame(0.75).x, -SEARCH_SHIFT_X);
  for (let index = 0; index <= 40; index += 1) {
    const frame = searchFrame(index / 40);
    assert.ok(Math.abs(frame.x) <= SEARCH_SHIFT_X + 1e-9);
    assert.ok(Math.abs(frame.rotate) <= SEARCH_TILT_DEG + 1e-9);
    assert.ok(frame.y <= 0 && frame.y >= -SEARCH_PEEK_Y - 1e-9);
  }
});

test('planting: 10px 점프 + 8% 부풀기, 제자리로 돌아온다', () => {
  assert.deepEqual(plantFrame(0), { x: 0, rotate: 0, y: 0, scale: 1 });
  const peak = plantFrame(0.5);
  assert.equal(peak.y, -PLANT_JUMP_Y);
  assert.equal(peak.scale, 1 + PLANT_POP);
  assert.ok(peak.scale > 1 && peak.scale <= 1.1, '과하게 부풀지 않는다');
  assert.deepEqual(plantFrame(1), { x: 0, rotate: 0, y: 0, scale: 1 });
});

// --------------------------------------------------------------------------- //
// 엉덩이춤 (로그인·회원가입 첫 화면)
// --------------------------------------------------------------------------- //
test('dance: 애니메이션이 켜진 idle 에서만, dance 를 켰을 때 춘다', () => {
  assert.equal(shouldDance(true, 'idle', true), true);
  assert.equal(shouldDance(true, 'idle', false), false); // 동작 줄이기
  assert.equal(shouldDance(false, 'idle', true), false); // 기본은 추지 않음
  assert.equal(shouldDance(true, 'searching', true), false);
  assert.equal(shouldDance(true, 'calm_error', true), false);
});

test('dance: 0.5초 서 있다가 추기 시작한다', () => {
  assert.ok(DANCE_START_DELAY >= 400 && DANCE_START_DELAY <= 700, String(DANCE_START_DELAY));
});

test('dance: 타임라인은 1↔0 왕복 2회, 총 1.6초', () => {
  assert.deepEqual(
    danceTimeline().map((step) => step.toValue),
    [1, 0, 1, 0],
  );
  assert.equal(danceTimelineDuration(), DANCE_DURATION);
  assert.equal(DANCE_DURATION, 1600);
});

test('dance: 멈춘 뒤 4.5초마다 다시 춘다', () => {
  assert.ok(DANCE_REPEAT_INTERVAL >= 4000 && DANCE_REPEAT_INTERVAL <= 5000, String(DANCE_REPEAT_INTERVAL));
});

test('dance: 한 박자 안에서 오른쪽 끝 → 제자리 → 왼쪽 끝', () => {
  const start = danceFrame(0);
  assert.deepEqual(start, { x: 0, rotate: 0, y: 0, scaleX: 1, scaleY: 1 });

  const right = danceFrame(0.25);
  assert.equal(right.x, DANCE_SHIFT_X);
  assert.equal(right.rotate, DANCE_SWAY_DEG);
  assert.equal(right.y, -DANCE_BOUNCE_Y);

  const left = danceFrame(0.75);
  assert.equal(left.x, -DANCE_SHIFT_X);
  assert.equal(left.rotate, -DANCE_SWAY_DEG);

  assert.deepEqual(danceFrame(0.5), { x: 0, rotate: 0, y: 0, scaleX: 1, scaleY: 1 });
});

test('dance: 뜰 때는 살짝 길쭉(스트레치)하고 부피는 거의 그대로', () => {
  const peak = danceFrame(0.25);
  assert.equal(peak.scaleX, 1 - DANCE_SQUASH_X);
  assert.equal(peak.scaleY, 1 + DANCE_STRETCH_Y);
  assert.ok(peak.scaleX < 1 && peak.scaleY > 1, '가로로 줄고 세로로 늘어난다');
  assert.ok(Math.abs(peak.scaleX * peak.scaleY - 1) < 0.02, '부피는 거의 유지');
});

test('dance: 흔들림은 마이크로 범위(±8px·±9deg·5px 이내)', () => {
  assert.ok(DANCE_SHIFT_X <= 8, String(DANCE_SHIFT_X));
  assert.ok(DANCE_SWAY_DEG <= 9, String(DANCE_SWAY_DEG));
  assert.ok(DANCE_BOUNCE_Y <= 5, String(DANCE_BOUNCE_Y));
  for (let index = 0; index <= 40; index += 1) {
    const frame = danceFrame(index / 40);
    assert.ok(Math.abs(frame.x) <= DANCE_SHIFT_X + 1e-9);
    assert.ok(Math.abs(frame.rotate) <= DANCE_SWAY_DEG + 1e-9);
    assert.ok(frame.y <= 0 && frame.y >= -DANCE_BOUNCE_Y - 1e-9);
    assert.ok(frame.scaleX <= 1 && frame.scaleX >= 1 - DANCE_SQUASH_X - 1e-9);
    assert.ok(frame.scaleY >= 1 && frame.scaleY <= 1 + DANCE_STRETCH_Y + 1e-9);
  }
  // 범위를 벗어난 입력도 안전하게 자른다.
  assert.deepEqual(danceFrame(-1), danceFrame(0));
  assert.deepEqual(danceFrame(2), danceFrame(0));
  assert.deepEqual(danceFrame(Number.NaN), danceFrame(0));
});

// --------------------------------------------------------------------------- //
// 탭 반응
// --------------------------------------------------------------------------- //
test('tap: 520ms 안에 8% 부풀었다 제자리로 돌아온다', () => {
  assert.equal(tapTimelineDuration(), TAP_DURATION);
  assert.equal(TAP_DURATION, 520);
  assert.deepEqual(
    tapTimeline().map((step) => step.toValue),
    [1, 0],
  );
  assert.deepEqual(tapFrame(0), { scale: 1, rotate: 0 });
  assert.equal(tapFrame(0.5).scale, 1 + TAP_POP_SCALE);
  assert.equal(tapFrame(0.25).rotate, TAP_WIGGLE_DEG);
  assert.equal(tapFrame(1).scale, 1);
  assert.ok(TAP_POP_SCALE <= 0.1 && TAP_WIGGLE_DEG <= 7, '탭 반응도 과하지 않다');
});

test('tap: 동작 줄이기면 반응하지 않는다', () => {
  assert.equal(shouldReactToTap(true), true);
  assert.equal(shouldReactToTap(false), false);
});

// Size-aware quiet mascot policy
import * as characterMotionPolicy from "./characterAnimation";
const characterPolicy = characterMotionPolicy as unknown as { shouldAnimateCharacter(state: string, size: number, animated: boolean, reduced: boolean): boolean };
test("작은 캐릭터와 안내용 idle은 정적으로 두고 큰 히어로만 숨쉰다", () => {
 assert.equal(typeof characterPolicy.shouldAnimateCharacter, "function");
 assert.equal(characterPolicy.shouldAnimateCharacter("searching", 40, true, false), false);
 assert.equal(characterPolicy.shouldAnimateCharacter("idle", 64, true, false), false);
 assert.equal(characterPolicy.shouldAnimateCharacter("idle", 80, true, false), true);
});
test("상태 캐릭터도 동작 줄이기와 오류에서는 완전히 멈춘다", () => {
 assert.equal(typeof characterPolicy.shouldAnimateCharacter, "function");
 assert.equal(characterPolicy.shouldAnimateCharacter("searching", 64, true, false), true);
 assert.equal(characterPolicy.shouldAnimateCharacter("planting", 64, true, false), true);
 assert.equal(characterPolicy.shouldAnimateCharacter("calm_error", 80, true, false), false);
 assert.equal(characterPolicy.shouldAnimateCharacter("searching", 64, true, true), false);
 assert.equal(characterPolicy.shouldAnimateCharacter("searching", 64, false, false), false);
 assert.equal(characterPolicy.shouldAnimateCharacter("idle", NaN, true, false), false);
});
