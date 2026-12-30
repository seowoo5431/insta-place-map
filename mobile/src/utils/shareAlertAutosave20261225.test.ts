import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

// 2026-12-25 서우 님 3단계 공유 알림 회귀 검사(구조 검사 — 실기기는 TestFlight 빌드로 확인한다).
//   ① 공유 확장: "현재 장소를 분석하는 중입니다"
//   ② 저장 완료: "{장소명} 장소가 확인되어 저장되었습니다" (서버 푸시·앱 JS 알림 같은 문구)
//   ③ 찾지 못함: "보내주신 장소를 찾지 못했어요"
// 2026-12-30 서우 님 지시("확인해주세요 안나오게해"): 확인 필요(needs_review)는 알림을 띄우지 않는다.
const source = (file: string) => readFile(resolve(process.cwd(), file), 'utf8');

test('앱 JS 완료 알림은 서버 푸시 문구와 같은 3단계 문구를 쓰고, 확인 필요 결과는 알림을 띄우지 않는다', async () => {
  const native = await source('src/services/analysisNotificationsNative.ts');
  const copy = await source('src/services/analysisNotificationCopy.ts');
  assert.match(copy, /장소가 확인되어 저장되었습니다/);
  assert.match(copy, /보내주신 장소를 찾지 못했어요/);
  assert.match(copy, /이미 담은 장소예요/);
  assert.doesNotMatch(copy, /확인해 주세요/);
  assert.doesNotMatch(native, /확인해 주세요/);
  assert.match(copy, /return null;/); // needs_review → 알림 없음(결과함에만 남김)
  assert.match(native, /const copy = analysisAlertCopy\(job\);/);
  assert.match(native, /if \(!copy\) return;/);
  assert.doesNotMatch(copy, /'장소를 담았어요'/);
  assert.doesNotMatch(copy, /'장소 후보를 찾았어요'/);
  assert.doesNotMatch(copy, /'장소를 저장하지 못했어요'/);
  assert.match(copy, /const savedTitle = savedName \? `\$\{savedName\} 장소가 확인되어 저장되었습니다` : '장소가 확인되어 저장되었습니다'/);
});

test('공유 확장은 접수 직후 분석 중 배너를 한 번만 띄우고, 본 앱 완료 처리는 배너를 다시 띄우지 않는다', async () => {
  const swift = await source('plugins/ios-share/ShareViewController.swift');
  assert.match(swift, /"현재 장소를 분석하는 중입니다"/);
  assert.match(swift, /notifyAnalyzing\(\)/);
  const subscriber = await source('modules/ttangkong-widget/ios/ShareUploadBackgroundSubscriber.swift');
  assert.doesNotMatch(subscriber, /UNUserNotificationCenter/);
  assert.doesNotMatch(subscriber, /notifyAcceptedIfEnabled/);
});

test('공유 시트 안내 문구는 새 알림 문구와 어긋나지 않는다', async () => {
  const screen = await source('src/screens/ShareConfirmScreen.tsx');
  assert.doesNotMatch(screen, /‘담았어요’와 ‘확인해 주세요’ 두 가지만 알림으로 보내요/);
  assert.match(screen, /앱을 열지 않아도 장소를 찾으면 결과를 알림으로 보내 드려요\./);
  const account = await source('src/screens/AccountScreen.tsx');
  assert.match(account, /장소를 분석하는 중이라고 안내를 띄웁니다/);
});
