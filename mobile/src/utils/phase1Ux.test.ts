import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 1단계 UX·품질 개편 항목이 실제 화면·흐름에 이어져 있는지 확인하는 구조 검사.
 *
 * #1 오프라인 캐시 · #2 지도 200곳 상한 · #3 검색 3곳 제한 · #4 키보드 · #10 삭제 되돌리기
 * #12 당겨서 새로고침 · #17 개발자 말투 · #30 썸네일 · #32 매장 사진
 * #38 로딩 통일 · #39 오류 통일
 *
 * 2026-12-07 쏙핀식 단순화에서 파티·둘러보기·주변 행사·캡처·추천 화면을 걷어 내,
 * 그 화면을 보던 검사는 남은 화면(지도·폴더·공유 지도)으로 범위를 좁혔다.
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

test('#12 새로고침: 공유 지도·공유 폴더·폴더·공유 링크에 당겨서 새로고침', () => {
  for (const file of [
    'screens/SharedMapScreen.tsx',
    'screens/SharedFolderScreen.tsx',
    'screens/FoldersScreen.tsx',
    'screens/ShareMapScreen.tsx',
  ]) {
    assert.match(read(file), /RefreshControl/, file);
  }
  assert.match(read('screens/SharedMapScreen.tsx'), /30_000/);
});

test('#17 문구: 기술적인 타임아웃 문장을 그대로 보여 주지 않는다', () => {
  const client = read('api/client.ts');
  assert.ok(!client.includes('Math.round(timeoutMs / 1000)}초 안에'), '초 단위 기술 문장이 남아 있다');
  assert.ok(!client.includes("'서버 응답을 읽지 못했어요"), '기술 문장이 남아 있다');
  assert.match(client, /ERROR_COPY\.timeout/);
  assert.match(client, /friendlyErrorFor/);
});

test('#30 썸네일: 목록·카드·핀은 300px 이하, 상세·사진 보기는 800px 이상을 쓴다', () => {
  const photos = read('utils/photos.ts');
  assert.match(photos, /PHOTO_LIST_WIDTH = 300/);
  assert.match(photos, /PHOTO_PIN_WIDTH = 200/);
  assert.match(photos, /PHOTO_DETAIL_WIDTH = 900/);
  assert.match(read('components/PlaceCard.tsx'), /PHOTO_LIST_WIDTH/);
  assert.match(read('components/PlaceMap.tsx'), /PHOTO_PIN_WIDTH/);
  // 상세 시트·사진 크게 보기는 고해상도를 쓴다(원본 그대로 받지 않는다).
  assert.match(read('components/PhotoMemoField.tsx'), /PHOTO_DETAIL_WIDTH/);
  assert.match(read('screens/HomeScreen.tsx'), /PHOTO_DETAIL_WIDTH/);
  const detail = read('screens/PlaceDetailScreen.tsx');
  assert.ok(!detail.includes('PHOTO_LIST_WIDTH'), '상세 사진은 목록용 썸네일을 쓰면 안 된다');
});

test('#32 매장 사진: 웹뷰 대신 서버 이미지 프록시를 먼저 쓰고, 구글 출처를 함께 보여 준다', () => {
  const venue = read('components/VenuePhoto.tsx');
  assert.match(venue, /\/image\?w=/);
  assert.match(venue, /onError=\{\(\) => setFailedUri\(singleUri\)\}/);
  // 같은 서버의 사진 프록시만 기존 웹뷰 위젯으로 대체한다.
  assert.match(venue, /currentPhoto\.widgetUri/);
  assert.match(venue, /function PhotoWidget/);
  // 구글 Places 약관: 사진마다 작성자 이름·사진 페이지를 붙인다.
  assert.match(venue, /attribution/);
  assert.match(venue, /venuePhotoCreditText/);
  assert.match(venue, /venuePhotoLink/);
  assert.match(venue, /Google/);
  assert.match(venue, /openURL/);
  // 출처 문구·링크 규칙은 순수 함수로 빼 두었다(작성자 프로필을 사진 링크로 쓰지 않는다).
  const credit = read('utils/venuePhotoCredit.ts');
  assert.match(credit, /사진: /);
  assert.match(credit, /photo_uri/);
  // 서버도 출처를 내려 준다.
  assert.match(read('api/client.ts'), /attribution/);
  assert.match(read('api/types.ts'), /VenuePhotoAttribution/);
});

test('#38·#39 로딩·오류: 같은 부품으로 통일한다', () => {
  assert.match(read('components/LoadingBlock.tsx'), /LOADING_COPY/);
  assert.match(read('components/ErrorNotice.tsx'), /ERROR_COPY/);
  for (const file of ['screens/HomeScreen.tsx', 'screens/SharedMapScreen.tsx']) {
    const text = read(file);
    assert.match(text, /ListLoading/, file);
    assert.match(text, /ErrorNotice/, file);
  }
});
