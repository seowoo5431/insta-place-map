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

test('기본 담기와 폴더 선택은 같은 접수 시트를 쓰고, 접수는 저장 완료가 아니다', () => {
  const swift = readFileSync(join(__dirname, 'ShareViewController.swift'), 'utf8');
  const destination = readFileSync(join(__dirname, 'ShareDestinationView.swift'), 'utf8');
  assert.match(destination, /어디에 담을까요/);
  assert.match(destination, /그냥 담기/);
  assert.match(swift, /sheet\.onSelect = /);
  assert.match(swift, /folder_id: folder/);
  assert.match(swift, /collection_id: content\.folder_id/);
  assert.match(swift, /decoded\.collection_id == item\.collection_id/);
  assert.match(swift, /finishReceipt\("링크를 받았어요"\)/);
  assert.doesNotMatch(swift, /requestAuthorization|view\.isHidden = true/);
  const prepare = swift.slice(swift.indexOf('private func prepare'), swift.indexOf('private func select'));
  assert.doesNotMatch(prepare, /\bqueue\(|scheduleBackgroundUpload|completeRequest/);
});

test('폴더 요청은 시간 제한과 오류 대체 동작이 있고 다른 계정 폴더는 쓰지 않는다', () => {
  const swift = readFileSync(join(__dirname, 'ShareViewController.swift'), 'utf8');
  assert.match(swift, /components\.path = "\/api\/folders"/);
  assert.match(swift, /URLSessionConfiguration\.ephemeral/);
  assert.match(swift, /timeoutIntervalForResource = 3\.0/);
  assert.match(swift, /willPerformHTTPRedirection[\s\S]*completionHandler\(nil\)/);
  assert.match(swift, /unique\.prefix\(3\)/);
  assert.match(swift, /is_owner \?\? \(\$0\.role == "owner"\)/);
  assert.match(swift, /폴더를 불러오지 못했어요\. 그냥 담기는 할 수 있어요/);
  assert.match(swift, /guard preparedOwner == owner else/);
  assert.match(swift, /if let folder, \(owner == nil \|\| !offeredFolders\.contains\(folder\)\)/);
});

test('선택 전 쓰기 금지, 계정 큐 기록 뒤에만 기존 백그라운드 전송을 맡긴다', () => {
  const swift = readFileSync(join(__dirname, 'ShareViewController.swift'), 'utf8');
  assert.match(swift, /view\.backgroundColor = \.clear/);
  assert.match(swift, /guard let prepared, !committing, !closing else/);
  assert.match(swift, /guard !closing else/);
  assert.ok(swift.includes('URLSessionConfiguration.background(withIdentifier: "\\(group).ios-share.upload")'));
  assert.match(swift, /config\.sharedContainerIdentifier = group/);
  assert.match(swift, /config\.sessionSendsLaunchEvents = true/);
  assert.match(swift, /ShareUploadSessionDelegate|uploadTask\(with: request, fromFile: file\)/);
  assert.match(swift, /task\.resume\(\)/);
  assert.ok(swift.includes('request.setValue("Bearer \\(token)", forHTTPHeaderField: "Authorization")'));
  const queueBody = swift.slice(swift.indexOf('private struct PendingItem'), swift.indexOf('// MARK: - 계정'));
  assert.doesNotMatch(queueBody, /token|credential|Authorization/i);
  assert.match(swift, /task\.taskDescription = Self\.taskMeta\(accountId: accountId, key: key\)/);
  assert.doesNotMatch(swift, /private func dequeue|suffix\(20\)/);
  assert.match(swift, /guard items\.count < maxPendingShares else \{ return nil \}/);
  assert.match(swift, /guard let saved = try\? Data\(contentsOf: file\)/);
  const action = swift.slice(swift.indexOf('private func select'), swift.indexOf('// MARK: - 백그라운드 전송'));
  const queued = action.indexOf('queue(payload, accountId: owner');
  const scheduled = action.indexOf('scheduleBackgroundUpload(payload: payload');
  const received = action.indexOf('finishReceipt("링크를 받았어요")');
  assert.ok(queued > 0 && scheduled > queued && received > scheduled);
  const failedGuard = action.slice(queued, scheduled);
  assert.ok(failedGuard.includes('showFeedback(') && !failedGuard.includes('close()'));
});

test('네이티브 공유 파일을 구성할 때 폴더 시트도 같은 Xcode 타깃의 한 파일에 넣는다', () => {
  const swift = readFileSync(join(__dirname, 'ShareViewController.swift'), 'utf8');
  const destination = readFileSync(join(__dirname, 'ShareDestinationView.swift'), 'utf8');
  const composed = require('./withIosShare.cjs')._test.composeShareSource(swift, destination,
    'group.test.fixture', 'https://api.example.org');
  assert.match(composed, /class ShareViewController:/);
  assert.match(composed, /class ShareDestinationView:/);
  assert.match(composed, /https:\/\/api\.example\.org\/api\/place-analysis-jobs\/ios-share/);
  assert.doesNotMatch(composed, /__APP_GROUP__|__API_BASE_URL__/);
});

test('본 앱은 공유 확장의 백그라운드 완료 이벤트를 받아 계정+receipt 가 맞는 접수만 지운다(2026-12-19)', () => {
  const subscriber = readFileSync(
    join(MOBILE, 'modules', 'ttangkong-widget', 'ios', 'ShareUploadBackgroundSubscriber.swift'), 'utf8'
  );
  const moduleConfig = JSON.parse(readFileSync(join(MOBILE, 'modules', 'ttangkong-widget', 'expo-module.config.json'), 'utf8'));
  assert.ok(moduleConfig.apple.appDelegateSubscribers.includes('ShareUploadBackgroundSubscriber'));
  // Expo AppDelegate 가 그대로 전달하는 시스템 완료 이벤트
  assert.match(subscriber, /handleEventsForBackgroundURLSession identifier: String/);
  assert.match(subscriber, /ensureSession\(\)/);
  assert.match(subscriber, /URLSessionConfiguration\.background\(withIdentifier: sessionIdentifier\)/);
  assert.match(subscriber, /config\.sharedContainerIdentifier = appGroup/);
  assert.match(subscriber, /urlSessionDidFinishEvents\(forBackgroundURLSession/);
  // 200/202 + job_id 가 확인된 때만 지운다.
  assert.match(subscriber, /\[200, 202\]\.contains\(status\)/);
  assert.match(subscriber, /Self\.jobId\(from: body\) != nil/);
  assert.match(subscriber, /item\["idempotency_key"\] as\? String\) == key/);
  assert.match(subscriber, /item\["account_id"\] as\? String\) \?\? ""\) == accountId/);
  // 확인 못 하면 failed 로 바꿔 앱 재전송이 이어 받게 한다.
  assert.match(subscriber, /item\["upload_state"\] = "failed"/);
  // 접수 배너는 확인 뒤에만, acceptedBanner 는 #186부터 기본 켜짐(값이 없으면 켜짐).
  assert.match(subscriber, /credential\.acceptedBanner \?\? true/);
  assert.doesNotMatch(subscriber, /credential\.acceptedBanner == true/);
  assert.match(subscriber, /땅콩에서 장소를 찾고 있어요/);
  assert.match(subscriber, /center\.add\(request\)/);
});

