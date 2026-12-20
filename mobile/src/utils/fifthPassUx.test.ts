import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

// 5차 점검(2026-12-06) 모바일 수정의 구조 회귀 검사. 실기기 동작을 대신하지 않는다.
const source = (file: string) => readFile(resolve(process.cwd(), file), 'utf8');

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

test('UI: 헤더 여백·빈 원형 버튼을 고친다', async () => {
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
  // 사진 요청은 장소가 바뀔 때만 다시 한다(2026-12-12: 갤러리 분기를 위해 gallery·placeId를 더했다.
  // 2026-12-20: 지도 이름표처럼 주소 목록을 직접 받은 갤러리(providedGallery)도 분기에 더했다).
  assert.match(photo, /\}, \[api, gallery, key, placeId, providedGallery\]\);/);
  assert.match(photo, /const target = useRef/);
  assert.doesNotMatch(photo, /\}, \[api, key, place, placeId, symbol\]\);/);
});

test('카테고리: 홈 칩에 기타가 있고 분석 결과의 세부 업종이 저장까지 이어진다', async () => {
  const home = await source('src/screens/HomeScreen.tsx');
  assert.match(home, /\{ key: '기타', label: '기타' \}/);

  const share = await source('src/screens/ShareConfirmScreen.tsx');
  assert.match(share, /subCategory: item\.draft\.category_detail \?\? null/);
});
