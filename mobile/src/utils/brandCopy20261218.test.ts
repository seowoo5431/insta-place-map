import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import { GUIDE_INTRO, GUIDE_STEPS } from './guide';
import { TOGETHER_SHARE_HEAD, togetherShareMessage } from './togetherShare';

/**
 * 구름이(이곤듀) 4차 결정 E — 확정 문구 회귀 검사 (2026-12-18).
 *
 * 확정 조합: 온보딩은 안 1(`가까운 곳부터, 같이 갈 곳` + 한 줄 설명),
 * 공유 카드는 안 2의 `이번 주말, 여기 어때?`. 해외 여행을 약속하는 표현은 넣지 않는다.
 * 스토어 부제·설명은 앱 이름 확정·심사 제출 전까지 스토어에 올리지 않는다(앱 문구 아님).
 */
const SRC = fileURLToPath(new URL('..', import.meta.url));

test('온보딩 머리말은 구름이 4차 확정(안 1) 문구 그대로다', () => {
  assert.equal(GUIDE_INTRO.headline, '가까운 곳부터, 같이 갈 곳');
  assert.equal(
    GUIDE_INTRO.body,
    '인스타에서 본 맛집·카페를 저장하고, 이번 주에 같이 갈 곳으로 정해요',
  );
  // 해외를 약속하지 않는다(D-4: 해외 링크는 좌표를 확정하지 않는다).
  assert.equal(/해외|일본|도쿄|오사카/.test(GUIDE_INTRO.headline + GUIDE_INTRO.body), false);
});

test('첫 실행은 기존 브랜드 한 줄을 유지하고, 도움말은 간단한 제목을 사용한다', () => {
  const guide = readFileSync(path.join(SRC, 'components', 'OnboardingGuide.tsx'), 'utf8');
  assert.match(guide, /firstRun \? GUIDE_INTRO\.headline/);
  assert.match(guide, /장소 담는 법/);
  assert.equal(GUIDE_STEPS.length, 3);
});

test('공유 카드 첫 줄은 구름이 4차 확정(안 2) 문구 그대로다', () => {
  assert.equal(TOGETHER_SHARE_HEAD, '이번 주말, 여기 어때?');
  const message = togetherShareMessage(
    { id: 'pl_test', name: '어니언 성수', region: '성수동' },
    { share_url: 'https://pinmap.app/s/abc123', name: '어니언 성수', region: '성수동' },
  );
  assert.equal(
    message,
    '이번 주말, 여기 어때?\n어니언 성수 · 성수동\n땅콩에서 보낸 지도예요. 링크를 누르면 열려요.\nhttps://pinmap.app/s/abc123',
  );
});
