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
 * 사용 방법은 단계 설명을 우선한다. 공유 카드는 안 2의 `이번 주말, 여기 어때?`. 해외 여행을 약속하는 표현은 넣지 않는다.
 * 스토어 부제·설명은 앱 이름 확정·심사 제출 전까지 스토어에 올리지 않는다(앱 문구 아님).
 */
const SRC = fileURLToPath(new URL('..', import.meta.url));

test('사용 방법의 머리말은 제목 한 줄과 현재 기능 안내만 담는다', () => {
  assert.equal(GUIDE_INTRO.headline, '장소 담는 법');
  assert.equal(GUIDE_INTRO.body, '공유한 장소를 확인하고 내 지도에 저장해요.');
  assert.doesNotMatch(GUIDE_INTRO.headline + GUIDE_INTRO.body, /해외|일본|도쿄|오사카/);
});

test('사용 방법 화면이 머리말과 세 단계의 데이터를 모두 사용한다', () => {
  const guide = readFileSync(path.join(SRC, 'components', 'OnboardingGuide.tsx'), 'utf8');
  assert.match(guide, /GUIDE_INTRO\.headline/);
  assert.match(guide, /GUIDE_INTRO\.body/);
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
