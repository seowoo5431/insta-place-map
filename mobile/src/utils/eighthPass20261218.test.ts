import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import {
  coordinateCaption,
  inlineWarningsVisible,
  nameSourceSuffix,
  nameSourceText,
} from './copyConsistency20261218';
import { REVIEW_FIELD_LABELS, reviewSummary } from './evidence';
import { SEARCH_LABELS } from './placeSearch';
import { extractPhaseDetail, extractPhaseTitle } from './extractStatus';

/**
 * 8차 B·C 회귀 — 온보딩 여백 재배치, 빈 상태 좌우 여백, 사용자 문구의 기술 용어 정리,
 * A-6 후속(고친 칸의 서버 경고문은 접힌 화면에서 숨김).
 */
const SRC = fileURLToPath(new URL('..', import.meta.url));

// ── C. 사용자 문구 기술 용어 ────────────────────────────────────────────
test('이름 출처: 내부 값 caption 을 사람이 읽는 문장으로 바꾼다', () => {
  assert.equal(nameSourceText('caption'), '이름은 게시물 글에서 찾았어요');
  assert.equal(nameSourceText('first_line'), '이름은 게시물 글에서 찾았어요');
  assert.equal(nameSourceText('map_search'), '이름은 지도에서 찾았어요');
  assert.equal(nameSourceText('address_search'), '이름은 지도에서 찾았어요');
  assert.equal(nameSourceText('json_ld'), '이름은 게시물 정보에서 찾았어요');
  assert.equal(nameSourceText('video_title'), '이름은 게시물 제목에서 찾았어요');
  assert.equal(nameSourceText('ai'), '이름은 AI가 찾았어요');
  assert.equal(nameSourceText('fallback'), null);
  assert.equal(nameSourceText(''), null);
  assert.equal(nameSourceSuffix('caption'), ' · 이름은 게시물 글에서 찾았어요');
  assert.equal(nameSourceSuffix(null), '');
});

test('화면 문구에 좌표·서버·caption·토큰이 남아 있지 않다', () => {
  const values: string[] = [
    ...Object.values(SEARCH_LABELS),
    ...Object.values(REVIEW_FIELD_LABELS),
    extractPhaseTitle('starting'),
    extractPhaseTitle('checking'),
    extractPhaseTitle('slow'),
    extractPhaseDetail('starting'),
    extractPhaseDetail('checking'),
    extractPhaseDetail('slow'),
    coordinateCaption('exact'),
    coordinateCaption('approx'),
    coordinateCaption('manual'),
    coordinateCaption(null),
    reviewSummary(['address', 'coords']) ?? '',
  ];
  for (const text of values) {
    assert.equal(/좌표|서버|caption|토큰/.test(text), false, `기술 용어가 남았다: ${text}`);
  }
});

test('저장 확인 화면: 세부 정보 설명과 확인 줄이 바뀐 문구를 쓴다', () => {
  const screen = readFileSync(path.join(SRC, 'screens', 'ShareConfirmScreen.tsx'), 'utf8');
  assert.match(screen, /카테고리·대표 메뉴·한줄 소개·메모·태그·위치 직접 입력/);
  // 12차 E: 'AI 확인 정도 61%'·이름 출처 같은 기술 표현은 기본 화면에서 뺐다.
  assert.equal(screen.includes('AI 확인 정도'), false, 'AI 확인 정도가 남았다');
  assert.equal(screen.includes('nameSourceSuffix(state.extract?.signals?.name_source)'), false, '이름 출처 줄이 남았다');
  assert.equal(screen.includes('서버 정확도'), false, '서버 정확도가 남았다');
  assert.equal(screen.includes('이름 근거'), false, '이름 근거가 남았다');
  assert.equal(screen.includes('좌표 직접'), false, '좌표 직접 입력이 남았다');
  assert.equal(screen.includes('상호 단위 좌표'), false, '상호 단위 좌표가 남았다');
});

// ── C-3. A-6 후속: 고친 칸의 서버 경고문은 접힌 화면에서 숨긴다 ─────────
const BASE = {
  name: '을지작업장',
  region: '을지로3가',
  address: '',
  latText: '37.5663',
  lngText: '126.9912',
  menusText: '',
};
const WARNINGS = ['게시물 주소와 지도 주소가 달라요. 실제 주소를 확인해 주세요.'];

