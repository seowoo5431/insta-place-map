import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

// 5차 점검(2026-12-06) 모바일 수정의 구조 회귀 검사. 실기기 동작을 대신하지 않는다.
const source = (file: string) => readFile(resolve(process.cwd(), file), 'utf8');

test('F4: 홈 위젯의 장소 딥링크(pinmap://p/pl_…)는 장소 상세로 이어진다', async () => {
  const root = await source('App.tsx');
  const start = root.indexOf('const open = (url: string | null) =>');
  const open = root.slice(start, root.indexOf('const restoreExisting = async', start));
  assert.match(open, /parseSharedPlaceDeepLink\(url\)/);
  assert.match(open, /parsePlaceDeepLink\(url\)/);
  assert.match(open, /setPendingNotificationUrl\(url\)/);
  // 슬러그로 해석되지 않는 pl_… id를 알림과 같은 경로로 연다.
  assert.ok(open.indexOf('parseSharedPlaceDeepLink(url)') < open.indexOf('parsePlaceDeepLink(url)'));
});

test('F10: 결제 시트 120초 뒤 도착한 결제도 받고 다음 확인에서 정리한다', async () => {
  const iap = await source('src/services/iap.ts');
  assert.match(iap, /export function setLateAdFreePurchaseHandler/);
  assert.match(iap, /export async function reconcilePendingAdFreePurchase/);
  assert.match(iap, /lateHandler\?\.\(receipt\)/);
  // 예전처럼 타임아웃에서 리스너를 지우지 않는다.
  const purchase = iap.slice(iap.indexOf('async function purchaseAdFree'), iap.indexOf('export async function reconcilePendingAdFreePurchase'));
  assert.doesNotMatch(purchase, /subscription\.remove\(\)/);
  assert.match(purchase, /setTimeout\(\(\) => settle\(null\), 120_000\)/);

  const root = await source('App.tsx');
  assert.match(root, /setLateAdFreePurchaseHandler\(\(receipt\) => \{/);
  assert.match(root, /reconcilePendingAdFreePurchase\(\)/);
  assert.match(root, /AppState\.addEventListener\('change', \(next\) => \{\s*if \(next === 'active'\) void reconcilePendingAdFreePurchase\(\);/);
});

test('UI: 중복 안내·빈 원형 버튼·헤더 여백·로딩 중 빈 문구를 고친다', async () => {
  const batch = await source('src/screens/CaptureBatchScreen.tsx');
  const footer = batch.slice(batch.indexOf("{step === 'review' ? (\n        <View style={[styles.footer"), batch.indexOf('</View>\n        ) : null}\n      </KeyboardAvoidingView>'));
  assert.ok(footer.length > 0);
  assert.doesNotMatch(footer, /\{message \?/); // 상태줄(OperationStatus)에만 한 번 보여 준다.

  const explore = await source('src/screens/ExploreScreen.tsx');
  assert.match(explore, /<View style=\{styles\.spacer\} \/>/);
  assert.match(explore, /spacer: \{ width: 44, height: 44 \}/);
  assert.match(explore, /loading && !feed \? undefined : '아직 순위가 쌓이는 중이에요\.'/);

  const detail = await source('src/screens/PlaceDetailScreen.tsx');
  assert.match(detail, /headerSide: \{ width: 78, height: 36/);
  assert.match(detail, /headerSpacer: \{ width: 36, height: 36 \}/);
  assert.doesNotMatch(detail, /readOnly \? <View style=\{styles\.back\} \/>/);

  const inbox = await source('src/screens/AnalysisInboxScreen.tsx');
  assert.match(inbox, /<View style=\{\[styles\.header, \{ paddingHorizontal: gutter \}\]\}>/);
  assert.doesNotMatch(inbox, /paddingHorizontal: spacing\.md, minHeight: 54/);
});

test('정리: 미사용 스타일을 지우고 사진 요청을 key에만 묶는다', async () => {
  const map = await source('src/components/PlaceMap.tsx');
  assert.doesNotMatch(map, /controlPick/);

  const photo = await source('src/components/VenuePhoto.tsx');
  assert.match(photo, /\}, \[api, key\]\);/);
  assert.match(photo, /const target = useRef/);
  assert.doesNotMatch(photo, /\}, \[api, key, place, placeId, symbol\]\);/);
});

test('카테고리: 홈 칩에 기타가 있고 분석 결과의 세부 업종이 저장까지 이어진다', async () => {
  const home = await source('src/screens/HomeScreen.tsx');
  assert.match(home, /\{ key: '기타', label: '기타' \}/);

  const batch = await source('src/utils/captureBatch.ts');
  assert.match(batch, /subCategory: \(item\.draft\.category_detail \?\? ''\)\.trim\(\)/);
  assert.match(batch, /sub_category: review\.subCategory\.trim\(\) \|\| null/);

  const share = await source('src/screens/ShareConfirmScreen.tsx');
  assert.match(share, /subCategory: item\.draft\.category_detail \?\? null/);
});
