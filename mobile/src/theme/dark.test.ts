import test from 'node:test';
import assert from 'node:assert/strict';

import { colors as light } from '../theme/tokens';
import { darkColors, lightThemeColors, type ThemeColors } from './dark';

/**
 * 야간 팔레트 검사(#43).
 *
 * 낮(theme.test.ts)과 같은 규칙을 어두운 쪽에도 적용한다: 읽히는가, 면이 구분되는가,
 * 역할 이름이 빠짐없이 있는가. 값이 바뀌면 여기서 먼저 깨진다.
 */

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

test('#43 야간 팔레트는 낮과 같은 역할 이름을 모두 갖는다', () => {
  assert.deepEqual(Object.keys(darkColors).sort(), Object.keys(light).sort());
  assert.equal(lightThemeColors.ink, light.ink);
  for (const [name, value] of Object.entries(darkColors as ThemeColors)) {
    if (name === 'overlay') {
      assert.match(value, /^rgba\(/, `${name} 은 rgba 여야 한다`);
      continue;
    }
    assert.match(value, /^#[0-9A-F]{6}$/, `${name} 값이 6자리 16진수가 아니다: ${value}`);
  }
});

test('#43 야간 글자 대비가 WCAG AA를 넘는다', () => {
  const pairs: [string, string, string][] = [
    ['본문', darkColors.ink, darkColors.bg],
    ['본문(시트)', darkColors.ink, darkColors.surface],
    ['본문(카드)', darkColors.ink, darkColors.card],
    ['보조(바탕)', darkColors.inkSoft, darkColors.bg],
    ['보조(시트)', darkColors.inkSoft, darkColors.surface],
    ['보조(카드)', darkColors.inkSoft, darkColors.card],
    ['작은 안내(시트)', darkColors.inkFaint, darkColors.surface],
    ['작은 안내(카드)', darkColors.inkFaint, darkColors.card],
    ['작은 안내(눌린 면)', darkColors.inkFaint, darkColors.surfaceMuted],
    ['강조 글자', darkColors.accentDark, darkColors.surface],
    ['강조 글자(연한 앰버)', darkColors.accent, darkColors.peanutSoft],
    ['주 행동 버튼 글자', darkColors.onPrimary, darkColors.primary],
    ['채움 버튼 글자', darkColors.onPeanut, darkColors.peanut],
    ['성공 글자', darkColors.mintDeep, darkColors.mintSoft],
    ['오류 글자', darkColors.danger, darkColors.dangerSoft],
    ['작은 안내(웜 면)', darkColors.inkFaint, darkColors.surfaceWarm],
    ['강조(웜 면)', darkColors.accent, darkColors.surfaceWarm],
    ['강조(진한 강조)', darkColors.accentDark, darkColors.accentSoft],
  ];
  for (const [label, foreground, background] of pairs) {
    const ratio = contrast(foreground, background);
    assert.ok(ratio >= AA_SMALL, `${label} 대비 ${ratio.toFixed(2)}:1 이 4.5:1 보다 낮다`);
  }
});

test('#43 야간에는 바탕이 어둡고 글자가 밝으며, 카드 면이 살짝 떠 보인다', () => {
  assert.ok(luminance(darkColors.bg) < 0.02);
  assert.ok(luminance(darkColors.surface) < 0.02);
  assert.ok(luminance(darkColors.ink) > 0.8);
  assert.ok(luminance(darkColors.card) > luminance(darkColors.bg), '카드가 바탕보다 밝아야 한다');
  assert.ok(luminance(darkColors.card) - luminance(darkColors.bg) < 0.05, '카드가 너무 밝으면 밤에 번진다');
  // 구분선은 대비가 아니라 형태.
  assert.ok(contrast(darkColors.line, darkColors.surface) < 2);
  // 순수 검정(#000000)은 쓰지 않는다.
  assert.notEqual(darkColors.bg, '#000000');
  assert.notEqual(darkColors.surface, '#000000');
});