test('서버 경고문: 사용자가 관련 칸을 고치기 전에는 접힌 화면에도 보인다', () => {
  assert.equal(inlineWarningsVisible(false, false, WARNINGS, BASE, { ...BASE }), true);
  // 공백만 다른 건 고친 것으로 보지 않는다.
  assert.equal(inlineWarningsVisible(false, false, WARNINGS, BASE, { ...BASE, name: ' 을지작업장 ' }), true);
});

test('서버 경고문: 사용자가 관련 칸을 고치면 접힌 화면에서 숨긴다', () => {
  const edits = [
    { name: '을지작업장 본점' },
    { region: '서울 중구 을지로3가' },
    { address: '서울 중구 을지로3가 12' },
    { latText: '37.5' },
    { lngText: '126.9' },
    { menusText: '아메리카노 5,000원' },
  ];
  for (const edit of edits) {
    assert.equal(
      inlineWarningsVisible(false, false, WARNINGS, BASE, { ...BASE, ...edit }),
      false,
      `고친 칸인데 경고가 남았다: ${JSON.stringify(edit)}`,
    );
  }
});

test('서버 경고문: 펼친 상세·직접 입력·경고 없음이면 접힌 인라인은 그리지 않는다', () => {
  assert.equal(inlineWarningsVisible(true, false, WARNINGS, BASE, { ...BASE }), false);
  assert.equal(inlineWarningsVisible(false, true, WARNINGS, BASE, { ...BASE }), false);
  assert.equal(inlineWarningsVisible(false, false, [], BASE, { ...BASE }), false);
  assert.equal(inlineWarningsVisible(false, false, null, BASE, { ...BASE }), false);
});

test('저장 확인 화면: 접힌 경고문은 inlineWarningsVisible 판정을 거쳐 그린다', () => {
  const screen = readFileSync(path.join(SRC, 'screens', 'ShareConfirmScreen.tsx'), 'utf8');
  // 12차 E: 메뉴 관련 문장을 걸러 낸 shownWarnings 로 그린다.
  assert.match(screen, /shownWarnings\.length > 0 && inlineWarningsVisible\(detailsOpen, manualEntry, shownWarnings, baseline, values\)/);
  // 펼친 상세 영역의 경고 기록은 그대로 남는다(단, 메뉴 문장은 걸러 낸 목록).
  assert.match(screen, /\{detailsOpen && shownWarnings\.length \?/);
});

// ── B. 온보딩 여백 재배치 ───────────────────────────────────────────────
test('온보딩: 그룹을 세로 가운데에 두고, 글자를 줄인 만큼 목업을 크게 키운다', () => {
  const guide = readFileSync(path.join(SRC, 'components', 'OnboardingGuide.tsx'), 'utf8');
  assert.match(guide, /page: \{ flexGrow: 1, justifyContent: 'center', paddingHorizontal: spacing\.screen, paddingVertical: spacing\.md \}/);
  // 2026-12-20 v3: 제목·설명이 한 줄로 줄어 슬롯을 없앴다.
  assert.match(guide, /copy: \{ gap: spacing\.xs \}/);
  // 2026-12-20 v3: 아이폰 목업을 230×416(작은 화면 190×344)으로 키웠다.
  assert.match(guide, /stage: \{ height: 424, alignItems: 'center', justifyContent: 'center' \}/);
  assert.match(guide, /stageTight: \{ height: 352 \}/);
  assert.match(guide, /phoneBox: \{ width: 230, height: 416, alignItems: 'center', justifyContent: 'center' \}/);
  assert.match(guide, /phoneBoxTight: \{ width: 190, height: 344 \}/);
  assert.match(guide, /phoneScaler: \{ width: 166, height: 300, transform: \[\{ scale: 1\.386 \}\] \}/);
  // 1단계 팁 줄은 뺐다(시선을 빼앗지 않게).
  assert.equal(guide.includes('tipSlot'), false);
});

// ── C-1. 빈 상태 안내문 좌우 여백 ───────────────────────────────────────
test('빈 상태: 지도 시트 빈 상태 안내문에 좌우 24 여백을 준다', () => {
  const home = readFileSync(path.join(SRC, 'screens', 'HomeScreen.tsx'), 'utf8');
  assert.match(home, /mapEmptyBox: \{ alignSelf: 'stretch', paddingHorizontal: spacing\.xl \}/);
  assert.match(home, /styles\.emptyBox, styles\.mapEmptyBox/);
  assert.match(home, /emptyBody: \{ \.\.\.typography\.small, color: colors\.inkSoft, textAlign: 'center' \}/);
});
