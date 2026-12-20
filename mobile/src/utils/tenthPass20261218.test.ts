import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

/**
 * 10차 E 회귀 — 온보딩 2단계 카드 채우기, 저장 확인 경고 문구 간격·대비,
 * 사진 없는 카드 아이콘이 큰 글씨에서 이름과 겹치지 않게.
 *
 * 화면은 실제 컴포넌트를 react-native-web 으로 캡처해 눈으로 확인하고(work/10차/캡처),
 * 여기서는 그때 고친 값이 다시 느슨해지지 않게 소스로 고정한다.
 */
const SRC = fileURLToPath(new URL('..', import.meta.url));
const read = (rel: string) => readFileSync(path.join(SRC, rel), 'utf8');

// ── E1. 온보딩 2단계: 링크 → 찾은 값 → 확인 흐름이 한눈에 ──────────────────
test('12차 E1 → 12-20: 2단계 카드는 약속할 수 있는 값(이름·주소)과 자동으로 채움만 보여 준다', () => {
  const guide = read('components/OnboardingGuide.tsx');
  // 13차 P1-4: `자동 확인`은 확인까지 해 준다는 약속으로 보여 `자동으로 채움`으로 낮췄다.
  // 12-20 쏙핀식 목업: 배지 한 줄 `이름·주소 자동으로 채움`.
  for (const label of ['이름·주소 자동으로 채움']) {
    assert.ok(guide.includes(`>${label}<`), `2단계 카드에 ${label} 배지가 없다`);
  }
  // 12차 E: 메뉴는 못 읽는 경우가 많아 '✓ 메뉴' 약속을 뺐다.
  assert.equal(guide.includes('>메뉴<'), false, '메뉴 약속 칩이 남았다');
  assert.equal(guide.includes('>자동 확인<'), false, '자동 확인 약속이 남았다');
  // 회색 스켈레톤 바 대신 실제 예시 이름·주소를 보여 준다.
  assert.ok(guide.includes('어니언 성수'));
  assert.ok(guide.includes('서울 성동구 아차산로9길 8'));
  // 하얀 폰 화면 위에서 카드가 보이도록 카드 면과 썸네일 면을 구분한다.
  assert.match(guide, /findCard:\s*\{[\s\S]*?backgroundColor: colors\.card/);
  assert.match(guide, /saveThumb:\s*\{[\s\S]*?backgroundColor: colors\.surfaceMuted/);
});

// ── E2. 저장 확인 경고: 간격을 넓히고 글자를 키운다 ────────────────────────
test('10차 E2: 경고 항목 사이를 띄우고 글자를 11 → 12.5 로 올린다', () => {
  const screen = read('screens/ShareConfirmScreen.tsx');
  assert.match(screen, /warningsBox:\s*\{\s*gap:\s*7/);
  assert.match(screen, /warning:\s*\{\s*fontSize:\s*12\.5/);
  // 13차 P1-3: 'AI가 처음 읽은 내용…' 기술 표현은 화면에서 뺐다(경고 목록만 남긴다).
  assert.equal(screen.includes('WARNINGS_ORIGIN_NOTE'), false, '기술 표현이 다시 붙었다');
  assert.match(read('utils/coordinateEntry20261218.ts'), /AI가 처음 읽은 내용을 기준으로 남긴 기록이에요/);
});

// ── E3. 큰 글씨에서 카드 아이콘이 이름과 겹치지 않게 ──────────────────────
test('12차 E3: 사진 없는 카드의 아이콘은 더 작게, 위쪽에 두어 이름과 겹치지 않는다', () => {
  const hero = read('components/PlaceHero.tsx');
  // 12차 E: 큰 글씨에서 받침선이 밑줄처럼 붙던 문제 — 아이콘을 38px로 줄이고 위쪽에 붙였다.
  assert.match(hero, /<Ionicons name=\{categoryIcon\(place\.category\)\} size=\{38\}/);
  assert.match(hero, /coverMark:\s*\{[\s\S]*?top:\s*8/);
  assert.match(hero, /coverMark:\s*\{[\s\S]*?bottom:\s*'58%'/);
  // 이름은 편집 표시(밑줄·테두리)가 아니라 그냥 글자다 — 겹쳐 보이던 것은 이 아이콘이다.
  assert.ok(!/textDecorationLine/.test(hero));
});
