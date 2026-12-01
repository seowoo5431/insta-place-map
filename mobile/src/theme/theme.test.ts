import test from 'node:test';
import assert from 'node:assert/strict';

import { characterSize, colors, motion, palette, radius, spacing, typography } from './tokens';

/**
 * 디자인 토큰 회귀 검사.
 *
 * 색·모서리·모션 값을 바꿀 때 "읽히는지(대비)"와 "너무 느리지 않은지(모션 길이)"를
 * 같이 확인한다. 화면 코드는 이 토큰만 보므로, 여기가 통과하면 앱 전체가 같은 규칙을 지킨다.
 */

/** WCAG 2.x 상대 휘도. */
function luminance(hex: string): number {
  const value = hex.replace('#', '');
  const channels = [0, 2, 4].map((offset) => Number.parseInt(value.slice(offset, offset + 2), 16) / 255);
  const [r, g, b] = channels.map((channel) =>
    channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
  ) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const high = Math.max(luminance(a), luminance(b));
  const low = Math.min(luminance(a), luminance(b));
  return (high + 0.05) / (low + 0.05);
}

const AA_SMALL = 4.5;
const AA_LARGE = 3;

test('theme: 글자 대비가 WCAG AA를 넘는다', () => {
  const pairs: [string, string, string][] = [
    ['본문 글자', colors.ink, colors.bg],
    ['본문 글자(카드)', colors.ink, colors.surface],
    ['보조 글자', colors.inkSoft, colors.surface],
    ['보조 글자(크림 바탕)', colors.inkSoft, colors.bg],
    ['작은 안내 글자', colors.inkFaint, colors.surface],
    ['작은 안내 글자(크림 바탕)', colors.inkFaint, colors.bg],
    ['작은 안내 글자(눌린 바탕)', colors.inkFaint, colors.surfaceMuted],
    ['강조 글자', colors.accent, colors.surface],
    ['강조 글자(연한 땅콩 바탕)', colors.peanutDeep, colors.peanutSoft],
    ['채움 버튼 글자', colors.onPeanut, colors.peanut],
    ['성공 글자', colors.mint, colors.surface],
    ['성공 글자(연한 바탕)', colors.mintDeep, colors.mintSoft],
    ['주의 글자', colors.warn, colors.warnSoft],
    ['오류 글자', colors.danger, colors.dangerSoft],
    ['코랄 글자', colors.coralDark, colors.coralSoft],
  ];
  for (const [label, foreground, background] of pairs) {
    const ratio = contrast(foreground, background);
    assert.ok(ratio >= AA_SMALL, `${label} 대비 ${ratio.toFixed(2)}:1 이 4.5:1 보다 낮다`);
  }
});

test('theme: 큰 제목·구분선도 최소 대비를 지킨다', () => {
  // 큰 글자(24px 이상)는 3:1 이면 읽힌다.
  assert.ok(contrast(colors.ink, colors.surfaceMuted) >= AA_LARGE);
  assert.ok(contrast(colors.line, colors.surface) < 2, '구분선은 대비가 아니라 형태로만 구분한다');
});

test('theme: 밝은 바탕에 어두운 글자를 쓴다', () => {
  // 크림·흰 바탕은 밝고 잉크는 어두워야 "밝고 귀여운" 톤이 유지된다.
  assert.ok(luminance(colors.bg) > 0.85);
  assert.ok(luminance(colors.surface) > 0.9);
  assert.ok(luminance(colors.ink) < 0.05);
});

test('theme: 화면 전환 모션은 150~250ms 안에 끝난다', () => {
  for (const name of ['fade', 'transition', 'sheet'] as const) {
    assert.ok(motion[name] >= 150, `${name} 이 150ms 보다 짧다`);
    assert.ok(motion[name] <= 250, `${name} 이 250ms 보다 길다`);
  }
  // 누르는 반응은 즉답이어야 한다.
  assert.ok(motion.tap <= 120);
  // 저장 축하는 1.5초를 넘지 않는다.
  assert.ok(motion.confettiDuration <= 1500);
  assert.ok(motion.confettiParticles <= motion.confettiMaxParticles);
});

test('theme: 토큰 값이 서로 어긋나지 않는다', () => {
  assert.ok(radius.sm < radius.md && radius.md < radius.lg && radius.lg < radius.xl);
  assert.ok(spacing.xs < spacing.sm && spacing.sm < spacing.md && spacing.md < spacing.lg);
  assert.ok(spacing.lg <= spacing.screen, '화면 좌우 여백은 기본 간격보다 넉넉해야 한다');
  assert.ok(typography.display.fontSize > typography.title.fontSize);
  assert.ok(typography.title.fontSize > typography.subtitle.fontSize);
  assert.ok(typography.small.fontSize >= 12, '작은 글자도 12px 아래로 내려가지 않는다');
  assert.ok(characterSize.inline < characterSize.card && characterSize.card < characterSize.splash);
});

test('theme: 팔레트는 6자리 16진수이고 서로 다른 이름이 같은 색을 쓰지 않는다', () => {
  for (const [name, value] of Object.entries(palette)) {
    if (name === 'overlay') {
      assert.match(value, /^rgba\(/);
      continue;
    }
    assert.match(value, /^#[0-9A-F]{6}$/, `${name} 값이 6자리 16진수가 아니다: ${value}`);
  }
  const used = new Map<string, string>();
  for (const [name, value] of Object.entries(palette)) {
    if (name === 'overlay') continue;
    const previous = used.get(value);
    assert.equal(previous, undefined, `${name} 과 ${previous} 이 같은 색(${value})이다`);
    used.set(value, name);
  }
});
