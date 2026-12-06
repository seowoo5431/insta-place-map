import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 1단계 UX·품질 개편 14항목이 실제 화면·흐름에 이어져 있는지 확인하는 구조 검사.
 *
 * #1 오프라인 캐시 · #2 지도 200곳 상한 · #3 검색 3곳 제한 · #4 키보드 · #10 삭제 되돌리기
 * #12 당겨서 새로고침 · #14 파티 입구 · #15 주변 행사·캡처 입구 · #17 개발자 말투
 * #30 썸네일 · #32 매장 사진 · #38 로딩 통일 · #39 오류 통일 · #49 핫플 시드
 */
const SRC = fileURLToPath(new URL('..', import.meta.url));

function read(relative: string): string {
  return readFileSync(path.join(SRC, relative), 'utf8');
}

test('#1 오프라인 캐시: usePlaces 가 기기 저장본을 먼저 그리고 서버와 맞춘다', () => {
  const hook = read('hooks/usePlaces.ts');
  assert.match(hook, /readPlaceCache/);
  assert.match(hook, /writePlaceCache/);
  assert.match(hook, /isBase/);
  const cache = read('services/placeCache.ts');
  assert.match(cache, /PLACE_CACHE_VERSION/);
  assert.match(cache, /owner/);
  const meta = read('hooks/useMeta.ts');
  assert.match(meta, /readMetaCache/);
  assert.match(meta, /writeMetaCache/);
});

test('#2 지도 200곳 상한: 화면이 slice 하지 않고 다음 페이지를 이어 받는다', () => {
  const home = read('screens/HomeScreen.tsx');
  assert.ok(!home.includes('slice(0, PLACE_PAGE_SIZE)'), '지도 핀을 200곳에서 자르면 안 된다');
  assert.match(home, /loadMore\(\)/);
  assert.match(home, /hasMore/);
  const hook = read('hooks/usePlaces.ts');
  assert.match(hook, /nextOffset !== null/);
});

test('#3 검색 결과: 3곳에서 "모두 보기"로 펼칠 수 있다', () => {
  const home = read('screens/HomeScreen.tsx');
  assert.match(home, /showAllMatches/);
  assert.match(home, /곳 더 보기/);
  assert.ok(!home.includes('내 지도에서 {fetched.length - 3}곳 더 있어요.'), '누를 수 없는 안내 문장이 남아 있다');
});

test('#4 키보드: 검색 시트가 키보드 높이만큼 올라가고 목록은 드래그로 접힌다', () => {
  const home = read('screens/HomeScreen.tsx');
  assert.match(home, /useKeyboardHeight/);
  assert.match(home, /searchSheetHeight\(/);
  assert.match(home, /keyboardDismissMode="on-drag"/);
});

test('#10 삭제 되돌리기: 화면에서 바로 숨기고 5초 스낵바로 되돌린다', () => {
  const app = read('../App.tsx');
  assert.match(app, /DELETE_UNDO_MS/);
  assert.match(app, /undoDelete/);
  assert.match(app, /actionLabel: '되돌리기'/);
  assert.match(app, /<Snackbar/);
  const detail = read('screens/PlaceDetailScreen.tsx');
  assert.match(detail, /onRequestDelete/);
});

test('#12 새로고침: 파티·공유 지도·공유 폴더·폴더·추천·공유 링크에 당겨서 새로고침', () => {
  for (const file of [
    'screens/PartyScreen.tsx',
    'screens/SharedMapScreen.tsx',
    'screens/SharedFolderScreen.tsx',
    'screens/FoldersScreen.tsx',
    'screens/RecommendationScreen.tsx',
    'screens/ShareMapScreen.tsx',
  ]) {
    assert.match(read(file), /RefreshControl/, file);
  }
  assert.match(read('screens/SharedMapScreen.tsx'), /30_000/);
});

test('#14 파티 입구: 저장 탭과 지도 시트에서 내 파티를 연다', () => {
  const home = read('screens/HomeScreen.tsx');
  assert.match(home, /onOpenParty/);
  assert.match(home, /함께 고르기/);
  const app = read('../App.tsx');
  assert.match(app, /onOpenParty=\{/);
  assert.match(app, /setPartyOpen\(true\)/);
});

test('#15 주변 행사·캡처 입구가 지도·저장 탭에 바로 보인다', () => {
  const home = read('screens/HomeScreen.tsx');
  assert.match(home, /주변 행사/);
  assert.match(home, /onOpenNearbyEvents/);
  assert.match(home, /캡처로 담기/);
  assert.match(home, /onOpenCapture/);
  const reminders = read('screens/ReminderSettingsScreen.tsx');
  assert.match(reminders, /initialKind/);
});

test('#17 문구: 기술적인 타임아웃 문장을 그대로 보여 주지 않는다', () => {
  const client = read('api/client.ts');
  assert.ok(!client.includes('Math.round(timeoutMs / 1000)}초 안에'), '초 단위 기술 문장이 남아 있다');
  assert.ok(!client.includes("'서버 응답을 읽지 못했어요"), '기술 문장이 남아 있다');
  assert.match(client, /ERROR_COPY\.timeout/);
  assert.match(client, /friendlyErrorFor/);
});

test('#30 썸네일: 카드·핀은 작은 사진을, 상세는 원본을 쓴다', () => {
  assert.match(read('utils/photos.ts'), /PHOTO_THUMB_WIDTH/);
  assert.match(read('components/PlaceCard.tsx'), /PHOTO_THUMB_WIDTH/);
  assert.match(read('components/PlaceMap.tsx'), /PHOTO_THUMB_WIDTH/);
  const detail = read('screens/PlaceDetailScreen.tsx');
  assert.ok(!detail.includes('PHOTO_THUMB_WIDTH'), '상세 사진은 원본을 써야 한다');
});

test('#32 매장 사진: 웹뷰 대신 서버 이미지 프록시를 먼저 쓴다', () => {
  const venue = read('components/VenuePhoto.tsx');
  assert.match(venue, /\/image\?w=/);
  assert.match(venue, /onError=\{\(\) => setImageFailed\(true\)\}/);
  // 플백(웹뷰)은 남겨 둔다: 프록시가 실패해도 사진이 보이게.
  assert.match(venue, /function PhotoWidget/);
});

test('#38·#39 로딩·오류: 같은 부품으로 통일한다', () => {
  assert.match(read('components/LoadingBlock.tsx'), /LOADING_COPY/);
  assert.match(read('components/ErrorNotice.tsx'), /ERROR_COPY/);
  for (const file of ['screens/RankingScreen.tsx', 'screens/RecommendationScreen.tsx', 'screens/SharedMapScreen.tsx', 'screens/PartyScreen.tsx']) {
    const text = read(file);
    assert.match(text, /ListLoading/, file);
    assert.match(text, /ErrorNotice/, file);
  }
});

test('#49 핫플 시드: 순위가 비면 서버 후보를 보여 주고 그 사실을 밝힌다', () => {
  const ranking = read('screens/RankingScreen.tsx');
  assert.match(ranking, /data\.seeded/);
  assert.match(ranking, /seededMessage/);
  const types = read('api/types.ts');
  assert.match(types, /seeded\?: boolean/);
  assert.match(types, /seed\?: boolean/);
});