test('접수 배너(acceptedBanner)는 #186부터 기본 켜짐이고 설정에서 끄는 옵션을 유지한다', () => {
  const shareDefaults = readFileSync(join(MOBILE, 'src', 'services', 'shareDefaults.ts'), 'utf8');
  const authStorage = readFileSync(join(MOBILE, 'src', 'services', 'authStorage.ts'), 'utf8');
  const receiver = readFileSync(join(MOBILE, 'src', 'hooks', 'useShareReceiver.ts'), 'utf8');
  const account = readFileSync(join(MOBILE, 'src', 'screens', 'AccountScreen.tsx'), 'utf8');
  const app = readFileSync(join(MOBILE, 'App.tsx'), 'utf8');
  const subscriber = readFileSync(
    join(MOBILE, 'modules', 'ttangkong-widget', 'ios', 'ShareUploadBackgroundSubscriber.swift'), 'utf8'
  );
  // 저장값이 '0'일 때만 꺼짐 — 값이 없으면 켜짐, 읽기 실패도 기본 켜짐.
  assert.match(shareDefaults, /await storage\.getItem\(acceptedBannerKey\(ownerKey\)\)\) !== '0'/);
  assert.match(shareDefaults, /return true;\n  \}\n\}\n\nexport async function writeAcceptedBanner/);
  // 끄기 저장은 그대로 남는다('0').
  assert.match(shareDefaults, /enabled \? '1' : '0'/);
  // 키체인 기본값·훅·설정 화면·앱 상태의 기본은 켜짐.
  assert.match(authStorage, /acceptedBanner = true/);
  assert.match(receiver, /options\.acceptedBanner \?\? true/);
  assert.match(account, /acceptedBanner = true/);
  assert.match(account, /onValueChange=\{onToggleAcceptedBanner\}/);
  assert.match(app, /const \[acceptedBanner, setAcceptedBanner\] = useState\(true\)/);
  // 확장은 값을 읽지 않고 판정은 본 앱 완료 처리에서만 — 기본 꺼짐 비교를 쓰지 않는다.
  assert.match(subscriber, /credential\.acceptedBanner \?\? true/);
});

