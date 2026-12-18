'use strict';
/**
 * 공유 확장 마무리 플러그인 검사.
 *
 * - 확장 타깃의 빌드 번호를 앱과 같은 값으로 맞추는가(TestFlight `CFBundleVersion Mismatch` 방지)
 * - 확장 표시 이름이 `땅콩` 인가(공유 시트에 내부 타깃 이름이 새지 않게)
 * - `app.config.ts` 의 플러그인 순서가 커스텀 공유 화면을 지키는가(역순 실행)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { syncExtensionBuildNumber, withDisplayName, DISPLAY_NAME, SWIFT_MARKER } = require('./withIosShare.cjs')._test;

const MOBILE = join(__dirname, '..', '..');

function fakeProject(configs) {
  return { pbxXCBuildConfigurationSection: () => configs };
}

test('확장 타깃의 CURRENT_PROJECT_VERSION 만 앱 빌드 번호로 맞춘다', () => {
  const configs = {
    A: { buildSettings: { PRODUCT_NAME: '"app"', CURRENT_PROJECT_VERSION: '"1"' } },
    B: { buildSettings: { PRODUCT_NAME: '"PinmapShareExtension"', CURRENT_PROJECT_VERSION: '"1"' } },
    C: { buildSettings: { PRODUCT_NAME: '"PinmapShareExtension"', CURRENT_PROJECT_VERSION: '"7"' } },
    D: { name: 'comment-entry' },
  };
  const changed = syncExtensionBuildNumber(fakeProject(configs), 'PinmapShareExtension', '1019');
  assert.equal(changed, 2);
  assert.equal(configs.B.buildSettings.CURRENT_PROJECT_VERSION, '"1019"');
  assert.equal(configs.C.buildSettings.CURRENT_PROJECT_VERSION, '"1019"');
  assert.equal(configs.A.buildSettings.CURRENT_PROJECT_VERSION, '"1"');
});

test('빌드 번호가 없으면 아무것도 바꾸지 않는다', () => {
  const configs = { B: { buildSettings: { PRODUCT_NAME: 'PinmapShareExtension', CURRENT_PROJECT_VERSION: '1' } } };
  assert.equal(syncExtensionBuildNumber(fakeProject(configs), 'PinmapShareExtension', ''), 0);
  assert.equal(configs.B.buildSettings.CURRENT_PROJECT_VERSION, '1');
});

test('확장 표시 이름은 땅콩, 타깃 이름은 그대로 둔다', () => {
  const plist = withDisplayName({ CFBundleDisplayName: 'PinmapShareExtension', CFBundleName: '$(PRODUCT_NAME)' });
  assert.equal(plist.CFBundleDisplayName, DISPLAY_NAME);
  assert.equal(DISPLAY_NAME, '땅콩');
  assert.equal(plist.CFBundleName, '$(PRODUCT_NAME)');
});

test('공유 화면 코드에 표식이 있어 덮어쓰기를 알아챌 수 있다', () => {
  const swift = readFileSync(join(__dirname, 'ShareViewController.swift'), 'utf8');
  assert.match(swift, new RegExp(SWIFT_MARKER));
});

test('app.config.ts 는 withIosShare 를 expo-share-intent 보다 앞에 둔다(역순 실행)', () => {
  const config = readFileSync(join(MOBILE, 'app.config.ts'), 'utf8');
  const custom = config.indexOf('./plugins/ios-share/withIosShare.cjs');
  const shareIntent = config.indexOf("'expo-share-intent'");
  assert.ok(custom > 0, '커스텀 공유 플러그인이 없다');
  assert.ok(shareIntent > 0, 'expo-share-intent 가 없다');
  assert.ok(custom < shareIntent, '순서가 바뀌면 기본 공유 화면이 마지막에 덮어써요');
});

test('빌드 번호는 고정 1 이 아니라 빌드마다 정해진다', () => {
  const config = readFileSync(join(MOBILE, 'app.config.ts'), 'utf8');
  assert.match(config, /buildNumber: IOS_BUILD_NUMBER/);
  assert.match(config, /GITHUB_RUN_NUMBER/);
  assert.doesNotMatch(config, /iOS: \{[^}]*buildNumber: '1'/);
});

test('앱 프라이버시 매니페스트에 UserDefaults(CA92.1)가 선언돼 있다', () => {
  const config = readFileSync(join(MOBILE, 'app.config.ts'), 'utf8');
  assert.match(config, /privacyManifests/);
  assert.match(config, /NSPrivacyAccessedAPICategoryUserDefaults/);
  assert.match(config, /CA92\.1/);
});

test('공유 확장은 링크가 여러 개여도 게시물 하나를 골라 받는다(2026-12-13)', () => {
  const swift = readFileSync(join(__dirname, 'ShareViewController.swift'), 'utf8');
  // 예전에는 `webLinks.count == 1` 만 받아, 인스타가 같은 게시물을 URL·본문·og:url 로
  // 여러 번 보내면 "게시물 링크를 하나씩 공유해 주세요"로 끝났다.
  assert.doesNotMatch(swift, /webLinks\.count == 1/);
  assert.match(swift, /Self\.pickLink\(links\)/);
  // 추적 파라미터를 지워 같은 게시물을 하나로 본다.
  assert.match(swift, /private static func canonicalKey\(_ url: URL\) -> String/);
  assert.match(swift, /for prefix in \["www\.", "m\."\]/);
  // 여럿이면 인스타·유튜브·지도 링크를 고른다.
  assert.match(swift, /private static func pickLink\(_ links: \[URL\]\) -> URL\?/);
  assert.match(swift, /"instagram\.com", "instagr\.am"/);
  // 서버가 느릴 때(콜드 스타트) 6초에 끊기지 않게 여유를 둔다.
  assert.match(swift, /timeoutInterval: 10/);
});

test('공유 확장은 폴더 선택·완료 화면 없이 바로 닫고 상단 알림만 띄운다(2026-12-07)', () => {
  const swift = readFileSync(join(__dirname, 'ShareViewController.swift'), 'utf8');
  // 폴더 선택 UI 와 전체 화면 완료 창이 사라졌다.
  assert.doesNotMatch(swift, /pickFolder|어느 폴더에 담을까요/);
  assert.doesNotMatch(swift, /땅콩에 링크를 보냈어요/);
  assert.doesNotMatch(swift, /folder_id: await|folder_id: folderId/);
  // 접수/보관 안내는 iOS 상단 배너(UNUserNotificationCenter)로만 한다.
  assert.match(swift, /import UserNotifications/);
  assert.match(swift, /UNUserNotificationCenter\.current\(\)/);
  assert.match(swift, /땅콩에서 장소를 찾고 있어요/);
  assert.match(swift, /땅콩을 열면 이어서 담아요/);
  // 권한이 없으면 배너를 건너뛰고, 있으면 바로 띄운다(확장에서 권한 창을 띄우지 않는다).
  assert.match(swift, /notificationSettings\(\)/);
  assert.match(swift, /\.authorized, \.provisional, \.ephemeral/);
  assert.doesNotMatch(swift, /requestAuthorization/);
  // 서버 접수 전에 기기 큐에 먼저 보관하고, 접수되면 뺀다.
  assert.match(swift, /queue\(payload\)/);
  assert.match(swift, /dequeue\(payload\.url\)/);
  // 창은 접수 직후 스스로 닫는다(별도 '닫기' 버튼을 기다리지 않는다).
  assert.match(swift, /private func close\(\) \{\n    extensionContext\?\.completeRequest/);
  // 12차에 인자(onlyWhenEnabled)가 붙어 여러 줄 호출이 됐다 — 문구는 그대로 확인한다.
  assert.match(
    swift,
    /await notify\(\s*title: "땅콩에서 장소를 찾고 있어요",\s*body: "분석이 끝나면 알려드릴게요\.",/
  );
  assert.doesNotMatch(swift, /closeButton/);
});
