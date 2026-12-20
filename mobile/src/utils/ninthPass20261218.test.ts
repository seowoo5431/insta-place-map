import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import {
  WARNINGS_ORIGIN_NOTE,
  coordinateBadgePair,
  coordinateEntryOpen,
  coordinateNeedsAttention,
  coordinateSummary,
} from './coordinateEntry20261218';

/**
 * 9차 D·B 회귀 — 위도/경도 한 쌍 배지, 상세 경고의 기록 성격 표시, 위치 입력 기본 접힘,
 * 온보딩 시각 카드 채우기, 44pt 미만 터치 영역 보완.
 */
const SRC = fileURLToPath(new URL('..', import.meta.url));

const read = (rel: string) => readFileSync(path.join(SRC, rel), 'utf8');

// ── D1. 위도·경도 한 쌍 배지 ─────────────────────────────────────────────
test('9차 D1: 위도·경도는 같은 상태면 같은 배지(아이콘 포함), 한쪽만 확인됨이 되지 않는다', () => {
  const ok = coordinateBadgePair('37.5445', '127.0557', false);
  assert.equal(ok.lat, 'verified');
  assert.equal(ok.lng, 'verified');
  assert.equal(ok.paired, true);

  const review = coordinateBadgePair('37.5445', '127.0557', true);
  assert.equal(review.lat, 'review');
  assert.equal(review.lng, 'review');

  const empty = coordinateBadgePair('', '', false);
  assert.equal(empty.lat, 'unknown');
  assert.equal(empty.lng, 'unknown');
});

test('9차 D1: 한쪽만 넣었거나 범위를 벗어나면 둘 다 확인 필요 — 한 칸만 확인됨으로 두지 않는다', () => {
  const cases: [string, string][] = [['37.5445', ''], ['', '127.0557'], ['137.5', '127.0'], ['37.5', '227.0'], ['abc', '127.0']];
  for (const [lat, lng] of cases) {
    const pair = coordinateBadgePair(lat, lng, false);
    assert.equal(pair.lat, 'review', `${lat} / ${lng}`);
    assert.equal(pair.lng, 'review', `${lat} / ${lng}`);
  }
});

test('12차 E: 위도·경도는 한 쌍으로 배지 하나만 보여 준다', () => {
  const screen = read('screens/ShareConfirmScreen.tsx');
  assert.match(screen, /evidence=\{coordBadges\.lat\}/);
  // 12차 E: 두 칸에 같은 배지를 두 번 그리지 않는다(한 쌍 = 배지 하나).
  assert.equal(screen.includes('evidence={coordBadges.lng}'), false);
  // 예전처럼 위도만 근거를 계산하던 식이 남아 있으면 안 된다.
  assert.equal(screen.includes("evidenceFor('coords'"), false);
});

// ── D3. 위치 직접 입력 기본 접힘 ───────────────────────────────────────────
test('9차 D3: 위치 입력칸은 기본 접힘, 위치 확인이 필요할 때만 자동으로 펼친다', () => {
  assert.equal(coordinateEntryOpen({ needsAttention: false, userToggled: null }), false);
  assert.equal(coordinateEntryOpen({ needsAttention: true, userToggled: null }), true);
  // 사용자가 직접 접은 선택은 상태가 풀린 뒤에도 유지된다.
  assert.equal(coordinateEntryOpen({ needsAttention: true, userToggled: false }), false);
  assert.equal(coordinateEntryOpen({ needsAttention: false, userToggled: true }), true);
});

test('9차 D3: "위치 확인 필요" 판단은 서버 미확인·한쪽만 입력·범위 밖을 모두 포함한다', () => {
  assert.equal(coordinateNeedsAttention('37.5', '127.0', true), true);
  assert.equal(coordinateNeedsAttention('37.5', '127.0', false), false);
  assert.equal(coordinateNeedsAttention('37.5', '', false), true);
  assert.equal(coordinateNeedsAttention('', '127.0', false), true);
  assert.equal(coordinateNeedsAttention('', '', false), false);
});

test('9차 D3: 접힌 상태에서도 지금 위치가 어떤지 한 줄로 알 수 있다', () => {
  assert.match(coordinateSummary('37.5', '127.0', 'exact'), /찾은 위치/);
  assert.match(coordinateSummary('37.5', '127.0', 'manual'), /직접 넣은 위치/);
  assert.match(coordinateSummary('37.5', '', 'manual'), /확인/);
  assert.match(coordinateSummary('', '', null), /직접 입력/);
});

