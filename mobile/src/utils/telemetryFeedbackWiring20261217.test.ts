import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

/**
 * 구조 회귀 검사(2026-12-17) — Sentry·PostHog·인앱 피드백이 실제 앱 흐름에 연결돼 있는지.
 * 실제 기기 전송·서버 저장은 이 검사가 대신하지 않는다(단위 테스트 + 서버 pytest 가 맡는다).
 */
const source = (file: string) => readFile(resolve(process.cwd(), file), 'utf8');

test('분석·오류 감지기는 react-native 를 import 하지 않는다(열쇠 없이도 안전)', async () => {
  for (const file of ['src/services/analytics.ts', 'src/services/errorMonitoring.ts']) {
    const body = await source(file);
    assert.doesNotMatch(body, /from 'react-native'/, `${file} 는 네이티브 모듈을 쓰면 안 된다`);
    assert.doesNotMatch(body, /from 'expo-/, `${file} 는 Expo 모듈을 쓰면 안 된다`);
  }
});

test('전역 오류·렌더 오류 모두 기기 기록과 함께 Sentry 로 보낸다', async () => {
  const boundary = await source('src/components/AppErrorBoundary.tsx');
  const global = await source('src/services/globalErrorHandler.ts');
  const entry = await source('index.ts');
  assert.match(boundary, /reportError\(error, \{ kind: 'render'/);
  assert.match(global, /reportError\(error, \{ kind: 'global'/);
  assert.match(entry, /initErrorMonitoring\(\)/);
});

test('퍼널 이벤트가 실제 서버 호출 자리에서 나간다', async () => {
  const client = await source('src/api/client.ts');
  assert.match(client, /track\('extract_started', \{ mode: 'analysis' \}\)/);
  assert.match(client, /track\('extract_started', \{ mode: 'link' \}\)/);
  assert.match(client, /track\('extract_started', \{ mode: 'multi' \}\)/);
  assert.match(client, /track\('extract_succeeded'/);
  assert.match(client, /track\('extract_failed'/);
  assert.match(client, /trackOnce\(`extract-ok:\$\{job\.id\}`/);
  assert.match(client, /track\('place_saved', \{ source: 'direct' \}\)/);
  assert.match(client, /track\('place_saved', \{ source: 'analysis' \}\)/);
  assert.match(client, /track\('folder_added'/);
  assert.match(client, /track\('route_created'/);
  assert.match(client, /track\('together_shared'\)/);
});

test('로그인·온보딩 이벤트와 계정 식별이 앱 루트에 연결돼 있다', async () => {
  const root = await source('App.tsx');
  assert.match(root, /track\('login_guest'\)/);
  assert.match(root, /track\('login_apple'\)/);
  assert.match(root, /track\('login_kakao'\)/);
  assert.match(root, /track\('login_naver'\)/);
  assert.match(root, /track\('login_google'\)/);
  assert.match(root, /track\('onboarding_completed'\)/);
  assert.match(root, /track\('onboarding_skipped'/);
  assert.match(root, /identifyAnalytics\(auth\.status === 'signedIn'/);
  // 설정에서 다시 연 '사용법'은 온보딩으로 세지 않는다.
  assert.match(root, /if \(screen === 'guide'\) guideOnboarding\.current = false;/);
});

test("내 정보에 '의견 보내기'가 있고 서버 /api/feedback 으로 보낸다", async () => {
  const screen = await source('src/screens/AccountScreen.tsx');
  const client = await source('src/api/client.ts');
  assert.match(screen, /title="의견 보내기"/);
  assert.match(screen, /await api\.sendFeedback\(\{/);
  assert.match(screen, /category: feedbackCategory/);
  assert.match(client, /request<FeedbackResponse>\('\/api\/feedback'/);
  assert.match(client, /sendFeedback\(payload: FeedbackPayload/);
});

test('안내(OnboardingGuide)는 닫히는 이유를 앱에 알려 준다', async () => {
  const guide = await source('src/components/OnboardingGuide.tsx');
  assert.match(guide, /onExit\?: \(reason: 'try_link' \| 'later' \| 'close'\) => void/);
  assert.match(guide, /closeWith\('try_link'\)/);
  assert.match(guide, /closeWith\('later'\)/);
  assert.match(guide, /closeWith\('close'\)/);
});


test('내 정보: 접수 배너와 결과 권한은 알림 행 아래에서 독립적으로 조작한다', async () => {
  const account = await source('src/screens/AccountScreen.tsx');
  const group = account.slice(account.indexOf('title="알림"'), account.indexOf('{/* 밝기'));
  assert.match(group, /expanded=\{notificationsOpen\}/);
  assert.match(group, /notificationsOpen \? \(/);
  assert.match(group, /공유 접수 배너[\s\S]*onValueChange=\{onToggleAcceptedBanner\}/);
  assert.match(group, /공유 결과 알림[\s\S]*onEnableAnalysisAlerts\(\)[\s\S]*Linking\.openSettings/);
});
