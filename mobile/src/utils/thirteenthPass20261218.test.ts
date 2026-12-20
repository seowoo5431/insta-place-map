import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

/**
 * 13차 P1 — 구름이 캡처(01·02·04·05)에서 지적한 UI 4종.
 *
 * 1. 주소 후보 칩: 라벨만이 아니라 실제 주소 두 개를 칩 안에 그대로 보여 준다.
 * 2. 여러 곳 화면: 다중 선택 중 단일 저장 CTA를 숨기고, `9곳 중 4곳`의 나머지를 `더 보기`로 본다.
 * 3. 기술 표현: 경고 아래 'AI가 처음 읽은 내용' 문구 제거, 확인 필요 설명문 한 줄로.
 * 4. 온보딩: `자동 확인`은 과약속이라 `자동으로 채움`으로 낮춘다.
 */
const SRC = fileURLToPath(new URL('..', import.meta.url));
const read = (rel: string) => readFileSync(path.join(SRC, rel), 'utf8');

test('13차 P1-1: 주소 후보 칩 안에 실제 주소를 그대로 보여 준다', () => {
  const screen = read('screens/ShareConfirmScreen.tsx');
  assert.ok(screen.includes('사진에 적힌 주소 ${addressFromImage}'), '사진 주소 칩에 실제 주소가 없다');
  assert.ok(screen.includes('지도에서 찾은 주소 ${addressCandidate}'), '지도 주소 칩에 실제 주소가 없다');
  assert.match(screen, /addressChoiceTag:\s*\{/);
});

test('13차 P1-2: 다중 선택 중에는 단일 저장 CTA를 숨기고 선택 저장만 남긴다', () => {
  const screen = read('screens/ShareConfirmScreen.tsx');
  // '장소를 찾았어요' 카드와 고정 저장 버튼은 다중 선택 중 숨긴다.
  assert.match(screen, /\{compactReview && !multiOpen && coords\.state === 'ok' \? \(/);
  assert.match(screen, /const showFooterActions = \(!failedLookup \|\| \(hasRecoveryLocation && !captionOpen\)\) && !multiOpen;/);
  // 대신 고정 푸터에 '선택한 N곳 담기'를 둔다.
  assert.match(screen, /\{multiOpen \? \(/);
  assert.ok(screen.includes('`선택한 ${Object.values(multiSelected).filter(Boolean).length}곳 담기`'));
});

test('13차 P1-2: `9곳 중 4곳`의 나머지를 더 보기로 볼 수 있다', () => {
  const screen = read('screens/ShareConfirmScreen.tsx');
  assert.match(screen, /const multiMore = multiItems/);
  assert.ok(screen.includes("'더 보기'"), '더 보기 버튼이 없다');
  assert.ok(screen.includes('multiUnreadable.map('), '나머지 곳 목록을 그리지 않는다');
  assert.ok(screen.includes('setMultiUnreadable((response.unreadable ?? [])'), '서버가 준 나머지 머리줄을 받지 않는다');
});

test('13차 P1-3: 경고 아래 기술 표현을 뺐고 확인 필요 설명문은 한 줄이다', () => {
  const screen = read('screens/ShareConfirmScreen.tsx');
  assert.equal(screen.includes('WARNINGS_ORIGIN_NOTE'), false);
  assert.equal(screen.includes('AI가 처음 읽은 내용'), false);
  assert.equal(screen.includes('배지를 눌러 확인하지 않아도'), false);
  assert.match(screen, /<Text style=\{styles\.sectionHint\} numberOfLines=\{1\}>\{reviewSummary\(\[\.\.\.review\]\)\}<\/Text>/);
});

test('13차 P1-4: 온보딩 칩은 확인이 아니라 채움만 약속한다', () => {
  const guide = read('components/OnboardingGuide.tsx');
  // 12-20 쏙핀식 목업에서는 카드 배지가 `이름·주소 자동으로 채움` 한 줄이다.
  assert.ok(guide.includes('이름·주소 자동으로 채움'));
  assert.equal(guide.includes('>자동 확인<'), false);
});