test('9차 D3: 접힘 토글은 44pt 터치 영역을 갖고 저장이 위치 때문에 막히면 펼쳐진다', () => {
  const screen = read('screens/ShareConfirmScreen.tsx');
  assert.match(screen, /accessibilityLabel=\{coordEntryExpanded \? '위치 직접 입력 접기' : '위치 직접 입력 펼치기'\}/);
  assert.match(screen, /coordToggle: \{\s*minHeight: touchSize,/);
  // save(): 위치 때문에 막히면 숫자칸을 펼쳐 둔다(A·D).
  assert.match(screen, /setDetailsOpen\(true\);\s*\n\s*\/\/[^\n]*\n\s*setCoordEntryToggled\(true\);/);
});

// ── D2. 경고 목록의 성격 표시 ─────────────────────────────────────────────
test('9차 D2: 상세 경고 목록 위에 "AI 초안 기준 기록" 성격 표시가 있다', () => {
  assert.match(WARNINGS_ORIGIN_NOTE, /AI가 처음 읽은 내용/);
  assert.match(WARNINGS_ORIGIN_NOTE, /고친 값은 그대로 저장/);
  // 새 기능을 약속하는 말이 아니어야 한다.
  assert.equal(/제공|지원|출시|추가할 예정/.test(WARNINGS_ORIGIN_NOTE), false);
  const screen = read('screens/ShareConfirmScreen.tsx');
  const box = screen.slice(screen.indexOf('styles.warningsBox'), screen.indexOf('state.extract.warnings.map'));
  // 13차 P1-3: 기술 표현('처음 읽은 내용')은 화면에서 빠졌다 — 경고 목록만 남는다.
  assert.equal(box.includes('WARNINGS_ORIGIN_NOTE'), false);
  assert.match(box, /shownWarnings\.map/);
});

// ── A6. 주소 후보 없음 — 막다른 길 없애기 ─────────────────────────────────
test('9차 A6: 검색 결과가 없으면 다음 길(동네 이름·위치 직접 입력)을 함께 알려 준다', () => {
  const screen = read('screens/ShareConfirmScreen.tsx');
  assert.match(screen, /후보를 찾지 못했어요\. 동네 이름을 함께 넣거나, 세부 정보에서 위치를 직접 입력해 보세요\./);
});

// ── D4. 온보딩 시각 카드 채우기 ───────────────────────────────────────────
test('9차 D4 → 12-20 쏙핀식: 1단계 공유 시트, 2단계 장소 카드, 3단계 지도 핀+폴더를 아이폰 목업 안에 그린다', () => {
  const guide = read('components/OnboardingGuide.tsx');
  // 2026-12-20 서우 님: "사용방법쪽 맘에안들어 쏙핀처럼만들어" — 회색 박스를 실제 아이폰 목업으로.
  assert.match(guide, /PhoneFrame/);
  assert.match(guide, /statusTime[^\n]*9:41/);
  // 1단계: 실제 인스타 게시물 사진 + 공유 시트(손잡이·앱 아이콘 줄), 땅콩만 강조 + 완료 배지.
  assert.match(guide, /igPhoto/);
  assert.match(guide, /shareSheet/);
  assert.match(guide, /sheetGrip/);
  assert.match(guide, /shareIconBoxOn/);
  assert.match(guide, /shareIconLabelOn[^\n]*땅콩/);
  assert.match(guide, /땅콩으로 공유했어요/);
  // 모션: 단계가 보일 때 시트가 올라오고 땅콩·배지가 강조된다. 모션을 끄면 정지 상태.
  assert.match(guide, /useMotionSettings/);
  assert.match(guide, /if \(!animated\) \{\s*progress\.setValue\(1\);/);
  assert.match(guide, /Animated\.timing\(progress,/);
  // 2단계: 공유된 링크 → 찾은 장소 카드(사진 썸네일·이름·주소·자동으로 채움 배지) + `장소 저장하기` 머리말.
  assert.match(guide, /findLink/);
  assert.match(guide, /saveHeadTitle\}>장소 저장하기</);
  assert.match(guide, /saveAddressRow/);
  assert.match(guide, /saveBadge/);
  assert.match(guide, /이름·주소 자동으로 채움/);
  // 3단계: 지도 배경 + 번호 핀 셋 + 폴더 이름 + 번호 장소 목록 + 동선·같이 가자 칩.
  assert.match(guide, /mapBg/);
  assert.match(guide, /mapPin1/);
  assert.match(guide, /mapPin2/);
  assert.match(guide, /mapPin3/);
  assert.match(guide, /folderName\}>성수 데이트</);
  assert.match(guide, /placeList/);
  assert.match(guide, /성수다락/);
  assert.match(guide, /난포 성수/);
  assert.match(guide, /mapChips/);
  assert.match(guide, /mapChipText\}>동선</);
  assert.match(guide, /mapChipText\}>같이 가자</);
});

test('9차 D4: 시각 카드는 새 기능을 약속하는 글자를 넣지 않는다(그림만)', () => {
  const guide = read('components/OnboardingGuide.tsx');
  const art = guide.slice(guide.indexOf('function ShareArt'), guide.indexOf('function StepArt'));
  const labels = [...art.matchAll(/>([^<>{}\n]{2,20})</g)].map((m) => (m[1] ?? '').trim()).filter(Boolean);
  for (const label of labels) {
    assert.equal(/출시|곧|준비 중|지원 예정/.test(label), false, label);
  }
});

// ── B. 44pt 미만 터치 영역 보완 ──────────────────────────────────────────
test('9차 B: 44pt 미만이던 누를 수 있는 곳에 터치 영역을 채웠다', () => {
  // 사진 추가(보이는 높이 36) — 위아래 4pt.
  const photo = read('components/PhotoMemoField.tsx');
  assert.match(photo, /hitSlop=\{\{ top: 4, bottom: 4 \}\} style=\{styles\.addInline\}/);
  // 상세 '장소 관리' 줄(22px) — 최소 높이 44.
  const detail = read('screens/PlaceDetailScreen.tsx');
  assert.match(detail, /locationHead: \{[^}]*minHeight: touchSize/);
  // 사진 위 카테고리 칩(22px + 8) — 위아래 11pt 로 44.
  const hero = read('components/PlaceHero.tsx');
  assert.match(hero, /hitSlop=\{\{ top: 11, bottom: 11, left: 8, right: 8 \}\}/);
});

test('9차 B: 확인 필요·확인됨은 색만이 아니라 글자와 아이콘으로 함께 알린다', () => {
  const badge = read('components/EvidenceBadge.tsx');
  assert.match(badge, /evidenceLabel\(state\)/);
  assert.match(badge, /checkmark-circle/);
  assert.match(badge, /help-circle/);
  assert.match(badge, /remove-circle-outline/);
});
