import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 디자인 결정 회귀 검사.
 *
 * 2026-12-05 서우 님 결정: **캐릭터는 첫 화면(스플래시)에만** 쓰고, 앱 안 화면은
 * 캐릭터·캐릭터 모션 없이 깔끔하게 둔다. 앱 아이콘은 손대지 않는다.
 * 2026-12-14 서우 님 요청: 첫 화면에서도 캐릭터를 빼고 순백 바탕으로 시작한다(앱 아이콘만 빼꼼 땅콩).
 * 손맛은 폭죽·진동·시트 닫힘 모션·가장자리 스와이프로 통일한다.
 */
const SRC = fileURLToPath(new URL('..', import.meta.url));
const MOBILE = fileURLToPath(new URL('../..', import.meta.url));

function walk(dir: string, ext: string[]): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full, ext));
    else if (ext.some((value) => entry.name.endsWith(value))) out.push(full);
  }
  return out;
}

const sources = () => walk(SRC, ['.ts', '.tsx']).filter((file) => !file.endsWith('.test.ts'));

test('앱 안 화면에는 캐릭터를 그리지 않는다(스플래시 전용)', () => {
  const offenders = sources().filter((file) => {
    const text = readFileSync(file, 'utf8');
    return /PeanutCharacter|PeanutSavedMotion|peanut-(idle|searching|planting|error|blink|save)/.test(text);
  });
  assert.deepEqual(offenders.map((file) => path.relative(SRC, file)), [], '앱 안 화면에 캐릭터가 다시 들어갔다');
  assert.equal(existsSync(path.join(SRC, 'components', 'PeanutCharacter.tsx')), false);
  assert.equal(existsSync(path.join(SRC, 'components', 'PeanutSavedMotion.tsx')), false);
});

