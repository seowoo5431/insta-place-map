import test from 'node:test';
import assert from 'node:assert/strict';

import { characterSize, colors, fontFamily, motion, motionEasing, palette, pressScale, radius, shadow, spacing, spring, typography } from './tokens';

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
    ['본문 글자(라이트그레이 면)', colors.ink, colors.card],
    ['보조 글자', colors.inkSoft, colors.surface],
    ['보조 글자(흰 바탕)', colors.inkSoft, colors.bg],
    ['보조 글자(라이트그레이 면)', colors.inkSoft, colors.card],
    ['작은 안내 글자', colors.inkFaint, colors.surface],
    ['작은 안내 글자(흰 바탕)', colors.inkFaint, colors.bg],
    ['작은 안내 글자(눌린 바탕)', colors.inkFaint, colors.surfaceMuted],
    ['작은 안내 글자(라이트그레이 면)', colors.inkFaint, colors.card],
    ['강조 글자', colors.accent, colors.surface],
    ['강조 글자(라이트그레이 면)', colors.accent, colors.card],
    ['강조 글자(연한 앰버 바탕)', colors.accent, colors.peanutSoft],
    ['주 행동 버튼 글자', colors.onPrimary, colors.primary],
    ['주 행동 버튼 글자(흰 바탕 대비)', colors.primary, colors.surface],
    ['채움 버튼 글자', colors.onPeanut, colors.peanut],
    ['성공 글자', colors.mint, colors.surface],
    ['성공 글자(연한 바탕)', colors.mintDeep, colors.mintSoft],
    ['오류 글자', colors.danger, colors.dangerSoft],
    ['오류 글자(눌린 바탕)', colors.danger, colors.surfaceMuted],
    ['작은 안내 글자(웜 면)', colors.inkFaint, colors.surfaceWarm],
    ['강조 글자(웜 면)', colors.accent, colors.surfaceWarm],
    ['강조 글자(진한 강조)', colors.accentDark, colors.accentSoft],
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
  // 순백 바탕 + 라이트그레이 면은 밝고, 잉크는 어두워야 화이트 미니멀 톤이 유지된다.
  assert.ok(luminance(colors.bg) > 0.85);
  assert.ok(luminance(colors.surface) > 0.9);
  assert.ok(luminance(colors.card) > 0.85);
  assert.ok(luminance(colors.ink) < 0.05);
});

test('theme: 모션은 3단 길이(누름·전환·시트)와 한 곡선만 쓴다(2026-12-22 패스 9)', () => {
  // 누름 120~180 / 전환 160~220 / 시트 300~400ms, stagger 48.
  assert.ok(motion.press >= 120 && motion.press <= 180, `press ${motion.press}`);
  assert.ok(motion.transition >= 160 && motion.transition <= 220, `transition ${motion.transition}`);
  assert.ok(motion.sheet >= 300 && motion.sheet <= 400, `sheet ${motion.sheet}`);
  assert.ok(motion.sheetClose >= 240 && motion.sheetClose <= motion.sheet);
  assert.equal(motion.stagger, 48);
  assert.equal(motion.chip, motion.transition);
  // 하나뿐인 이징 곡선 cubic-bezier(0.22, 1, 0.36, 1).
  assert.deepEqual([...motionEasing], [0.22, 1, 0.36, 1]);
  // 스프링은 오버슈트 없이 감쇠를 충분히 준다.
  for (const name of ['press', 'sheet', 'bounce', 'settle'] as const) {
    assert.ok(spring[name].damping >= 20, `${name} 스프링이 아직 튄다`);
    assert.ok(spring[name].stiffness >= 200, `${name} 스프링이 너무 무디다`);
  }
  // 눌림 비율은 0.97~0.98 만 쓴다.
  for (const name of ['chip', 'button', 'card'] as const) {
    assert.ok(pressScale[name] >= 0.97 && pressScale[name] <= 0.98, `${name} ${pressScale[name]}`);
  }
  assert.ok(pressScale.card > pressScale.button && pressScale.button > pressScale.chip);
});

test('theme: 카드 면과 헤어라인이 바탕에서 조용히 구분된다', () => {
  // 카드는 테두리 대신 면으로 나눈다. 면이 바탕에서 살짝만 가라앉아야 한다.
  const bg = luminance(colors.bg);
  const card = luminance(colors.card);
  assert.ok(bg - card > 0.02, '카드 면이 바탕과 거의 같아 구분되지 않는다');
  assert.ok(bg - card < 0.12, '카드 면이 바탕보다 지나치게 어둡다');
  // 구분선은 1px 헤어라인. 대비가 아니라 형태로만 나눈다.
  assert.ok(contrast(colors.line, colors.surface) < 2);
});

test('theme: 토큰 값이 서로 어긋나지 않는다', () => {
  assert.deepEqual([radius.chip, radius.control, radius.card, radius.sheet, radius.round], [8, 12, 16, 20, 999]);
  assert.equal(radius.round, 999);
  assert.ok(spacing.xs < spacing.sm && spacing.sm < spacing.md && spacing.md < spacing.lg);
  assert.ok(spacing.lg <= spacing.screen, '화면 좌우 여백은 기본 간격보다 넉넉해야 한다');
  assert.ok(typography.display.fontSize > typography.title.fontSize);
  assert.ok(typography.title.fontSize > typography.heading.fontSize);
  assert.ok(typography.heading.fontSize > typography.body.fontSize);
  assert.ok(typography.body.fontSize > typography.small.fontSize);
  assert.ok(typography.small.fontSize > typography.caption.fontSize);
  assert.ok(typography.caption.fontSize >= 12, '작은 글자도 12px 아래로 내려가지 않는다');
  // 4px 격자 — 48·64 를 포함한 스케일만 쓴다.
  for (const value of Object.values(spacing)) assert.equal(value % 4, 0, `spacing ${value} 이 4px 격자가 아니다`);
  assert.equal(spacing.huge, 48);
  assert.equal(spacing.giant, 64);
  assert.ok(characterSize.inline < characterSize.card && characterSize.card < characterSize.splash);
});

test('theme: Pretendard 세 굵기를 패밀리 이름으로 매핑하고 fontWeight 대신 쓴다', () => {
  assert.equal(fontFamily.regular, 'Pretendard-Regular');
  assert.equal(fontFamily.medium, 'Pretendard-Medium');
  assert.equal(fontFamily.bold, 'Pretendard-Bold');
  for (const token of Object.values(typography)) {
    assert.ok(Object.values(fontFamily).includes(token.fontFamily), `typography fontFamily ${token.fontFamily}`);
    assert.equal('fontWeight' in token, false, 'typography 는 fontWeight 대신 fontFamily 를 쓴다');
  }
  // 16px 미만 글자에는 자간을 넣지 않는다.
  for (const token of [typography.body, typography.small, typography.caption]) {
    assert.equal(token.letterSpacing, 0);
    assert.ok(token.fontSize >= 12);
  }
  // 그림자는 sm·md 두 단계뿐.
  assert.deepEqual(Object.keys(shadow).sort(), ['md', 'sm']);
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
