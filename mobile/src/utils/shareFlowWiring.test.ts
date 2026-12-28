import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

// 구조 회귀 검사다. Android 런타임·실제 공유·권한 창 시험을 대신하지 않는다.
const source = (file: string) => readFile(resolve(process.cwd(), file), 'utf8');

test('폴더 공유는 확인 취소와 공유 종료 양쪽에서 재시도 잠금을 해제한다', async () => {
  const home = await source('src/screens/HomeScreen.tsx');
  const handler = home.slice(home.indexOf('const requestFolderShare ='), home.indexOf('useEffect(', home.indexOf('const requestFolderShare =')));
  assert.match(handler, /if \(sharingFolder\.current\) return;/);
  assert.match(handler, /const release = \(\) => \{ sharingFolder\.current = false; \}/);
  assert.match(handler, /onCancel: release,/);
  assert.match(handler, /onConfirm:[\s\S]*api\.shareFolder\(item\.id\)[\s\S]*\.finally\(release\)/);
});

test('공유 복구는 폴더별 응답과 전송을 기다린 뒤 같은 계정에서만 이전 공유를 묻는다', async () => {
  const root = await source('App.tsx');
  const prompts = await source('src/utils/confirmAction.ts');
  assert.match(root, /await askSendWithoutFolder\(item\)/);
  assert.match(root, /if \(accepted\) await sendPendingShare\(item, null\)/);
  assert.match(root, /await sendQueuedShares\(ready\);\s*if \(api.getAccessToken\(\) !== auth.session.access_token\) return 0;/);
  assert.match(root, /await askImportLegacyShares\(legacy\)/);
  assert.match(prompts, /onCancel: \(\) => resolve\(false\)/);
  assert.match(prompts, /onDismiss: onCancel/);
});

test('공유 작업은 로그인 사용자별 저장소로 분리하고 인증 복원 뒤에만 접수한다', async () => {
  const root = await source('App.tsx');
  const hook = await source('src/hooks/useShareReceiver.ts');
  assert.match(root, /enabled: auth\.status === 'signedIn'/);
  assert.match(root, /ownerKey: auth\.status === 'signedIn' \? auth\.session\.user\.id/);
  assert.match(hook, /authorizedRef\.current\.ownerKey === ownerKey/);
  assert.match(hook, /pinmap\.analysis\.reviews\.v1:.*ownerKey/);
});

test('네이티브 공유 내용은 저장소 기록이 성공한 뒤에만 수신 상태를 비운다', async () => {
  const hook = await source('src/hooks/useShareReceiver.ts');
  const receipt = hook.indexOf('void pending.put({ ...payload, quietly: true }).then');
  assert.ok(receipt > 0);
  const block = hook.slice(receipt, hook.indexOf('}).catch', receipt));
  assert.ok(block.indexOf('resetShareIntent()') > block.indexOf('pending.put({ ...payload, quietly: true })'));
  assert.match(block, /drainRef\.current\(\)/);
});

test('분석 화면 닫기는 작업 취소가 아니며 저장은 명시 버튼에서 작업 저장 API로 이어진다', async () => {
  const screen = await source('src/screens/ShareConfirmScreen.tsx');
  const root = await source('App.tsx');
  const close = screen.slice(screen.indexOf('const requestClose ='), screen.indexOf('useAndroidBack(requestClose)'));
  assert.doesNotMatch(close, /onCancelExtract\(\)/);
  assert.match(screen, /onSaveDraft \? await onSaveDraft\(built\.payload\)/);
  assert.match(root, /onSaveDraft=\{share\.saveDraft\}/);
  assert.match(screen, /onSavedCommitted\?\.\(place\)/);
});

test('담기에서 붙여넣기를 누르면 복사한 링크를 분석한다', async () => {
  const sheet = await source('src/components/PasteLinkSheet.tsx');
  assert.match(sheet, /onPress=\{hasInput \? submit : \(\) => void pasteAndDraft\(\)\}/);
  assert.match(sheet, /afterClose\(\(\) => onSubmit\(filled\)\)/);
});