test('앱을 켤 때 캐릭터를 그리지 않는다(첫 화면·로그인 모두, 2026-12-24 승인된 로그인 빼꼼 땅콩 마크만 예외)', () => {
  // 2026-12-14 서우 님 요청: "앱 실행했을 때 땅콩 캐릭터는 없애줘".
  const drawing = sources().filter((file) => /PeanutImage|assets\/peanut-character\.png/.test(readFileSync(file, 'utf8')));
  assert.deepEqual(drawing.map((file) => path.relative(SRC, file)), [], '앱 화면에 캐릭터 그림이 다시 들어갔다');
  assert.equal(existsSync(path.join(SRC, 'components', 'PeanutImage.tsx')), false, '캐릭터 컴포넌트가 남아 있다');
  assert.equal(existsSync(path.join(MOBILE, 'assets', 'peanut-character.png')), false, '캐릭터 그림 파일이 남아 있다');
  // 2026-12-24 서우 님이 로그인 화면에 한해 "C. 빼꼼 땅콩 마크 추가(캐릭터 규칙 예외)"를 직접 골랐다.
  // 앱 아이콘(icon.png)을 쓰는 곳은 LoginScreen.tsx 하나뿐이어야 하고, 첫 화면 인트로(SplashIntro)는
  // 그림 없는 흰 바탕 그대로여야 한다.
  const iconUsers = sources()
    .filter((file) => /assets\/icon\.png/.test(readFileSync(file, 'utf8')))
    .map((file) => path.relative(SRC, file));
  assert.deepEqual(iconUsers, [path.join('screens', 'LoginScreen.tsx')], '빼꼼 땅콩 마크(icon.png)는 로그인 화면 밖에 쓰지 않는다');
  const splash = readFileSync(path.join(SRC, 'components', 'splash', 'SplashIntro.tsx'), 'utf8');
  assert.equal(/\bImage\b|icon\.png|require\(/.test(splash), false, '첫 화면 인트로에 그림이 다시 들어갔다');
});

// 앱 아이콘은 2026-12-14 에 처음 '피클 느낌' 빼꼼 땅콩 그림(a2b8f0c)으로 되돌렸고, 첫 화면은 그림 없는 흰 바탕이다.
test('앱 아이콘은 빼꼼 땅콩 그림으로, 첫 화면은 그림 없는 흰 바탕이다', async () => {
  const config = readFileSync(path.join(MOBILE, 'app.config.ts'), 'utf8');
  assert.match(config, /icon: '\.\/assets\/icon\.png'/);
  assert.equal(existsSync(path.join(MOBILE, 'assets', 'icon.png')), true, '앱 아이콘이 사라졌다');
  assert.equal(existsSync(path.join(MOBILE, 'assets', 'adaptive-icon.png')), true, '안드로이드 아이콘이 사라졌다');
  assert.match(config, /'expo-splash-screen'/);
  // 첫 화면(네이티브 스플래시)에는 그림을 넣지 않고, 배경색을 JS 인트로와 같게 맞춘다.
  const splashPlugin = config.split("'expo-splash-screen'")[1] ?? '';
  assert.equal(/image:/.test(splashPlugin), false, '네이티브 스플래시에 그림(캐릭터)을 다시 넣었다');
  const art = readFileSync(path.join(SRC, 'components', 'splash', 'loginArt.ts'), 'utf8');
  const background = /SPLASH_BACKGROUND = '(#[0-9A-Fa-f]{6})'/.exec(art)?.[1] ?? '';
  assert.equal(background, '#FFFFFF', '첫 화면 바탕이 순백이 아니다');
  assert.ok(splashPlugin.includes(`backgroundColor: '${background}'`), '네이티브 스플래시 바탕색이 JS 인트로와 다르다');
  assert.equal(existsSync(path.join(MOBILE, 'assets', 'splash-icon.png')), false, '스플래시 캐릭터 그림이 남아 있다');
});

test('로그인 첫 화면 문구는 저장 흐름과 맞는다(공유만으로 핀이 생기지 않는다)', () => {
  const art = readFileSync(path.join(SRC, 'components', 'splash', 'loginArt.ts'), 'utf8');
  assert.match(art, /LOGIN_TAGLINE = '링크를 공유하고, 장소를 확인해 저장해요'/);
  assert.match(readFileSync(path.join(SRC, 'screens', 'LoginScreen.tsx'), 'utf8'), /LOGIN_TAGLINE/);
  // 예전 문구(공유만 하면 저장된다는 인상)는 남기지 않는다.
  assert.ok(!art.includes('지도에 쏙 저장돼요'), '공유만으로 저장되는 것처럼 읽히는 문구가 남아 있다');
});

test('시트는 닫힐 때 역재생하고, 핸들에 스와이프 닫기를 붙인다', () => {
  const hook = readFileSync(path.join(SRC, 'hooks', 'useSheetAnimation.ts'), 'utf8');
  assert.match(hook, /motion\.sheetClose/);
  assert.match(hook, /rendered/);
  assert.match(hook, /shouldDismissSheet/);

  for (const file of ['components/AdFreeSheet.tsx', 'components/LocationFixSheet.tsx', 'components/PasteLinkSheet.tsx', 'screens/AccountScreen.tsx']) {
    const text = readFileSync(path.join(SRC, file), 'utf8');
    assert.match(text, /useSheetAnimation\([^)]*\{ onClose/, `${file}: 닫기 콜백이 없다`);
    assert.match(text, /visible=\{rendered\}/, `${file}: 닫힘 모션 동안 Modal 이 유지되지 않는다`);
    assert.match(text, /\{\.\.\.panHandlers\}/, `${file}: 핸들에 스와이프가 없다`);
  }
});

test('전체화면 서브 뷰는 iOS 가장자리 스와이프 뒤로가기를 쓴다', () => {
  const root = readFileSync(path.join(MOBILE, 'App.tsx'), 'utf8');
  assert.ok((root.match(/<EdgeSwipeBack /g) ?? []).length >= 7, '스와이프 래퍼가 빠진 화면이 있다');
  assert.match(root, /<EdgeSwipeBack onBack=\{closeShare\}>/);
});

test('저장 성공에는 장식 없이 성공 진동과 체크 표시만 붙는다', () => {
  const share = readFileSync(path.join(SRC, 'screens', 'ShareConfirmScreen.tsx'), 'utf8');
  // 2026-12-17 서우 님 요청: "조잡한 작은 폭죽 효과는 필요 없고".
  assert.match(share, /<Pop trigger=\{savedPlace\.id\} animated=\{saveFeedback\.celebrate\}/);
  assert.match(share, /planFeedback\('save'/);
  assert.match(share, /haptic\('success'\)/);

  const home = readFileSync(path.join(SRC, 'screens', 'HomeScreen.tsx'), 'utf8');
  assert.match(home, /hapticLight\('success'\)/);
});

test('앱 어디에도 폭죽·파티클 장식이 남아 있지 않다', () => {
  const offenders = sources().filter((file) => /Confetti|confetti/i.test(readFileSync(file, 'utf8')));
  assert.deepEqual(offenders.map((file) => path.relative(SRC, file)), [], '폭죽 장식이 다시 들어왔다');
  assert.equal(existsSync(path.join(SRC, 'components', 'Confetti.tsx')), false, '폭죽 컴포넌트 파일이 남아 있다');
});

test('누르는 반응(PressableScale)은 기본으로 가벼운 진동을 주고 한 곡선의 타이밍으로 돌아온다', () => {
  const pressable = readFileSync(path.join(SRC, 'components', 'PressableScale.tsx'), 'utf8');
  assert.match(pressable, /haptic\?: boolean/);
  assert.match(pressable, /hapticLight\(hapticKind, hapticOn\)/);
  // 화면 모션을 꺼 두면 진동도 울리지 않는다.
  assert.match(pressable, /const hapticOn = haptic \?\? motionOn/);
  // 2026-12-22 패스 9: 오버슈트 스프링을 걷어 내고 같은 곡선의 타이밍으로 제자리로 돌아온다.
  assert.match(pressable, /Animated\.timing\(press, \{[\s\S]{0,160}duration: motion\.press/);
  assert.match(pressable, /easing: STANDARD_EASING/);
  assert.equal(/Animated\.spring/.test(pressable), false, '오버슈트 스프링이 남아 있다');
  // 큰 카드는 덜 줄어든다(요소 크기에 맞춘 세기).
  assert.match(pressable, /pressScale\[intensity\]/);
});

test('홈 빈 상태는 아이콘·안내·첫 담기 버튼을 갖고, 불러오는 동안은 스켈레톤을 쓴다', () => {
  const home = readFileSync(path.join(SRC, 'screens', 'HomeScreen.tsx'), 'utf8');
  assert.match(home, /아직 저장한 장소가 없어요/);
  assert.match(home, /첫 장소 담기/);
  // 목록 자리 표시는 공통 로딩 부품(#38)이 스켈레톤을 그린다.
  assert.match(home, /<ListLoading/);
  assert.match(readFileSync(path.join(SRC, 'components', 'LoadingBlock.tsx'), 'utf8'), /SkeletonList/);
});

test('지도는 내 위치 점(locationOverlay)을 그리고 SDK 기본 위치 버튼은 끈다', () => {
  const map = readFileSync(path.join(SRC, 'components', 'PlaceMap.tsx'), 'utf8');
  // 권한을 확인·요청하고, 받은 좌표를 지도 위 점으로 그린다(카메라만 움직이지 않는다).
  assert.match(map, /getForegroundPermissionsAsync/);
  assert.match(map, /requestForegroundPermissionsAsync/);
  assert.match(map, /locationOverlay=\{\{?/);
  assert.match(map, /isVisible: true/);
  assert.match(map, /watchPositionAsync/);
  // 네이티브 SDK 위치 버튼과 겹치지 않게 앱 버튼 하나로만 다룬다.
  assert.match(map, /isShowLocationButton=\{false\}/);
});

test('장소 검색은 지도 중심(lat·lng)을 함께 보내 가까운 곳을 위로 올린다', () => {
  const home = readFileSync(path.join(SRC, 'screens', 'HomeScreen.tsx'), 'utf8');
  assert.match(home, /origin: searchOrigin\(\)/);
  assert.match(home, /searchPlaces\(searchText, 8,/);
  const client = readFileSync(path.join(SRC, 'api', 'client.ts'), 'utf8');
  assert.match(client, /lat: opts\?\.origin\?\.lat, lng: opts\?\.origin\?\.lng/);
});

test('사용 방법은 쏙핀처럼 단계 카드로 그리고, 캐릭터 그림은 쓰지 않는다', () => {
  const guide = readFileSync(path.join(SRC, 'components', 'OnboardingGuide.tsx'), 'utf8');
  assert.match(guide, /GUIDE_STEPS\.map/);
  assert.equal(guide.includes('icon.png'), false, '안내에 앱 아이콘(캐릭터)을 다시 넣었다');
  // 2026-12-20 서우 님: "사용방법쪽 맘에안들어 쏙핀처럼만들어" — 쏙핀 데모처럼 실제 카페 사진과
  // 지도 배경만 목업 안에 넣는다. 캐릭터·앱 아이콘·스플래시 그림은 여전히 금지다.
  const images = [...new Set([...guide.matchAll(/require\(['"]([^'"]+\.(?:png|jpe?g))['"]\)/g)].map((match) => match[1]))];
  assert.deepEqual(images.sort(), ['../../assets/onboarding-cafe.jpg', '../../assets/onboarding-map.png']);
  assert.equal(/peanut|character|icon\.png|splash/i.test(images.join(' ')), false, '안내에 캐릭터 그림이 들어갔다');
});
