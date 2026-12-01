import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BLINK_CLOSE,
  DANCE_BOUNCE_Y,
  DANCE_DURATION,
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
  BREATHE_SCALE,
  ENTER_FROM_SCALE,
  NEXT_BLINK_FALLBACK,
  blinkTimeline,
  blinkTimelineDuration,
  nextBlinkDelay,
  shouldBlink,
} from './characterAnimation';

/**
 * 캐릭터 모션 회귀 검사.
 *
 * 눈 깜빡임은 "너무 자주 깜빡이지 않는지", "깜빡임이 140ms 안에 끝나는지",
 * "idle 에서만 도는지"를 숫자로 확인한다. 스프링·숨쉬기 값은 과하지 않은 범위인지 본다.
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

test('motion: 상시 움직임은 숨쉬기 정도로 작게 둔다', () => {
  assert.ok(BREATHE_SCALE > 1 && BREATHE_SCALE <= 1.05, `숨쉬기 배율이 큼: ${BREATHE_SCALE}`);
  // 육안으로 보이려면 배율이 1.04 이상이어야 한다(1.03은 실기기에서 거의 정지로 보였다).
  assert.ok(BREATHE_SCALE >= 1.04, `숨쉬기가 너무 작음: ${BREATHE_SCALE}`);
  assert.ok(BREATHE_DURATION >= 2000, `숨쉬기가 너무 빠름: ${BREATHE_DURATION}ms`);
  assert.ok(ENTER_FROM_SCALE > 0.8 && ENTER_FROM_SCALE < 1, `시작 크기 이상: ${ENTER_FROM_SCALE}`);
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

test('dance: 0.8~1초 서 있다가 추기 시작한다', () => {
  assert.ok(DANCE_START_DELAY >= 800 && DANCE_START_DELAY <= 1000, String(DANCE_START_DELAY));
});

test('dance: 타임라인은 1↔0 왕복 2회, 총 1.2초', () => {
  assert.deepEqual(
    danceTimeline().map((step) => step.toValue),
    [1, 0, 1, 0],
  );
  assert.equal(danceTimelineDuration(), DANCE_DURATION);
  assert.equal(DANCE_DURATION, 1200);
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

test('dance: 흔들림은 과하지 않다(±7px·±7deg·5px 이내)', () => {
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
