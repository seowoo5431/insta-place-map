import test from 'node:test';
import assert from 'node:assert/strict';

import {
  TEXT_SCALE_CEILING,
  TEXT_SCALE_MAX,
  clampFontScale,
  maxFontSizeMultiplierFor,
  scaledLineHeight,
  textScalePolicyText,
} from './typeScale';

test('#41 화면 종류별 글자 상한이 있다', () => {
  assert.equal(maxFontSizeMultiplierFor('body'), 1.6);
  assert.equal(maxFontSizeMultiplierFor('tight'), 1.2);
  assert.equal(maxFontSizeMultiplierFor('display'), 1.3);
  // 칩이 본문보다 더 커지면 44px 칸을 넘는다.
  assert.ok(TEXT_SCALE_MAX.tight < TEXT_SCALE_MAX.display);
  assert.ok(TEXT_SCALE_MAX.display < TEXT_SCALE_MAX.body);
  // 접근성 큰 글씨(약 3배)까지는 상한이 열려 있어야 한다 — 1배로 막지 않는다.
  assert.ok(TEXT_SCALE_MAX.body >= 1.5);
  assert.ok(TEXT_SCALE_CEILING >= 3);
});

test('#41 기기 배율을 상한 안으로 자르고, 1 미만·이상값은 안전하게 처리한다', () => {
  assert.equal(clampFontScale(3, 'tight'), 1.2);
  assert.equal(clampFontScale(1.4, 'body'), 1.4);
  assert.equal(clampFontScale(0.5, 'body'), 1);
  assert.equal(clampFontScale(Number.NaN, 'body'), 1);
  assert.equal(clampFontScale(99, 'body'), 1.6);
});

test('#41 줄 높이는 글자보다 항상 크고, 배율을 따라 늘어난다', () => {
  const one = scaledLineHeight(13, 19, 1);
  const two = scaledLineHeight(13, 19, 1.6);
  assert.equal(one, 19); // max(19, 13×1.2=15.6) → 19
  assert.ok(two > one);
  assert.ok(two >= 13 * 1.6 * 1.2);
  assert.equal(scaledLineHeight(13, 19, Number.NaN), 19);
});

test('#41 설정 화면에 보여 줄 정책 문구', () => {
  assert.match(textScalePolicyText(), /본문 1\.6배/);
  assert.match(textScalePolicyText(), /칩 1\.2배/);
});
