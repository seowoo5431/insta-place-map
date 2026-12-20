import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import { GUIDE_STEPS } from './guide';
import { TOGETHER_SHARE_HEAD, togetherShareMessage } from './togetherShare';

/**
 * 구름이(이곤듀) 4차 결정 E — 확정 문구 회귀 검사 (2026-12-18).
 *
 * 확정 조합: 공유 카드는 안 2의 `이번 주말, 여기 어때?`. 해외 여행을 약속하는 표현은 넣지 않는다.
 * 2026-12-20 서우 님: "너무.글자가많은데?" — 온보딩 상단의 긴 머리말(안 1)은 화면에서 빼고
 * 작은 `사용 방법` 라벨과 단계 번호만 둔다. 단계 문구도 한 줄로 줄였다.
 * 스토어 부제·설명은 앱 이름 확정·심사 제출 전까지 스토어에 올리지 않는다(앱 문구 아님).
 */
const SRC = fileURLToPath(new URL('..', import.meta.url));

test('온보딩은 긴 머리말 없이 작은 라벨만 두고, 해외를 약속하지 않는다', () => {
  const guide = readFileSync(path.join(SRC, 'components', 'OnboardingGuide.tsx'), 'utf8');
  assert.equal(guide.includes('GUIDE_INTRO'), false, '긴 머리말 블록이 남았다');
  assert.equal(guide.includes('가까운 곳부터, 같이 갈 곳'), false, '긴 머리말이 남았다');
  assert.match(guide, /사용 방법/);
  assert.equal(GUIDE_STEPS.length, 3);
  const steps = GUIDE_STEPS.map((step) => `${step.title} ${step.body}`).join(' ');
  // 해외를 약속하지 않는다(D-4: 해외 링크는 좌표를 확정하지 않는다).
  assert.equal(/해외|일본|도쿄|오사카/.test(steps), false);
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