test('후보 위치 조회의 오래된 응답을 버리고 여러 결과의 첫 위치를 임의 적용하지 않는다', async () => {
  const screen = await source('src/screens/ShareConfirmScreen.tsx');
  assert.match(screen, /singleLocatedCandidate\(data\.items\)/);
  assert.match(screen, /formValuesForCandidate\(prev, option\)/);
  assert.ok((screen.match(/generation !== searchGeneration\.current/g) ?? []).length >= 4);
  assert.doesNotMatch(screen, /latText: option\.lat !== null \? String\(option\.lat\) : prev\.latText/);
});

test('Android 결과 채널은 권한 요청보다 먼저 준비하고 알림은 정확한 서버 작업으로 연결한다', async () => {
  const native = await source('src/services/analysisNotificationsNative.ts');
  const request = native.slice(native.indexOf('export async function requestAnalysisAlertPermission'), native.indexOf('export async function notifyAnalysisResult'));
  assert.ok(request.indexOf('await ensureAnalysisChannel()') >= 0);
  assert.ok(request.indexOf('await ensureAnalysisChannel()') < request.indexOf('await Notifications.requestPermissionsAsync()'));
  assert.match(native, /buildAnalysisReviewLink\(job\.remoteId \?\? job\.id\)/);
  const receiver = await source('src/hooks/useShareReceiver.ts');
  assert.match(receiver, /parseAnalysisReviewLink\(url\)/);
  assert.match(receiver, /watchNativeAnalysisReview\(setPendingTarget\)/);
});

