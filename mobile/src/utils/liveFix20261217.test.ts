/**
 * 2026-12-17 실기기(`0.2.0 (1221)`) 제보 6종 + 사용자 추가 지시.
 *
 * 화면 렌더를 띄우지 않고도 회귀를 잡도록, 고친 자리를 소스로 확인한다. 실제로 눌러 본 결과는
 * 빌드에서 확인해야 하므로 여기서는 "그 코드가 그대로 있는지"만 고정한다.
 *
 * 1) 카톡 '같이 가자' — 같은 링크가 두 번(텍스트+미리보기) 가지 않게 `url` 을 넘기지 않는다.
 * 2) 가운데 핀 저장 시트 — 키보드 높이만큼 줄이고, 넘치면 시트 안에서 스크롤한다.
 * 3) 폴더에 담기 — 입력칸이 두 테마 모두에서 보이게 면·테두리를 준다.
 * 4) 동선 — 1번을 빼면 목록을 맨 위로 되감고, 이름표 겹침을 숨기며, 줌 버튼을 테마로 그린다.
 * 5) 장소 상세 — 같은 일을 하는 버튼을 한 번만 두고, 방문 날짜 줄을 맞춘다.
 * 6) 기본 밝기 — 예전 기본값('자동')을 '밝게'로 한 번만 옮긴다(themePreference.test.ts).
 * 7) 사용 방법 — 세 단계를 가로로 한 장씩 넘긴다.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const mobileRoot = join(here, '..', '..');
const read = (relative: string) => readFileSync(join(mobileRoot, 'src', relative), 'utf8');

// 1) 공유 중복 ------------------------------------------------------------- //
test('공유는 링크를 message 한 곳으로만 보낸다(카톡 미리보기 두 장 방지)', () => {
  const service = read('services/togetherShare.ts');
  assert.match(service, /Share\.share\(\{ title: payload\.title, message: payload\.message \}\)/);
  assert.equal(service.includes('url: payload.url'), false);

  const util = read('utils/togetherShare.ts');
  // payload 모양에 `url` 필드가 없고, 공유 시트를 열 때도 링크를 따로 넘기지 않는다.
  assert.equal(/^\s+url:\s*string;$/m.test(util), false, 'payload 에 url 이 남아 있다');
  assert.equal(util.includes('url: link.share_url'), false);

  for (const file of ['components/SharePlaceSheet.tsx', 'screens/ShareMapScreen.tsx']) {
    const source = read(file);
    assert.equal(/Share\.share\(\{[^}]*url:/.test(source), false, `${file}: url 을 함께 보낸다`);
  }
});

// 2) 가운데 핀 저장 시트 --------------------------------------------------- //
test('가운데 핀 시트는 키보드 높이만큼 줄어들고 안에서 스크롤한다', () => {
  const sheet = read('components/CustomPinSheet.tsx');
  assert.match(sheet, /Keyboard\.addListener\('keyboardWillShow'|Keyboard\.addListener\(Platform\.OS === 'ios' \? 'keyboardWillShow'/);
  assert.match(sheet, /windowHeight - keyboardHeight - top/);
  assert.match(sheet, /maxHeight: sheetMaxHeight/);
  assert.match(sheet, /style=\{styles\.bodyScroll\}/);
  assert.match(sheet, /useSafeAreaInsets\(\)/);
});

// 3) 입력칸 가시성 --------------------------------------------------------- //
test('입력칸은 바탕과 다른 면 + 테두리로 두 테마 모두에서 보인다', () => {
  const field = read('components/Field.tsx');
  assert.match(field, /backgroundColor: colors\.surfaceMuted/);
  assert.match(field, /borderColor: colors\.lineStrong/);
});

// 4) 동선 화면 ------------------------------------------------------------- //
test('동선에서 1번을 빼면 목록을 맨 위로 되감는다(번호가 2·3·4로 보이던 문제)', () => {
  const route = read('screens/RouteScreen.tsx');
  assert.match(route, /listRef\.current\?\.scrollTo\(\{ y: 0, animated: true \}\)/);
  assert.match(route, /edit\.stops\.length < previous/);
});

test('동선 지도는 겹치는 이름표를 숨기고, 줌 버튼을 앱 팔레트로 그린다', () => {
  const map = read('components/PlaceMap.tsx');
  assert.match(map, /isHideCollidedCaptions=\{!active\}/);
  // SDK 기본 줌 버튼(밤에 흰 네모)은 끄고 직접 그린다.
  assert.match(map, /isShowZoomControls=\{false\}/);
  assert.match(map, /accessibilityLabel="지도 확대"/);
  assert.match(map, /accessibilityLabel="지도 축소"/);
  assert.match(map, /const zoomBy = useCallback/);
  assert.match(map, /zoomControls: \{/);
});

test('동선 목록 카드도 가게 대표 사진을 그린다', () => {
  const timeline = read('components/RouteTimeline.tsx');
  assert.match(timeline, /useVenuePhotos\(api \?\? null, photo \? null : stop\.id\)/);
  assert.match(timeline, /venuePhotoUri\(venue\.urls\[0\]/);
  const route = read('screens/RouteScreen.tsx');
  assert.match(route, /api=\{api\}/);
});

// 5) 장소 상세 ------------------------------------------------------------- //
test('장소 상세는 같은 기능 버튼을 한 번만 둔다', () => {
  const detail = read('screens/PlaceDetailScreen.tsx');
  // 본문 중간의 '폴더에 담기' 풀와이드 버튼은 없다(하단 바 폴더 버튼 하나).
  assert.equal(detail.includes('label="폴더에 담기" icon="folder-outline" variant="secondary"'), false);
  // 상단 지도 앱 3버튼도 없다(하단 '길찾기'가 같은 앱 고르기를 연다).
  assert.equal(detail.includes('ROUTE_PROVIDERS'), false);
  assert.match(detail, /accessibilityLabel="길찾기"/);
  // 2026-12-21 글자 다이어트: 중복되던 안내 한 줄을 없앴다.
  assert.equal((detail.match(/앱이 없으면 스토어나 웹 지도로 열려요\./g) ?? []).length, 0);
});

test('장소 상세 방문 날짜는 입력칸과 오늘 버튼의 아랫선이 맞는다', () => {
  const detail = read('screens/PlaceDetailScreen.tsx');
  assert.match(detail, /visitDateHint/);
  assert.equal(/Field label="방문 날짜"[\s\S]{0,220}hint="비워 두면 오늘로 저장해요\."/.test(detail), false);
  assert.match(detail, /alignItems: 'flex-end'/);
});

test('사진 없는 가게의 머리 카드도 바탕과 구분된다', () => {
  const hero = read('components/PlaceHero.tsx');
  assert.match(hero, /backgroundColor: folder \? withAlpha\(folder, 0\.15\) : colors\.card/);
  assert.match(hero, /borderColor: colors\.line/);
});

test('사진 한 장 경로도 원본 게시물 썸네일(절대 주소)을 그린다', () => {
  const photo = read('components/VenuePhoto.tsx');
  assert.match(photo, /const uri = venuePhotoUri\(found\?\.path, api\.baseUrl, IMAGE_WIDTH\)/);
});

// 7) 사용 방법 ------------------------------------------------------------- //
test('사용 방법은 한 장에 한 단계씩 넘기는 가로 3단계다', () => {
  const guide = read('components/OnboardingGuide.tsx');
  assert.match(guide, /horizontal/);
  assert.match(guide, /pagingEnabled/);
  assert.match(guide, /GUIDE_STEPS\.map/);
  assert.match(guide, /styles\.dot/);
  assert.match(guide, /label="다음"/);
  assert.match(guide, /label="복사한 링크로 담아보기"/);
  assert.match(guide, /나중에 할게요/);
  // 한 화면에 세 카드를 세로로 쌓던 ScrollView 는 없어졌다(가로 페이저만 남는다).
  assert.equal(/GUIDE_STEPS\.map\(\(step, index\) => \(\s*<FadeView key=\{step\.key\} animated=\{animated\} delay=\{60 \+ index \* 40\} rise=\{8\} style=\{styles\.card\}>/.test(guide), false);
});

test('장소를 선택하면 선택한 라벨이 우선하고 주변 핀은 유지한다', () => {
  const map = read('components/PlaceMap.tsx');
  const saved = map.slice(map.indexOf('function PinMarkerInner'), map.indexOf('function RouteBadgeInner'));
  const search = map.slice(map.indexOf('{searchPin ? <naver.NaverMapMarkerOverlay'), map.indexOf('{/* 동선 경로선'));
  const route = map.slice(map.indexOf('function RouteBadgeInner'), map.indexOf('const RouteBadge ='));
  assert.match(saved, /text: !active && \(mode === 'dot' \|\| dimmed\) \? '' : place\.name/);
  assert.match(saved, /isHideCollidedCaptions=\{!active\}\s+isHideCollidedSymbols=\{active\}/);
  assert.match(saved, /onTap=\{\(\) => onSelect\(place\)\}/);
  assert.match(search, /isHideCollidedSymbols\s+caption=\{\{ text: searchPin\.caption/);
  assert.match(map, /const active = !searchPin && selectedId === place\.id/);
  assert.match(map, /dimmed=\{Boolean\(selectedId \|\| searchPin\) && !active\}/);
  assert.doesNotMatch(route, /isHideCollidedSymbols/);
});
