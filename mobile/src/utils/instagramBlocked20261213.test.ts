import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import {
  INSTAGRAM_BLOCKED_MESSAGE,
  INSTAGRAM_BLOCKED_PLACEHOLDER,
  INSTAGRAM_BLOCKED_SHORT,
  isInstagramBlocked,
  shareLocationReviewMessage,
} from './shareInput';
import type { ExtractResponse } from '../api/types';

/**
 * 2026-12-13 인스타 차단 안내 + 저장 직후 사진·메뉴 선반입 회귀.
 *
 * 서우 님: 인스타에서 공유하면 사진·메뉴가 늦게 뜨고, 인스타가 로그인 벽·비공개·삭제로
 * 본문을 막으면 "게시물 설명을 충분히 읽지 못했어요"라는 막막한 문장만 떴다. 이제
 * ① 차단된 글에는 "가게 이름만 입력하면 바로 찾아 담아 드릴게요!"로 이어서 저장하게 하고
 * ② 저장이 끝난 그 자리에서 사진·메뉴·영업시간을 미리 받아 둔다.
 */

const HERE = dirname(fileURLToPath(import.meta.url));
const MOBILE = join(HERE, '..', '..');

function source(path: string): string {
  return readFileSync(join(MOBILE, path), 'utf8');
}

function extract(signals: Partial<ExtractResponse['signals']>, draft: Partial<ExtractResponse['draft']> = {}): ExtractResponse {
  return {
    draft: { name: '이름 미확인', category: '기타', ...draft },
    signals: {
      has_url: true, is_instagram: true, fetched_source: 'instagram_blocked',
      text_length: 0, name_source: 'none', ...signals,
    },
    candidates: [],
    needs_review: ['name'],
    confidence: 0.1,
    warnings: ['캡션이 없어요. 게시물 설명을 붙여넣어 주세요.'],
    seek_text: true,
    saved: null,
  } as ExtractResponse;
}

test('인스타 차단 신호만 차단 안내로 읽는다', () => {
  assert.equal(isInstagramBlocked(extract({})), true);
  assert.equal(isInstagramBlocked(extract({ fetched_source: 'instagram_og' })), false);
  assert.equal(isInstagramBlocked(extract({ fetched_source: 'naver_blog_blocked' })), false);
  assert.equal(isInstagramBlocked(null), false);
  assert.equal(isInstagramBlocked(undefined), false);
});

test('차단된 인스타 글은 무엇이 막혔는지와 다음 행동을 알려 준다', () => {
  const message = shareLocationReviewMessage(extract({}), true, null);
  assert.equal(message, INSTAGRAM_BLOCKED_MESSAGE);
  assert.match(message ?? '', /인스타에서 글 내용을 막아 뒀어요/);
  assert.match(message ?? '', /가게 이름만 입력하면/);
  // 다음 행동이 빠진 예전 문장은 더 이상 쓰지 않는다.
  assert.doesNotMatch(message ?? '', /설명을 충분히 읽지 못했어요/);
});

test('막히지 않은 다른 플랫폼(네이버 블로그·웹)은 예전 안내를 유지한다', () => {
  const blog = shareLocationReviewMessage(extract({ fetched_source: 'naver_blog_blocked' }), true, null);
  assert.match(blog ?? '', /게시물 설명을 충분히 읽지 못했어요/);
  const web = shareLocationReviewMessage(extract({ fetched_source: 'web_blocked' }), true, null);
  assert.match(web ?? '', /게시물 설명을 충분히 읽지 못했어요/);
});

test('분석이 성공했으면(실패 아님) 차단 문구를 띄우지 않는다', () => {
  assert.equal(shareLocationReviewMessage(extract({}), false, null), null);
});

test('분석 실패 오류 문구(서버·네트워크)는 차단 안내보다 먼저 그대로 보여 준다', () => {
  const message = shareLocationReviewMessage(extract({}), true, '분석 서버 연결을 확인해 주세요.');
  assert.equal(message, '분석 서버 연결을 확인해 주세요.');
});

test('공유 확인 화면: 차단된 글이면 잠금 안내 + 이름만 넣는 칸이 나온다', () => {
  const screen = source('src/screens/ShareConfirmScreen.tsx');
  assert.match(screen, /const blockedInstagram = failed && isInstagramBlocked\(state\.extract\)/);
  assert.match(screen, /\{INSTAGRAM_BLOCKED_MESSAGE\}/);
  assert.match(screen, /placeholder=\{blockedInstagram \? INSTAGRAM_BLOCKED_PLACEHOLDER : '가게명이나 주소로 검색'\}/);
  // 무엇을 넣어야 하는지 바로 알 수 있게 그 칸에 커서를 둔다.
  assert.match(screen, /autoFocus=\{blockedInstagram\}/);
  assert.match(screen, /accessibilityLabel=\{blockedInstagram \? '가게 이름으로 찾기' : '직접 장소 검색어'\}/);
  assert.equal(INSTAGRAM_BLOCKED_PLACEHOLDER, '가게 이름만 입력해 보세요');
});

test('분석 결과함: 차단된 글은 "저장하지 못함"이 아니라 가게 이름으로 찾기로 안내한다', () => {
  const inbox = source('src/screens/AnalysisInboxScreen.tsx');
  assert.match(inbox, /const blocked = !saved && !working && isInstagramBlocked\(job\.result\)/);
  assert.match(inbox, /blocked \? '가게 이름으로 찾기'/);
  assert.match(inbox, /blocked \? INSTAGRAM_BLOCKED_SHORT/);
  assert.match(inbox, /blocked \? colors\.inkSoft/);
  assert.equal(INSTAGRAM_BLOCKED_SHORT, '인스타가 내용을 막았어요 · 가게 이름으로 찾기');
});

test('저장이 끝나면 그 자리에서 사진·메뉴·영업시간을 미리 받아 둔다', () => {
  const hook = source('src/hooks/useShareReceiver.ts');
  // 분석 카드 저장(서버 분석 저장)과 일반 저장 모두 같은 길을 탄다.
  assert.match(hook, /import \{ scheduleVenueWarmup \} from '\.\.\/services\/venueWarmup'/);
  assert.match(hook, /const place = selectedId \? await queue\.save\(selectedId, payload\) : await api\.createPlace\(payload\);/);
  assert.match(hook, /scheduleVenueWarmup\(api, \[place\]\);\n\s+return place;/);
  assert.match(hook, /const markSaved = useCallback\(async \(place: Place\) => \{\n\s+scheduleVenueWarmup\(api, \[place\]\);/);
});
