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

test('공유 확장은 전체 화면 완료 창 없이 접수 뒤 바로 닫고 상단 알림만 띄운다(2026-12-07)', () => {
  const swift = readFileSync(join(__dirname, 'ShareViewController.swift'), 'utf8');
  // 예전의 전체 화면 완료 창은 사라졌다(2026-12-21부터는 시트 안에서 폴더를 고른다).
  assert.doesNotMatch(swift, /땅콩에 링크를 보냈어요/);
  assert.doesNotMatch(swift, /어느 폴더에 담을까요/);
  // 접수/보관 안내는 iOS 상단 배너(UNUserNotificationCenter)로만 한다.
  assert.match(swift, /import UserNotifications/);
  assert.match(swift, /UNUserNotificationCenter\.current\(\)/);
  assert.match(swift, /땅콩을 열면 이어서 담아요/);
  // 권한이 없으면 배너를 건너뛰고, 있으면 바로 띄운다(확장에서 권한 창을 띄우지 않는다).
  assert.match(swift, /notificationSettings\(\)/);
  assert.match(swift, /\.authorized, \.provisional, \.ephemeral/);
  assert.doesNotMatch(swift, /requestAuthorization/);
  // 서버 접수 전에 기기 큐에 계정·receipt 와 함께 먼저 보관한다.
  assert.match(swift, /queue\(payload, accountId: owner/);
  // 창은 접수 직후 스스로 닫는다(별도의 결과 화면을 기다리지 않는다).
  const close = swift.slice(swift.indexOf('private func close()'), swift.indexOf('// MARK: - 준비'));
  assert.ok(close.includes('extensionContext?.completeRequest'), 'close()가 completeRequest로 창을 닫아야 한다');
  // 2026-12-25 서우 님: 공유를 접수한 직후 확장이 "현재 장소를 분석하는 중입니다" 배너를 한 번만 띄운다.
  assert.doesNotMatch(swift, /땅콩에서 장소를 찾고 있어요/);
  assert.match(swift, /"현재 장소를 분석하는 중입니다"/);
  assert.match(swift, /private func notifyAnalyzing\(\) async/);
  assert.match(swift, /notify\(title: "현재 장소를 분석하는 중입니다", body: "장소를 확인하면 알려드릴게요\.", kind: "analyzing"\)/);
  const accept = swift.slice(swift.indexOf('private func accept('), swift.indexOf('/// `앱에서 열기`'));
  assert.ok(accept.indexOf('await self.notifyAnalyzing()') > accept.indexOf('scheduleBackgroundUpload(payload: upload'));
  assert.ok(accept.indexOf('self.close()') > accept.indexOf('await self.notifyAnalyzing()'), '알림을 예약한 뒤에 창을 닫는다');
  // 설정의 '공유 중 안내 표시'를 따르고, 값이 없으면 켜짐.
  assert.match(swift, /private var analyzingBannerEnabled: Bool \{ access\?\.acceptedBanner \?\? true \}/);
});

test('공유 시트는 서버 응답을 기다리지 않고 즉시 닫는다(2026-12-19 검은 반화면 제거)', () => {
  const swift = readFileSync(join(__dirname, 'ShareViewController.swift'), 'utf8');
  // 업로드는 응답을 기다리지 않는다(URLSession.shared.data(for:) 없음). 폴더 목록 조회만 짧게 기다린다.
  assert.doesNotMatch(swift, /URLSession\.shared/);
  const accept = swift.slice(swift.indexOf('private func accept('), swift.indexOf('/// `앱에서 열기`'));
  assert.ok(accept.length > 0, 'accept 구현을 찾지 못했다');
  assert.doesNotMatch(accept, /\.data\(for:/);
  // 검은 반화면·빈 흰 화면은 전체 화면 위에 어두운 배경과 흰 카드를 직접 그려 없앤다(2026-12-25).
  assert.match(swift, /overrideUserInterfaceStyle = \.light/);
  assert.match(swift, /view\.backgroundColor = \.clear/);
  assert.match(swift, /card\.backgroundColor = \.white/);
  assert.match(swift, /backgroundColor = \.white/);
  // 일반 URLSession.shared 가 아니라 확장 전용 식별자의 백그라운드 세션에 맡긴다.
  assert.ok(swift.includes('URLSessionConfiguration.background(withIdentifier: "\\(group).ios-share.upload")'));
  assert.match(swift, /config\.sharedContainerIdentifier = group/);
  assert.match(swift, /config\.sessionSendsLaunchEvents = true/);
  assert.match(swift, /ShareUploadSessionDelegate/);
  assert.match(swift, /uploadTask\(with: request, fromFile: file\)/);
  assert.match(swift, /task\.resume\(\)/);
  // 인증 토큰은 헤더에만 — 본문 파일·큐·작업 설명에 넣지 않는다.
  assert.ok(swift.includes('request.setValue("Bearer \\(token)", forHTTPHeaderField: "Authorization")'));
  const queueBody = swift.slice(swift.indexOf('private struct PendingItem'), swift.indexOf('// MARK: - 로컬 알림'));
  assert.doesNotMatch(queueBody, /token|credential|Authorization/i);
  assert.match(swift, /task\.taskDescription = Self\.taskMeta\(accountId: accountId, key: key\)/);
  // 확장은 응답을 볼 수 없으므로 큐를 지우지 않는다 — 본 앱이 접수 확인 뒤 계정+receipt 로 지운다.
  assert.doesNotMatch(swift, /dequeue\(payload\.url\)/);
  assert.doesNotMatch(swift, /private func dequeue/);
  // 키체인은 한 번만 읽는다.
  assert.equal((swift.match(/credential\(\)/g) || []).length, 2, '선언 1 + 호출 1(한 번만 읽기)');
  // 접수별 독립 파일 큐 + 다시 읽어 저장 성공 확인. 오래된 항목을 버리는 suffix(20) 는 없다.
  assert.doesNotMatch(swift, /suffix\(20\)/);
  assert.match(swift, /pendingDirectoryPath = "Library\/Application Support\/ios-share\/pending"/);
  assert.match(swift, /guard items\.count < maxPendingShares else \{ return nil \}/);
  assert.match(swift, /guard let saved = try\? Data\(contentsOf: file\)/);
  // 저장 실패·용량 초과는 조용히 닫지 않고 시트에 짧은 실패 안내를 띄우며 시트를 유지한다.
  assert.match(swift, /sheet\.showError\("지금은 공유를 저장하지 못했어요\. 잠시 후 다시 공유해 주세요\."\)/);
  const failedGuard = swift.slice(swift.indexOf('guard let key = queue(payload'), swift.indexOf('let upload = SharedContent('));
  assert.ok(failedGuard.includes('showError(') && !failedGuard.includes('close()'), '저장 실패 뒤에는 바로 닫지 않는다');
  // 큐에 먼저 기록한 뒤(누락 방지) 업로드를 맡기고 닫는다.
  const queued = accept.indexOf('queue(payload, accountId: owner');
  const scheduled = accept.indexOf('scheduleBackgroundUpload(payload: upload');
  const closed = accept.indexOf('close()', scheduled);
  assert.ok(queued > 0 && scheduled > queued, '큐 기록이 백그라운드 업로드보다 먼저여야 한다');
  assert.ok(closed > scheduled, '백그라운드 업로드 등록 뒤에 창을 닫는다');
});

test('공유 시트는 쏙핀 스타일 폴더 선택 화면을 그린다(2026-12-21 서우 님 사진)', () => {
  const swift = readFileSync(join(__dirname, 'ShareViewController.swift'), 'utf8');
  // 흰색 하프 시트·그랩바·상단 헤더(닫기 · 제목 · 앱에서 열기 · 부제)
  assert.match(swift, /final class ShareSheetView: UIView/);
  assert.match(swift, /grabber\.layer\.cornerRadius = 2\.5/);
  assert.match(swift, /string: "닫기"/);
  assert.match(swift, /"어떤 폴더에 저장할까요\?"/);
  assert.match(swift, /"분석은 뒤에서 하고, 끝나면 알려 드릴게요\."/);
  assert.match(swift, /string: "앱에서 열기"/);
  // 2026-12-25: iOS 26 에서 밑줄·파란 링크 모양이 생기지 않게 커스텀 버튼 + 밑줄 없는 글자 속성.
  assert.doesNotMatch(swift, /NSUnderlineStyle\.single\.rawValue/);
  assert.doesNotMatch(swift, /\.underlineStyle/);
  assert.match(swift, /closeButton = UIButton\(type: \.custom\)/);
  assert.match(swift, /openAppButton = UIButton\(type: \.custom\)/);
  // + 새 폴더 만들기 · 폴더 줄(색 아이콘·N개 장소·최근 배지) · 기본 저장(내 장소)
  assert.match(swift, /title: "새 폴더 만들기"/);
  assert.match(swift, /"최근"/);
  assert.match(swift, /개 장소/);
  assert.match(swift, /title: "내 장소에 저장", subtitle: "폴더 지정 없이 바로 담아요"/);
  assert.match(swift, /symbol: "folder\.fill"/);
  for (const color of ['peanut', 'peach', 'rose', 'lavender', 'mint', 'olive', 'slate']) {
    assert.ok(swift.includes(`case "${color}":`), `폴더 색 ${color} 매핑이 없다`);
  }
  // 콜백 연결: 닫기 · 앱에서 열기 · 새 폴더 · 폴더 선택(nil = 폴더 없이 기본 저장)
  assert.match(swift, /sheet\.onClose = \{/);
  assert.match(swift, /sheet\.onOpenApp = \{/);
  assert.match(swift, /sheet\.onNewFolder = \{/);
  assert.match(swift, /sheet\.onSelect = \{ \[weak self\] folderId in/);
  assert.match(swift, /row\.onTap = \{ \[weak self\] in self\?\.onSelect\?\(folder\.id\) \}/);
  assert.match(swift, /defaultButton\.onTap = \{ \[weak self\] in self\?\.onSelect\?\(nil\) \}/);
  // 새 폴더 이름은 alert 로 받아 그대로 접수한다(빈 이름은 접수하지 않는다).
  assert.match(swift, /private func promptNewFolder\(\)/);
  assert.match(swift, /UIAlertController\(title: "새 폴더 만들기"/);
  assert.match(swift, /guard !name\.isEmpty, name\.count <= 30, name\.unicodeScalars\.count <= 40 else/);
  assert.match(swift, /newFolderName: name, openApp: false/);
  assert.doesNotMatch(swift, /name\.prefix\(/);
  assert.equal(swift.match(/if openApp \{ self\.openApp\(\) \}/g)?.length, 2);
  assert.match(swift, /openAppButton\.isEnabled = enabled/);
  const tap = swift.slice(swift.indexOf('private func openAppTapped()'), swift.indexOf('private func openApp()'));
  assert.match(tap, /guard prepared != nil else \{ return \}/);
  assert.doesNotMatch(tap, /close\(\)/);
  // '앱에서 열기' 는 접수 후 땅콩 앱 받은 링크 화면(pinmap://share)을 연다.
  assert.match(swift, /URL\(string: "pinmap:\/\/share"\)/);
  const app = readFileSync(join(MOBILE, 'App.tsx'), 'utf8');
  assert.match(app, /pinmap:.*\{0,3\}share/);
  assert.match(app, /setAnalysisInboxOpen\(true\)/);
});

test('공유 시트는 폴더 목록을 App Group 캐시에서 먼저 그리고 공유 전용 토큰으로 확인한다(2026-12-21)', () => {
  const swift = readFileSync(join(__dirname, 'ShareViewController.swift'), 'utf8');
  // 캐시 경로는 본 앱 TtangkongWidgetModule 과 같다.
  assert.match(swift, /foldersCachePath = "Library\/Application Support\/ios-share\/folders\.json"/);
  const widget = readFileSync(join(MOBILE, 'modules', 'ttangkong-widget', 'ios', 'TtangkongWidgetModule.swift'), 'utf8');
  assert.match(widget, /shareFoldersPath = "Library\/Application Support\/ios-share\/folders\.json"/);
  assert.match(widget, /func setShareFolders\(json: String\) -> Bool/);
  assert.match(widget, /try data\.write\(to: file, options: \.atomic\)/);
  assert.match(widget, /func clearShareFolders\(\)/);
  // 확장은 지금 계정의 캐시만 그린다.
  assert.match(swift, /\(cache\.account_id \?\? ""\) == account/);
  // 서버 목록은 공유 전용 토큰·같은 호스트의 /folders 만, 2초 안에 확인한다.
  assert.match(swift, /URL\(string: api \+ "\/folders"\)/);
  assert.match(swift, /configuration\.timeoutIntervalForRequest = 2\.0/);
  assert.match(swift, /request\.setValue\("Bearer \\\(token\)", forHTTPHeaderField: "Authorization"\)/);
  assert.match(swift, /RedirectBlocker/);
  assert.match(swift, /completionHandler\(nil\)/);
  // 본 앱은 폴더 목록을 읽을 때마다 App Group 캐시로 동기화하고, 로그아웃하면 지운다.
  const app = readFileSync(join(MOBILE, 'App.tsx'), 'utf8');
  assert.match(app, /import \{ clearShareFoldersCache, syncShareFoldersCache \} from '\.\/src\/services\/shareFoldersCache'/);
  assert.match(app, /syncShareFoldersCache\(ownerId, items\)/);
  assert.match(app, /void clearShareFoldersCache\(\)/);
  const cache = readFileSync(join(MOBILE, 'src', 'services', 'shareFoldersCache.ts'), 'utf8');
  assert.match(cache, /requireOptionalNativeModule<ShareFoldersModule>\('TtangkongWidget'\)/);
  assert.match(cache, /module\.setShareFolders\(buildShareFoldersCacheJson\(accountId, folders\)\)/);
});

test('고른 폴더·새 폴더 이름은 큐와 백그라운드 업로드 본문에 함께 담긴다(2026-12-21)', () => {
  const swift = readFileSync(join(__dirname, 'ShareViewController.swift'), 'utf8');
  // 큐 파일(재시작·재전송용)에 새 폴더 이름이 남고, 다시 읽어 일치를 확인한다.
  assert.match(swift, /var new_folder_name: String\?/);
  assert.match(swift, /collection_id: content\.folder_id, new_folder_name: content\.new_folder_name/);
  assert.match(swift, /\(decoded\.new_folder_name \?\? ""\) == \(item\.new_folder_name \?\? ""\)/);
  assert.match(swift, /\(decoded\.collection_id \?\? ""\) == \(item\.collection_id \?\? ""\)/);
  // 업로드 본문에도 folder_id·new_folder_name 을 그대로 보낸다(서버가 새 폴더를 만든다).
  assert.match(swift, /let folder_id: String\?/);
  assert.match(swift, /let new_folder_name: String\?/);
  // 앱의 큐 재전송도 새 폴더 이름을 함께 보낸다.
  const app = readFileSync(join(MOBILE, 'App.tsx'), 'utf8');
  assert.match(app, /new_folder_name: folderId \? null : \(item\.new_folder_name \?\? null\)/);
  const queue = readFileSync(join(MOBILE, 'src', 'services', 'shareQueue.ts'), 'utf8');
  assert.match(queue, /new_folder_name: typeof row\.new_folder_name === 'string'/);
  const types = readFileSync(join(MOBILE, 'src', 'api', 'types.ts'), 'utf8');
  assert.match(types, /new_folder_name\?: string \| null/);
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
  // 2026-12-25: 접수 배너는 공유 확장이 한 번만 띄운다 — 본 앱 완료 처리에서는 알림을 만들지 않는다(중복 방지).
  assert.doesNotMatch(subscriber, /notifyAcceptedIfEnabled/);
  assert.doesNotMatch(subscriber, /UNUserNotificationCenter/);
  assert.doesNotMatch(subscriber, /땅콩에서 장소를 찾고 있어요/);
  assert.match(subscriber, /if accepted \{\s*guard removeAcceptedItem\(accountId: meta\.accountId, key: meta\.key\) else \{ return \}/);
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
  // 2026-12-25: 판정은 접수 직후 배너를 띄우는 공유 확장에서 한다(기본 켜짐, false 일 때만 끈다).
  assert.match(receiver, /storeIosShareCredential/);
  assert.match(authStorage, /JSON\.stringify\(\{ credential, alerts, accountId, acceptedBanner \}\)/);
  const swift = readFileSync(join(__dirname, 'ShareViewController.swift'), 'utf8');
  assert.match(swift, /access\?\.acceptedBanner \?\? true/);
  assert.doesNotMatch(subscriber, /credential\.acceptedBanner/);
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

test('공유 확장은 전체 화면 키로 키보드 높이의 하단 카드를 직접 그리고 스크롤 높이를 내용에 묶는다(2026-12-25)', () => {
  // ① 전체 화면 표시 키는 Share 확장 전용 이름이고 NSExtensionAttributes 아래에 있어야 한다.
  const cjs = readFileSync(join(__dirname, 'withIosShare.cjs'), 'utf8');
  assert.match(cjs, /NSExtensionShareWantsFullScreenPresentation/);
  const { withFullScreenSharePresentation } = require('./withIosShare.cjs')._test;
  const plist = {
    CFBundleDisplayName: '땅콩',
    NSExtension: {
      NSExtensionAttributes: {
        NSExtensionActivationRule: { NSExtensionActivationSupportsWebURLWithMaxCount: 1 },
        NSExtensionJavaScriptPreprocessingFile: 'ShareExtensionPreprocessor',
      },
      NSExtensionMainStoryboard: 'MainInterface',
      NSExtensionPointIdentifier: 'com.apple.share-services',
    },
  };
  const out = withFullScreenSharePresentation(plist);
  assert.equal(out.NSExtension.NSExtensionAttributes.NSExtensionShareWantsFullScreenPresentation, true);
  // 기존 활성화 규칙·전처리·스토리보드·식별자는 그대로 둔다.
  assert.equal(out.NSExtension.NSExtensionAttributes.NSExtensionJavaScriptPreprocessingFile, 'ShareExtensionPreprocessor');
  assert.deepEqual(out.NSExtension.NSExtensionAttributes.NSExtensionActivationRule, {
    NSExtensionActivationSupportsWebURLWithMaxCount: 1,
  });
  assert.equal(out.NSExtension.NSExtensionMainStoryboard, 'MainInterface');
  assert.equal(out.NSExtension.NSExtensionPointIdentifier, 'com.apple.share-services');
  // NSExtensionAttributes 가 없어도 만든다.
  const fresh = withFullScreenSharePresentation({ NSExtension: {} });
  assert.equal(fresh.NSExtension.NSExtensionAttributes.NSExtensionShareWantsFullScreenPresentation, true);
  // 확장 빌드 단계는 키가 빠지면 빌드를 세운다.
  assert.match(cjs, /공유 확장이 전체 화면 표시\(NSExtensionShareWantsFullScreenPresentation\)를 잃었어요/);

  // ② 어두운 배경 + 아래에 붙은 둥근 흰 카드(상단 모서리만 둥글게)
  const swift = readFileSync(join(__dirname, 'ShareViewController.swift'), 'utf8');
  assert.match(swift, /private let backdrop = UIControl\(\)/);
  assert.match(swift, /backdrop\.backgroundColor = UIColor\(white: 0, alpha: 0\.38\)/);
  assert.match(swift, /backdrop\.addTarget\(self, action: #selector\(closeTapped\), for: \.touchUpInside\)/);
  assert.match(swift, /card\.layer\.maskedCorners = \[\.layerMinXMinYCorner, \.layerMaxXMinYCorner\]/);
  assert.match(swift, /card\.bottomAnchor\.constraint\(equalTo: bottomAnchor\)/);
  assert.match(swift, /card\.clipsToBounds = true/);

  // ③ 본문 잘림의 근본 원인: 스크롤뷰 높이가 어디에도 묶이지 않아 iOS 26 이 높이 0으로 잡던 것.
  //    이제 내용 높이를 따라가되(750) 카드 최대 높이(required)에서 멈춰 그 자리에서 스크롤된다.
  assert.match(swift, /let scrollFitsContent = scrollView\.heightAnchor\.constraint\(equalTo: stack\.heightAnchor\)/);
  assert.match(swift, /scrollFitsContent\.priority = UILayoutPriority\(750\)/);
  assert.match(swift, /let cardMaxHeight = card\.heightAnchor\.constraint\(lessThanOrEqualToConstant: Self\.cardHeightCap\)/);
  assert.match(swift, /cardMaxHeightConstraint = cardMaxHeight/);
  // 2026-12-25 제보 2(글씨 위치 어그러짐): 최소 높이 300pt 강제를 없애 내용 높이에 맞춰 촘촘하게 올린다.
  assert.doesNotMatch(swift, /cardMinHeight/);

  // ④ 키보드 높이: 화면의 약 41%(최대 360pt), 가로 화면은 82%.
  assert.match(swift, /cardHeightRatio: CGFloat = 0\.41/);
  assert.match(swift, /cardHeightCap: CGFloat = 360/);
  assert.match(swift, /if containerHeight < 500 \{ return min\(containerHeight \* 0\.82, cardHeightCap\) \}/);
  assert.match(swift, /return min\(containerHeight \* cardHeightRatio, cardHeightCap\)/);
  const layout = swift.slice(swift.indexOf('override func layoutSubviews()'), swift.indexOf('private func build()'));
  assert.match(layout, /let cap = Self\.maxCardHeight\(for: bounds\.height\)/);
  assert.match(layout, /constraint\.constant = cap/);

  // ⑤ `내 장소에 저장` 은 스크롤 밖 카드 하단 고정 — 폴더가 많아도 항상 보인다.
  assert.match(swift, /bottomDivider\.bottomAnchor\.constraint\(equalTo: defaultButton\.topAnchor\)/);
  assert.match(swift, /scrollView\.bottomAnchor\.constraint\(equalTo: bottomDivider\.topAnchor\)/);
  assert.match(swift, /defaultButton\.bottomAnchor\.constraint\(equalTo: card\.safeAreaLayoutGuide\.bottomAnchor\)/);
  const stackAdds = swift.slice(swift.indexOf('for arranged in [topSpace'), swift.indexOf('scrollView.addSubview(stack)'));
  assert.ok(!stackAdds.includes('defaultButton'), '기본 저장 버튼은 스크롤 목록이 아니라 카드 하단에 고정한다');
  // 폴더 줄 높이는 컴팩트 카드에 맞춰 58pt 로 줄였다.
  assert.match(swift, /heightAnchor\.constraint\(equalToConstant: 58\)/);
});

test('공유 시트 본문 stack 은 Auto Layout 으로 묶고 헤더를 그랩바 바로 아래에 붙인다(2026-12-25 제보 2)', () => {
  const swift = readFileSync(join(__dirname, 'ShareViewController.swift'), 'utf8');
  // 글자 위치 어그러짐의 원인: stack 에 translatesAutoresizingMaskIntoConstraints = false 가 빠져
  // 자동 크기 조절 제약(frame 0×0)이 stack 높이를 0으로 잡았다.
  assert.match(swift, /stack\.translatesAutoresizingMaskIntoConstraints = false/);
  const addStack = swift.indexOf('scrollView.addSubview(stack)');
  const stackFlag = swift.indexOf('stack.translatesAutoresizingMaskIntoConstraints = false');
  assert.ok(stackFlag > 0 && stackFlag < addStack, 'stack 은 scrollView 에 넣기 전에 Auto Layout 으로 표시한다');
  // 그랩바 바로 아래(14pt)에 헤더, 헤더 바로 아래(4pt)에 부제.
  assert.match(swift, /titleLabel\.topAnchor\.constraint\(equalTo: grabber\.bottomAnchor, constant: 14\)/);
  assert.match(swift, /subtitleLabel\.topAnchor\.constraint\(equalTo: titleLabel\.bottomAnchor, constant: 4\)/);
  assert.doesNotMatch(swift, /titleLabel\.topAnchor\.constraint\(equalTo: card\.topAnchor/);
});

test('새 공유는 URL 대신 고유 접수번호로 보관하고 구버전 파일 이관은 충돌을 보존한다', () => {
  const swift = readFileSync(join(__dirname, 'ShareViewController.swift'), 'utf8');
  const queue = swift.slice(swift.indexOf('private func queue('), swift.indexOf('private func writeItem('));
  assert.doesNotMatch(queue, /items\.first|existing\.idempotency_key/);
  assert.match(queue, /idempotency_key: content\.idempotency_key/);
  assert.match(swift, /folder_id: payload\.folder_id/);
  const widget = readFileSync(join(MOBILE, 'modules', 'ttangkong-widget', 'ios', 'TtangkongWidgetModule.swift'), 'utf8');
  assert.doesNotMatch(widget, /existingURLs/);
  assert.match(widget, /guard !FileManager\.default\.fileExists/);
  assert.match(widget, /saved == data/);
  assert.match(widget, /saved\["account_id"\].*raw\["account_id"\]/);
  assert.doesNotMatch(widget, /removeLegacyPendingShares\(targets\)/);
});

test('늦은 완료는 원 계정의 접수 파일만 실제로 지우고 배너는 중복으로 요청하지 않는다(2026-12-25)', () => {
  const src = readFileSync(join(MOBILE, 'modules', 'ttangkong-widget', 'ios', 'ShareUploadBackgroundSubscriber.swift'), 'utf8');
  const consume = src.slice(src.indexOf('private func removeAcceptedItem'), src.indexOf('private func markFailed'));
  assert.match(consume, /key: String\) -> Bool/);
  assert.match(consume, /item\["idempotency_key"\].*== key,[\s\S]*item\["account_id"\].*== accountId else \{ return false \}/);
  assert.match(consume, /try FileManager\.default\.removeItem\(at: file\)\s*\} catch \{\s*return false\s*\}[\s\S]*return true/);
  assert.match(src, /if accepted \{\s*guard removeAcceptedItem\(accountId: meta\.accountId, key: meta\.key\) else \{ return \}/);
  // 접수 배너("현재 장소를 분석하는 중입니다")는 확장이 접수 직후 한 번만 띄운다 — 본 앱 완료 처리에는 알림 코드가 없다.
  assert.doesNotMatch(src, /notifyAcceptedIfEnabled|shareCredential\(/);
  assert.doesNotMatch(src, /getNotificationSettings|UNUserNotificationCenter/);
});
