import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 4단계 항목이 실제 화면·설정에 붙어 있는지 확인한다(#31·#33·#34·#37·#40·#41·#42·#43·#52·#53·#21).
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
  assert.match(image, /cachePolicy="memory-disk"/);
  assert.match(image, /transition=/);
  for (const file of ['components/PlaceCard.tsx', 'screens/HomeScreen.tsx', 'components/PhotoMemoField.tsx']) {
    assert.match(read(file), /AppImage/, `${file} 가 AppImage 를 쓰지 않는다`);
  }
  const pkg = JSON.parse(readRoot('package.json')) as { dependencies: Record<string, string> };
  assert.ok(pkg.dependencies['expo-image'], 'expo-image 가 의존성에 없다');
  assert.match(readRoot('app.config.ts'), /'expo-image'/);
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
  assert.match(enter, /Easing\.bezier/);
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
  assert.match(account, /화면 밝기/);
  assert.match(account, /THEME_MODE_OPTIONS/);
  assert.match(account, /theme\.setMode/);
  const home = read('screens/HomeScreen.tsx');
  assert.match(home, /makeStyles\(colors\)/);
  // 기기 다크 모드를 읽을 수 있게 앱 설정이 automatic 이어야 한다.
  assert.match(readRoot('app.config.ts'), /userInterfaceStyle: 'automatic'/);
});

test('#52 위젯 데이터·퀵캡처가 앱에 연결돼 있다', () => {
  const app = read('../App.tsx');
  assert.match(app, /syncWidgetSnapshot/);
  assert.match(app, /clearWidgetSnapshot/);
  assert.match(app, /parseQuickCaptureDeepLink/);
  const bridge = read('services/widgetBridge.ts');
  assert.match(bridge, /requireOptionalNativeModule/);
  assert.match(bridge, /TtangkongWidget/);
  // 네이티브 준비물(플러그인·모듈·위젯 원본)이 저장소에 있다.
  assert.ok(existsSync(path.join(ROOT, 'plugins/ttangkong-native/withTtangkongNative.cjs')));
  assert.ok(existsSync(path.join(ROOT, 'plugins/ttangkong-native/ios/TtangkongWidget.swift')));
  assert.ok(existsSync(path.join(ROOT, 'modules/ttangkong-widget/ios/TtangkongWidgetModule.swift')));
  assert.match(readRoot('app.config.ts'), /withTtangkongNative/);
  assert.match(readRoot('app.config.ts'), /widget: \{/);
});

test('#53 라이브 활동은 코스·파티에서 시작할 수 있고, 없으면 조용히 안내한다', () => {
  assert.match(read('screens/RoutePlannerScreen.tsx'), /startLiveActivity/);
  assert.match(read('screens/PartyScreen.tsx'), /startLiveActivity/);
  const service = read('services/liveActivity.ts');
  assert.match(service, /TtangkongLiveActivity/);
  assert.match(service, /'unsupported'/);
  assert.ok(existsSync(path.join(ROOT, 'plugins/ttangkong-native/ios/TtangkongLiveActivity.swift')));
  assert.ok(existsSync(path.join(ROOT, 'modules/ttangkong-widget/ios/TtangkongLiveActivityModule.swift')));
  // iOS 선언(App Group·라이브 활동)은 플러그인이 넣는다.
  const pluginSource = readRoot('plugins/ttangkong-native/withTtangkongNative.cjs');
  assert.match(pluginSource, /NSSupportsLiveActivities/);
  assert.match(pluginSource, /application-groups/);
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
