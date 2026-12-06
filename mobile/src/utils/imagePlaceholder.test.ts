import test from 'node:test';
import assert from 'node:assert/strict';

import {
  IMAGE_FADE_MS,
  IMAGE_PLACEHOLDER_TINTS,
  imageFadeDuration,
  imagePlaceholderSource,
  placeholderTint,
  stableHash,
} from './imagePlaceholder';

test('#31 같은 사진은 항상 같은 자리표시자 색을 쓴다', () => {
  const first = placeholderTint('ph_abc123');
  assert.equal(placeholderTint('ph_abc123'), first);
  assert.ok(IMAGE_PLACEHOLDER_TINTS.includes(first as (typeof IMAGE_PLACEHOLDER_TINTS)[number]));
  assert.equal(placeholderTint(null), IMAGE_PLACEHOLDER_TINTS[0]);
  assert.equal(placeholderTint(''), IMAGE_PLACEHOLDER_TINTS[0]);
  // 여러 id 가 한 색에만 몰리지 않는다.
  const used = new Set(Array.from({ length: 60 }, (_, i) => placeholderTint(`place-${i}`)));
  assert.ok(used.size >= 4, `색이 ${used.size}가지뿐이다`);
  assert.equal(stableHash('abc'), stableHash('abc'));
  assert.notEqual(stableHash('abc'), stableHash('abd'));
});

test('#31 페이드는 180ms, 모션을 끄면 0ms', () => {
  assert.equal(imageFadeDuration(true), IMAGE_FADE_MS);
  assert.equal(imageFadeDuration(false), 0);
  assert.ok(IMAGE_FADE_MS >= 120 && IMAGE_FADE_MS <= 240, '너무 느리면 사진이 늦게 뜬다');
});

test('#31 빈 blurhash 는 넘기지 않는다', () => {
  assert.equal(imagePlaceholderSource(null), null);
  assert.equal(imagePlaceholderSource('  '), null);
  assert.deepEqual(imagePlaceholderSource('LEHV6nWB2yk8'), { blurhash: 'LEHV6nWB2yk8' });
});
