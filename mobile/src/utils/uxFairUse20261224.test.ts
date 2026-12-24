import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { ROUTE_HINT_TOAST_MS } from './routeEntry';

/**
 * 2026-12-24 Appetize 점검 뒤 작은 UX·공정사용 패치 회귀 검사.
 *
 * - 공정사용 한도 시트: `quota.fair_use === true`면 보상 광고 버튼을 숨기고 광고 없는 문장만 보여 준다.
 * - 담기 시트: 빈 링크일 때 주 버튼이 활성 '장소 찾기'처럼 보이지 않고, 눌렀을 때 안내가 다시 보인다.
 * - 동선 짜기: 아직 못 짤 때 안내가 충분히 오래 머물고, 행 터치 영역이 손가락이 벗어나도 눌린다.
 */
const SRC = fileURLToPath(new URL('..', import.meta.url));
const read = (relative: string) => readFileSync(path.join(SRC, relative), 'utf8');

test('AiQuotaSheet: fair_use 계정은 광고 보상 버튼을 숨기고 광고 없는 안내만 보여 준다', () => {
  const sheet = read('components/AiQuotaSheet.tsx');
  assert.match(sheet, /const fairUse = isFairUseQuota\(quota\);/);
  assert.match(sheet, /const watchAvailable = rewardedAvailable && !fairUse;/);
  // 보상 버튼·광고 혜택 줄은 watchAvailable 로만 그린다.
  assert.match(sheet, /\{watchAvailable \? \(\n\s*<PressableScale/);
  assert.match(sheet, /광고 없이 쓰는 하루 한도예요/);
  // 예전처럼 rewardedAvailable 만 보고 버튼을 그리지 않는다.
  assert.doesNotMatch(sheet, /\{rewardedAvailable \? \(\n\s*<PressableScale/);
  // 공정사용 안내는 서버 429 문구와 같은 말을 쓴다.
  assert.match(sheet, /\{fairUse \? \(\n\s*<Text kind="tight" style=\{styles\.footnote\}>\{FAIR_USE_LIMIT_MESSAGE\}<\/Text>/);
  // 판매 중인 광고 제거 권유는 fair_use 에서는 띄우지 않는다(이미 공정사용 계정).
  assert.match(sheet, /\{adFreeAvailable && !fairUse \? \(/);
});

test('AiQuota 타입: 서버 공정사용 필드를 받는다', () => {
  const types = read('api/types.ts');
  assert.match(types, /fair_use\?: boolean;/);
  assert.match(types, /fair_use_daily_limit\?: number \| null;/);
  assert.match(types, /referral_pass\?: boolean;/);
});

test('PasteLinkSheet: 빈 링크 주 버튼은 꿀빛 보조 버튼이고 같은 안내도 다시 떠오른다', () => {
  const sheet = read('components/PasteLinkSheet.tsx');
  assert.match(sheet, /variant=\{hasInput \? 'primary' : 'honey'\}/);
  assert.match(sheet, /const \[noticeNonce, setNoticeNonce\] = useState\(0\);/);
  assert.match(sheet, /const showNotice = useCallback\(\(message: string \| null\) => \{/);
  assert.match(sheet, /replayKey=\{`\$\{notice\}:\$\{noticeNonce\}`\}/);
  // 빈 클립보드 안내는 showNotice 로 번호를 올려 반복 탭에도 반응한다.
  assert.match(sheet, /showNotice\(clipboardErrorMessage\(read\.status\)\)/);
  assert.match(sheet, /showNotice\('클립보드의 링크를 넣었어요\.'\)/);
});

test('동선 짜기: 못 짤 때 안내가 4초 넘게 머물고 두 입구 모두 같은 시간을 쓴다', () => {
  assert.ok(ROUTE_HINT_TOAST_MS >= 4000, '안내가 2.6초 기본값보다 충분히 길어야 한다');
  const home = read('screens/HomeScreen.tsx');
  const uses = home.match(/durationMs: ROUTE_HINT_TOAST_MS/g) ?? [];
  assert.equal(uses.length, 2, '폴더 탭·지도 시트 동선 입구 모두 긴 안내를 쓴다');
  // 동선 짜기 행은 손가락이 살짝 벗어나도 눌리게 hitSlop 을 둔다.
  assert.match(home, /hitSlop=\{\{ top: 8, bottom: 8, left: 8, right: 8 \}\}/);
});
