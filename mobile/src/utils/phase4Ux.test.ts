import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 4단계 항목이 실제 화면·설정에 붙어 있는지 확인한다(#31·#33·#34·#37·#40·#41·#42·#43·#21).
 * 위젯·라이브 활동(#52·#53)은 2026-12-07 단순화에서 걷어 냈다.
 *
 * 숫자·계산은 각자의 단위 테스트가 맡고, 여기서는 "그 부품이 화면에 연결됐는가"만 본다.
 * 연결이 끊기면(import 삭제·컴포넌트 교체) 여기서 먼저 실패한다.
 */

const SRC = fileURLToPath(new URL('..', import.meta.url));
const ROOT = path.join(SRC, '..');

function read(relative: string): string {
  return readFileSync(path.join(SRC, relative), 'utf8');
}
function readRoot(relative: string): string {
  return readFileSync(path.join(ROOT, relative), 'utf8');
}

test('#31 사진은 공통 AppImage(페이드·자리표시자·캐시)로 그린다', () => {
  const image = read('components/AppImage.tsx');
  assert.match(image, /expo-image/);
  assert.match(image, /placeholderTint/);
  // 공개 사진은 캐시하고, 인증·공유 토큰이 필요한 내 사진(/api/photos/)은 캐시하지 않는다.
  assert.match(image, /'memory-disk'/);
  assert.match(image, /isPrivatePhotoUri/);
  assert.match(image, /'none'/);
  assert.match(image, /transition=/);
  for (const file of ['components/PlaceCard.tsx', 'screens/HomeScreen.tsx', 'components/PhotoMemoField.tsx']) {
    assert.match(read(file), /AppImage/, `${file} 가 AppImage 를 쓰지 않는다`);
  }
  const pkg = JSON.parse(readRoot('package.json')) as { dependencies: Record<string, string> };
  assert.ok(pkg.dependencies['expo-image'], 'expo-image 가 의존성에 없다');
  assert.match(readRoot('app.config.ts'), /'expo-image'/);
});

test('#31-b 사진을 그리는 화면은 모두 AppImage(expo-image)로 그린다', () => {
  for (const file of [
    'components/MapPin.tsx',
    'components/FolderBoard.tsx',
    'components/PhotoMemoField.tsx',
    'components/PhotoViewer.tsx',
    'screens/SharedFolderScreen.tsx',
    'screens/SharedMapScreen.tsx',
    'screens/SharedPlaceScreen.tsx',
  ]) {
    const text = read(file);
    assert.match(text, /AppImage/, `${file} 가 AppImage 를 쓰지 않는다`);
    assert.ok(!/<Image[\s>]/.test(text), `${file} 에 기본 Image 가 남아 있다(캐시가 없다)`);
  }
  // 매장(구글) 사진도 expo-image 로 그려 캐시에 남긴다.
  const venue = read('components/VenuePhoto.tsx');
  assert.match(venue, /from 'expo-image'/);
  assert.match(venue, /cachePolicy="memory-disk"/);
});

test('#31-c 내 사진 캐시: 로그아웃·계정 전환·세션 만료 때 기기 사진 캐시를 지운다', () => {
  const service = read('services/imageCache.ts');
  assert.match(service, /clearMemoryCache/);
  assert.match(service, /clearDiskCache/);
  const root = readRoot('App.tsx');
  // 로그아웃(계정 삭제 포함)과 401(세션 만료) 두 출구 모두에서 지운다.
  assert.ok((root.match(/clearPhotoCaches\(\)/g) ?? []).length >= 2, '로그아웃·세션 만료에서 사진 캐시를 지우지 않는다');
  assert.match(root, /from '\.\/src\/services\/imageCache'/);
});

test('#33 지도는 보이는 핀만 그리고, 마커 키는 선택 상태로 바뀌지 않는다', () => {
  const map = read('components/PlaceMap.tsx');
  assert.match(map, /cullPins/);
  assert.match(map, /pinMarkerKey/);
  assert.match(map, /memo\(PinMarkerInner/);
  assert.doesNotMatch(map, /key=\{`\$\{place\.id\}:\$\{mode\}/, '예전 마커 키가 남아 있다');
  // 목록은 FlatList(가상화)로 그린다.
  const home = read('screens/HomeScreen.tsx');
  assert.match(home, /initialNumToRender=\{6\}/);
  assert.match(home, /windowSize=\{7\}/);
});

test('#34 클러스터는 지도 화면 크기(px)를 받아 계산한다', () => {
  const map = read('components/PlaceMap.tsx');
  assert.match(map, /screen: mapSize\.width > 0 \? mapSize : null/);
  assert.match(map, /longitudeDelta: viewport\.longitudeDelta/);
  assert.match(map, /onLayout=\{measureMap\}/);
});

test('#37 전환 모션·가장자리 스와이프는 transition 값과 연결돼 있다', () => {
  const enter = read('components/ScreenEnter.tsx');
  assert.match(enter, /screenEnterValues/);
  assert.match(enter, /SCREEN_ENTER_DURATION/);
  assert.match(enter, /STANDARD_EASING/);
  const back = read('components/EdgeSwipeBack.tsx');
  assert.match(back, /edgeSwipeShadow/);
  assert.match(back, /edgeSwipeCorner/);
  assert.match(back, /velocity/);
});

test('#40 지도 첫 로딩은 스켈레톤을 보여 준다', () => {
  const map = read('components/PlaceMap.tsx');
  assert.match(map, /<MapSkeleton visible=\{!mapReady\} \/>/);
  const skeleton = read('components/MapSkeleton.tsx');
  assert.match(skeleton, /내 지도를 준비하고 있어요/);
  // 캐릭터는 스플래시에만 — 스켈레톤에 캐릭터 이미지를 두지 않는다.
  assert.doesNotMatch(skeleton, /SplashIntro|peanut|mascot/i);
});

test('#41 글자는 AppText 상한을 쓰고, 좁은 칩은 tight 로 묶는다', () => {
  const text = read('components/AppText.tsx');
  assert.match(text, /maxFontSizeMultiplierFor\(kind\)/);
  for (const file of ['screens/HomeScreen.tsx', 'components/PlaceCard.tsx', 'components/Button.tsx', 'components/SegmentedControl.tsx', 'screens/AccountScreen.tsx']) {
    assert.match(read(file), /AppText as Text/, `${file} 가 AppText 를 쓰지 않는다`);
  }
  assert.match(read('components/PlaceCard.tsx'), /kind="tight"/);
  assert.match(read('components/Button.tsx'), /kind="tight"/);
  assert.match(read('../App.tsx'), /kind="tight"/);
});

test('#42 전체화면 사진 보기는 장소 사진·방문 사진에서 열린다', () => {
  const viewer = read('components/PhotoViewer.tsx');
  assert.match(viewer, /pinchZoom/);
  assert.match(viewer, /shouldCloseOnDrag/);
  assert.match(viewer, /shareRemoteImage/);
  assert.match(viewer, /useAndroidBack/);
  const field = read('components/PhotoMemoField.tsx');
  assert.match(field, /<PhotoViewer/);
  assert.match(field, /openViewer/);
  // 상세 화면은 장소 사진·방문 사진 모두 PhotoMemoField 로 그린다.
  const detail = read('screens/PlaceDetailScreen.tsx');
  assert.match(detail, /photos=\{photos\}/);
  assert.match(detail, /photos=\{visitPhotos\}/);
  const home = read('screens/HomeScreen.tsx');
  assert.match(home, /viewerPhotos/);
});

test('#43 밝기 설정은 앱·지도·설정에 연결돼 있고, 기기 설정을 따른다', () => {
  const app = read('../App.tsx');
  assert.match(app, /ThemeProvider/);
  assert.match(app, /useTheme\(\)/);
  assert.match(app, /ThemedStatusBar/);
  const account = read('screens/AccountScreen.tsx');
  // 2026-12-23 서우 님: 알기 쉬운 말로 — '화면 밝기' → '화면 색'.
  assert.match(account, /화면 색/);
  assert.match(account, /THEME_MODE_OPTIONS/);
  assert.match(account, /theme\.setMode/);
  const home = read('screens/HomeScreen.tsx');
  assert.match(home, /makeStyles\(colors\)/);
  // 폰 다크 모드와 무관하게 앱 기본은 밝게 — 네이티브(키보드·알림)도 ThemeProvider 가 맞춘다.
  assert.match(readRoot('app.config.ts'), /userInterfaceStyle: 'light'/);
});

test('#21 스토리 공유는 카드 이미지를 실제 파일로 붙이고, 안 되면 링크로 물러선다', () => {
  const sheet = read('components/SharePlaceSheet.tsx');
  assert.match(sheet, /shareRemoteImage/);
  assert.match(sheet, /shareToStory/);
  const file = read('services/shareFile.ts');
  assert.match(file, /expo-sharing/);
  assert.match(file, /downloadFileAsync/);
  assert.match(file, /'unavailable'/);
  const pkg = JSON.parse(readRoot('package.json')) as { dependencies: Record<string, string> };
  assert.ok(pkg.dependencies['expo-sharing'], 'expo-sharing 가 의존성에 없다');
  assert.ok(pkg.dependencies['expo-file-system'], 'expo-file-system 이 의존성에 없다');
});
