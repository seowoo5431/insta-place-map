import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 출시·심사 대응 5종이 화면·흐름에 실제로 이어져 있는지 확인하는 구조 검사.
 *
 * 1) Apple authorizationCode 전달(계정 삭제 토큰 회수)
 * 2) 공유 코멘트 신고·작성자 숨기기
 * 3) 게스트 → 로그인 장소 이어가기
 * 4) (서버) 사용자별 레이트리밋 — 앱은 429 문구를 그대로 보여 준다
 * 5) 미리보기 카드·상세의 '다녀왔어요' 원탭 도장
 */
const SRC = fileURLToPath(new URL('..', import.meta.url));
const MOBILE = fileURLToPath(new URL('../..', import.meta.url));

function read(relative: string): string {
  return readFileSync(path.join(SRC, relative), 'utf8');
}

test('Apple 로그인은 authorizationCode 를 서버로 넘긴다', () => {
  const providers = read('services/authProviders.ts');
  assert.match(providers, /authorizationCode: string \| null/);
  assert.match(providers, /authorizationCode: \(credential\.authorizationCode/);
  const actions = read('services/authActions.ts');
  assert.match(actions, /authorizationCode: credential\.authorizationCode/);
  const client = read('api/client.ts');
  assert.match(client, /authorization_code: opts\?\.authorizationCode/);
});

test('공유 코멘트에 신고·작성자 숨기기 메뉴가 붙는다', () => {
  const screen = read('screens/SharedMapScreen.tsx');
  assert.match(screen, /reportSharedComment/);
  assert.match(screen, /blockAuthor/);
  assert.match(screen, /이 작성자 코멘트 숨기기/);
  assert.match(screen, /visibleComments\(item\.comments, blocked\)/);
  const service = read('services/blockedAuthors.ts');
  assert.match(service, /BLOCKED_AUTHORS_KEY/);
});

test('게스트 설정에 로그인 이어가기 메뉴가 있고 App 이 그 화면을 연다', () => {
  const account = read('screens/AccountScreen.tsx');
  assert.match(account, /로그인하고 내 장소 이어가기/);
  assert.match(account, /onLinkAccount/);
  const app = readFileSync(path.join(MOBILE, 'App.tsx'), 'utf8');
  assert.match(app, /linkWithApple/);
  assert.match(app, /<LoginScreen\s+mode="link"/);
  assert.match(app, /afterSettings === 'link'/);
  const login = read('screens/LoginScreen.tsx');
  assert.match(login, /mode\?: 'signIn' \| 'link'/);
  assert.match(login, /내 장소 이어가기/);
});

test("미리보기 카드와 상세에 '다녀왔어요' 원탭 도장이 있다", () => {
  const home = read('screens/HomeScreen.tsx');
  assert.match(home, /const toggleVisited = useCallback/);
  assert.match(home, /api\.updatePlace\(place\.id, \{ visited: next \}\)/);
  assert.match(home, /다녀왔어요 도장을 찍었어요/);
  assert.match(home, /styles\.stampButton/);
  const detail = read('screens/PlaceDetailScreen.tsx');
  assert.match(detail, /const toggleVisitedNow = useCallback/);
  assert.match(detail, /onPress=\{\(\) => void toggleVisitedNow\(\)\}/);
  // 칩을 눌러도 '기록 저장'을 기다리지 않는다(즉시 서버 저장).
  assert.match(detail, /visited: next,\n\s+visited_at:/);
});

test('계정 삭제 결과가 Apple 연결 해제 여부를 안내한다', () => {
  const actions = read('services/authActions.ts');
  assert.match(actions, /result\.apple_revoked/);
  assert.match(actions, /Apple 로그인 연결 해제/);
});
