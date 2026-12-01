import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BLINK_CLOSE,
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
