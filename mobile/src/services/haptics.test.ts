import test from 'node:test';
import assert from 'node:assert/strict';

import { HAPTIC_CALLS, haptic, hapticLight, resetHapticThrottle, shouldPlayHaptic, type HapticKind } from './haptics';

/**
 * 2026-12-17 손맛 개편: 손끝 피드백은 화면마다 제각각이 아니라 한 표에서 고른다.
 * 진동이 없는 환경(테스트·웹·Expo Go·모듈 없는 빌드)에서도 절대 던지지 않아야 한다.
 */
test('haptics: 자리마다 다른 결의 진동을 고른다', () => {
  const expected: Record<HapticKind, string> = {
    tap: 'impact:Light',
    soft: 'impact:Soft',
    select: 'selection',
    medium: 'impact:Medium',
    rigid: 'impact:Rigid',
    success: 'notification:Success',
    warning: 'notification:Warning',
    error: 'notification:Error',
  };
  for (const [kind, label] of Object.entries(expected) as [HapticKind, string][]) {
    const call = HAPTIC_CALLS[kind];
    const text = call.via === 'impact' ? `impact:${call.style}` : call.via === 'notification' ? `notification:${call.type}` : 'selection';
    assert.equal(text, label, kind);
  }
});

test('haptics: 한 손짓에 한 번만 울린다(누름 + onPress 중복 방지)', () => {
  const none = { at: 0, kind: null };
  assert.equal(shouldPlayHaptic('tap', 1_000, none), true);
  // 바로 이어지는 두 번째 요청은 버린다.
  assert.equal(shouldPlayHaptic('select', 1_020, { at: 1_000, kind: 'tap' }), false);
  // 손을 떼며 오는 선택 진동도 같은 결이면 버린다 — 한 번의 탭이 두 번 울리면 '딸깍딸깍'.
  assert.equal(shouldPlayHaptic('select', 1_180, { at: 1_000, kind: 'tap' }), false);
  // 다른 결(완료 알림)은 간격만 지나면 울린다.
  assert.equal(shouldPlayHaptic('success', 1_200, { at: 1_000, kind: 'tap' }), true);
  // 같은 결의 연타도 320ms 안에서 한 번만.
  assert.equal(shouldPlayHaptic('select', 1_100, { at: 1_000, kind: 'select' }), false);
  assert.equal(shouldPlayHaptic('select', 1_400, { at: 1_000, kind: 'select' }), true);
  // 천천히 누르고 뗀 탭(400ms)은 눌림과 선택이 각각 한 번 — 손가락이 오래 머문 만큼 따로 느낀다.
  assert.equal(shouldPlayHaptic('select', 1_400, { at: 1_000, kind: 'tap' }), true);
});

test('haptics: 진동 모듈이 없어도 조용히 지나간다(저장·이동은 그대로)', async () => {
  resetHapticThrottle();
  for (const kind of Object.keys(HAPTIC_CALLS) as HapticKind[]) {
    await assert.doesNotReject(haptic(kind), `${kind} 이 예외를 던졌다`);
    assert.doesNotThrow(() => hapticLight(kind), `${kind} 이 예외를 던졌다`);
  }
});

test('haptics: 설정이 꺼져 있으면 아무 것도 하지 않는다', async () => {
  resetHapticThrottle();
  await assert.doesNotReject(haptic('success', false));
  assert.doesNotThrow(() => hapticLight('tap', false));
});