test('본 앱 위젯 모듈도 접수별 파일 큐에서 계정+receipt 가 맞는 항목만 지운다(2026-12-19)', () => {
  const module = readFileSync(
    join(MOBILE, 'modules', 'ttangkong-widget', 'ios', 'TtangkongWidgetModule.swift'), 'utf8'
  );
  // 한 UserDefaults 배열을 읽고-고쳐-쓰던 경합(널 검토 ③)을 없앤다.
  assert.doesNotMatch(module, /defaults\.set\(remaining, forKey: pendingSharesKey\)/);
  assert.match(module, /pendingDirectoryPath = "Library\/Application Support\/ios-share\/pending"/);
  assert.match(module, /private static func pendingMatches\(_ item: \[String: Any\], key: String, account: String\?\) -> Bool/);
  assert.match(module, /normalized == account/);
  assert.match(module, /try\? manager\.removeItem\(at: file\)/);
  // 예전 UserDefaults 큐(share.pending.v1)는 파일로 옮긴다.
  assert.match(module, /legacyPendingSharesKey = "share\.pending\.v1"/);
  assert.match(module, /migrateLegacyPendingShares/);
});

test('앱 JS 는 전송 중인 접수를 곧바로 재전송하지 않고, 접수(job id) 확인 뒤 계정+receipt 로 지운다(2026-12-19)', () => {
  const app = readFileSync(join(MOBILE, 'App.tsx'), 'utf8');
  const shareQueue = readFileSync(join(MOBILE, 'src', 'services', 'shareQueue.ts'), 'utf8');
  const pendingQueue = readFileSync(join(MOBILE, 'src', 'services', 'pendingShareQueue.ts'), 'utf8');
  assert.match(pendingQueue, /export function isShareUploadInFlight/);
  assert.match(pendingQueue, /export function partitionUploadingShares/);
  assert.match(app, /partitionUploadingShares\(mine\)/);
  assert.match(app, /if \(!response\?\.job\?\.id\) return false;/);
  assert.match(app, /removePendingShares\(\[\{ idempotency_key: item\.idempotency_key, account_id: item\.account_id \?\? null \}\]\)/);
  assert.match(shareQueue, /export interface PendingShareTarget/);
  assert.match(shareQueue, /idempotency_key: target\.idempotency_key/);
  assert.match(shareQueue, /account_id: target\.account_id \?\? null/);
});

test('공유 화면 자리표시자는 withIosShare 의 문자열 replace 가 전부 바꾸도록 각각 한 번만 쓴다', () => {
  const swift = readFileSync(join(__dirname, 'ShareViewController.swift'), 'utf8');
  // withIosShare.cjs 는 String.prototype.replace 로 첫 번째 자리표시자만 바꾼다.
  assert.equal(swift.split('__APP_GROUP__').length - 1, 1);
  assert.equal(swift.split('__API_BASE_URL__').length - 1, 1);
});

test('새 공유는 URL 대신 고유 접수번호로 보관하고 구버전 파일 이관은 충돌을 보존한다', () => {
  const swift = readFileSync(join(__dirname, 'ShareViewController.swift'), 'utf8');
  const queue = swift.slice(swift.indexOf('private func queue('), swift.indexOf('private func writeItem('));
  assert.doesNotMatch(queue, /items\.first|existing\.idempotency_key/);
  assert.match(queue, /idempotency_key: content\.idempotency_key/);
  assert.match(swift, /folder_id: folder/);
  const widget = readFileSync(join(MOBILE, 'modules', 'ttangkong-widget', 'ios', 'TtangkongWidgetModule.swift'), 'utf8');
  assert.doesNotMatch(widget, /existingURLs/);
  assert.match(widget, /guard !FileManager\.default\.fileExists/);
  assert.match(widget, /saved == data/);
  assert.match(widget, /saved\["account_id"\].*raw\["account_id"\]/);
  assert.doesNotMatch(widget, /removeLegacyPendingShares\(targets\)/);
});

test('늦은 완료는 원 계정의 접수 파일을 실제로 지운 한 번만 배너를 요청한다', () => {
  const src = readFileSync(join(MOBILE, 'modules', 'ttangkong-widget', 'ios', 'ShareUploadBackgroundSubscriber.swift'), 'utf8');
  const consume = src.slice(src.indexOf('private func removeAcceptedItem'), src.indexOf('private func markFailed'));
  assert.match(consume, /key: String\) -> Bool/);
  assert.match(consume, /item\["idempotency_key"\].*== key,[\s\S]*item\["account_id"\].*== accountId else \{ return false \}/);
  assert.match(consume, /try FileManager\.default\.removeItem\(at: file\)\s*\} catch \{\s*return false\s*\}[\s\S]*return true/);
  assert.match(src, /if accepted \{\s*guard removeAcceptedItem\(accountId: meta.accountId, key: meta.key\) else \{ return \}\s*notifyAcceptedIfEnabled\(accountId: meta.accountId, key: meta.key\)/);
  assert.match(src, /getNotificationSettings \{ settings in[\s\S]*self\.shareCredential\(\)[\s\S]*credential\.accountId == accountId else \{ return \}[\s\S]*center\.add/);
});