test('결과는 작업 중인 화면 위에 열고 이미 보고 있는 결과의 알림은 생략한다', async () => {
  const root = await source('App.tsx');
  const receiver = await source('src/hooks/useShareReceiver.ts');
  assert.match(root, /importantForAccessibility=\{share\.isActive \? 'no-hide-descendants'/);
  assert.match(root, /share\.isActive \? \(\s*<View style=\{styles\.analysisOverlay\}/);
  assert.match(receiver, /appStateRef\.current === 'active' && visibleRef\.current && selectedRef\.current === job\.id\) return/);
});

test('저장 성공 알림은 해당 핀을 지도에서 열고 좌표 없는 저장본은 상세로 연다', async () => {
  const root = await source('App.tsx');
  const receiver = await source('src/hooks/useShareReceiver.ts');
  assert.match(receiver, /job\.status === 'saved' && job\.savedPlace && onOpenSavedRef\.current/);
  assert.match(receiver, /onOpenSavedRef\.current\(job\.savedPlace\)/);
  assert.match(root, /onOpenSaved: openSharedResultOnMap/);
  assert.match(root, /setMapFocusPlace\(place\);\s*setMapFocusId\(place\.id\);\s*setTab\('home'\)/);
  assert.match(root, /if \(!place\.has_coords \|\| place\.lat == null \|\| place\.lng == null\) \{\s*setSelected\(place\)/);
  assert.match(root, /\{placeDetail \? \(\s*<View style=\{styles\.analysisOverlay\}/);
  assert.doesNotMatch(root, /\) : selected \? \(\s*placeDetail/);
});

test('이미 담은 장소·이미 담은 링크 공유는 지도 이동이 아니라 확인 화면으로 연다', async () => {
  const receiver = await source('src/hooks/useShareReceiver.ts');
  // 서버가 붙인 ?check=1 딥링크와 auto_save=existing(중복)은 저장 완료 이동에서 제외한다.
  assert.match(receiver, /job\.result\?\.auto_save !== 'existing'/);
  assert.match(receiver, /setPendingTarget\(reviewId, parseAnalysisReviewCheck\(url\)\)/);
  assert.match(receiver, /setPendingTarget\(id, parseAnalysisReviewCheck\(typeof url === 'string' \? url : null\)\)/);
  assert.match(receiver, /openReview\(pendingTarget\.id, \{ check: pendingTarget\.check \}\)/);
  assert.match(receiver, /show\(job\.id, Boolean\(options\?\.check \|\| job\.result\?\.auto_save === 'existing'\)\)/);
  // 확인 화면의 저장 완료 카드가 '이미 담은 장소예요'를 보여 주게 한다.
  assert.match(receiver, /auto_save: 'existing' as const/);
});

test('iOS 공유 대기 큐 재전송은 수동 저장 대신 ios_share로 자동 저장 규칙을 탄다', async () => {
  const root = await source('App.tsx');
  const resend = root.slice(root.indexOf('const sendPendingShare ='), root.indexOf('const askSendWithoutFolder ='));
  assert.match(resend, /source: 'ios_share'/);
  assert.doesNotMatch(resend, /manual_save: true/);
});

test('재시도에 입력한 최신 캡션과 저장 완료 복원값을 확인 화면에 유지한다', async () => {
  const screen = await source('src/screens/ShareConfirmScreen.tsx');
  assert.match(screen, /sourceText: state\.extract\?\.draft\.source_text \|\| state\.payload\?\.caption \|\| state\.payload\?\.sharedText/);
  assert.match(screen, /sourceText: state\.payload\?\.caption \|\| state\.payload\?\.sharedText/);
  assert.match(screen, /useState<Place \| null>\(\(\) => state\.savedPlace \?\? null\)/);
});

test('도식 지도는 단일 핀과 선택 핀을 최소 범위의 중앙으로 배치한다', async () => {
  const schematic = await source('src/components/SchematicMap.tsx');
  assert.match(schematic, /fitRegionToPoints/);
  assert.match(schematic, /focused \? \[focused\] : pinned/);
  assert.doesNotMatch(schematic, /const top = 1 - \(\(place\.lat/);
  assert.match(schematic, /0\.5 - \(\(place\.lat as number\) - region\.latitude\) \/ region\.latitudeDelta/);
});

test('Android 처리는 인증된 접수 직후 연결하고 앱 종료와 명시 취소를 구분한다', async () => {
  const hook=await source('src/hooks/useShareReceiver.ts');
  assert.match(hook,/createAnalysisBackground/);
  assert.match(hook,/background\.track\(receipt\)/);
  assert.match(hook,/background\.syncJobs\(snapshot\)/);
  const cancel=hook.slice(hook.indexOf('const cancelExtract ='),hook.indexOf('const dismiss ='));
  assert.match(cancel,/background\.cancelJob\(selectedId\)/);
  const dismiss=hook.slice(hook.indexOf('const dismiss ='),hook.indexOf('const saveDraft ='));
  assert.doesNotMatch(dismiss,/cancelJob|queue\.cancel/);
});
test('네이티브 알림 경로가 있으면 중복·실패를 별도 JS 발신으로 우회하지 않는다', async () => {
  const native=await source('src/services/analysisNotificationsNative.ts');
  assert.match(native,/nativeDelivery/);
  assert.match(native,/nativeHandled !== null/);
  const config=await source('app.config.ts');
  assert.match(config,/plugins\/analysis-background\/withAnalysisBackground\.cjs/);
  assert.match(config,/launchMode: 'most-recent'/);
});

import { test as milestoneUiTest } from 'node:test';
import { readFileSync as readMilestoneUi } from 'node:fs';
import * as milestoneUiAssert from 'node:assert/strict';
milestoneUiTest('저장 완료 배지는 첫 땅콩·5곳 뒤에 잘못된 숫자 접미사를 붙이지 않는다', () => {
  const source = readMilestoneUi(new URL('../screens/ShareConfirmScreen.tsx', import.meta.url), 'utf8');
  milestoneUiAssert.match(source, /<Text style=\{styles\.milestoneBadge\}>\{milestone\.badge\}<\/Text>/);
});
