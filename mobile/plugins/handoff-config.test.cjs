'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript');
const filename=path.join(__dirname,'..','app.config.ts');
function load(env={}){const source=fs.readFileSync(filename,'utf8');const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;const exports={};vm.runInNewContext(code,{exports,process:{env}},{filename});return exports.default({config:{}});}
test('normal app identity stays unchanged',()=>{const c=load();assert.equal(c.android.package,'com.seowoo.pinmap');assert.equal(c.slug,'pinmap');assert.equal(c.scheme,'pinmap');});
test('handoff review is a separate Android install and dev launcher',()=>{const c=load({PINMAP_REVIEW_BUILD:'true'});assert.equal(c.android.package,'com.seowoo.pinmap.review');assert.equal(c.name,'땅콩 개발검증');assert.equal(c.slug,'pinmap-review');assert.equal(c.scheme,'pinmap');});
test('review never fetches production OTA',()=>{assert.equal(load({PINMAP_REVIEW_BUILD:'true',PINMAP_UPDATES_DISABLED:'false'}).updates.enabled,false);});
test('normal app OTA behavior stays opt-out',()=>{assert.equal(load().updates.enabled,true);assert.equal(load({PINMAP_UPDATES_DISABLED:'true'}).updates.enabled,false);});
test('no baked-in social client credential values',()=>{const c=load();for(const key of ['kakaoClientId','naverClientId','googleClientId'])assert.equal(c.extra[key],undefined,key);});
test('API endpoint is supplied by local environment',()=>{const c=load({EXPO_PUBLIC_API_BASE_URL:'http://127.0.0.1:8767/'});assert.equal(c.extra.apiBaseUrl,'http://127.0.0.1:8767');});
test('네이버 지도 ID로 네이티브 플러그인을 설정한다', () => {
  const c = load({ EXPO_PUBLIC_NAVER_MAP_CLIENT_ID: 'test-map-id' });
  const plugin = c.plugins.find((p) => Array.isArray(p) && p[0] === '@mj-studio/react-native-naver-map');
  assert.equal(plugin[1].client_id, 'test-map-id');
  assert.equal(c.extra.naverMapEnabled, true);
  assert.equal(load().extra.naverMapEnabled, false);
});
test('Android versionCode 는 실행 번호로 오르고 로컬 기본값은 2다', () => {
  // 로컬 prebuild: 기존과 같은 2(설치 개발용).
  assert.equal(load().android.versionCode, 2);
  // CI: 실행 번호·시도 번호로 iOS buildNumber 와 같은 값이 된다.
  const first = load({ GITHUB_RUN_NUMBER: '1234', GITHUB_RUN_ATTEMPT: '1' });
  assert.equal(first.android.versionCode, 13341);
  assert.equal(first.ios.buildNumber, '13341');
  // 재실행(같은 실행 번호, 시도 2)은 다른 값 → Play·TestFlight 업로드가 겹치지 않는다.
  const rerun = load({ GITHUB_RUN_NUMBER: '1234', GITHUB_RUN_ATTEMPT: '2' });
  assert.equal(rerun.android.versionCode, 13342);
  // Play 는 이전 업로드보다 큰 값만 받는다.
  assert.ok(load({ GITHUB_RUN_NUMBER: '1235', GITHUB_RUN_ATTEMPT: '1' }).android.versionCode > 13342);
});

test('Android versionCode 는 환경변수로 직접 정할 수 있다', () => {
  assert.equal(load({ GITHUB_RUN_NUMBER: '1234', PINMAP_ANDROID_VERSION_CODE: '77' }).android.versionCode, 77);
  // 잘못된 값은 무시하고 실행 번호 계산으로 돌아간다(빈 값·문자).
  assert.equal(load({ GITHUB_RUN_NUMBER: '1234', PINMAP_ANDROID_VERSION_CODE: 'abc' }).android.versionCode, 13340);
});

test('versionCode 고정값 2가 남아 있지 않다', () => {
  const source = fs.readFileSync(filename, 'utf8');
  assert.equal(/versionCode:\s*2\s*,/.test(source), false);
});

test('위치 권한은 사용 중(When In Use)만 쓰고 Always 문구를 남기지 않는다', () => {
  const c = load();
  const location = c.plugins.find((p) => Array.isArray(p) && p[0] === 'expo-location');
  assert.ok(location, 'expo-location 플러그인이 없다');
  const options = location[1];
  // 배경 위치를 쓰지 않으므로 Always 문구 키는 false(플러그인이 키를 지운다).
  assert.equal(options.locationAlwaysPermission, false);
  assert.equal(options.locationAlwaysAndWhenInUsePermission, false);
  assert.equal(options.isIosBackgroundLocationEnabled, false);
  assert.equal(options.isAndroidBackgroundLocationEnabled, false);
  // 정확도 전체(Full Accuracy)·모션도 쓰지 않는다(영어 기본문구 키 삭제).
  assert.equal(options.locationFullAccuracyPermission, false);
  assert.equal(options.motionUsagePermission, false);
  // 생체인증으로 잠그지 않는 키체인이라 Face ID 문구도 넣지 않는다.
  const secureStore = c.plugins.find((p) => Array.isArray(p) && p[0] === 'expo-secure-store');
  assert.ok(secureStore, 'expo-secure-store 플러그인이 없다');
  assert.equal(secureStore[1].faceIDPermission, false);
  // infoPlist 에도 영어 기본문구가 들어가지 않는다.
  const plist = c.ios.infoPlist;
  assert.equal(typeof plist.NSLocationWhenInUseUsageDescription, 'string');
  assert.match(plist.NSLocationWhenInUseUsageDescription, /[가-힣]/);
  assert.equal(plist.NSLocationAlwaysUsageDescription, undefined);
  assert.equal(plist.NSLocationAlwaysAndWhenInUseUsageDescription, undefined);
  assert.equal(plist.NSMotionUsageDescription, undefined);
  assert.equal(plist.NSFaceIDUsageDescription, undefined);
});

test('Android 는 배경 위치 권한을 요구하지 않고, 요청돼도 막는다', () => {
  const android = load().android;
  const permissions = android.permissions;
  assert.ok(permissions.includes('ACCESS_FINE_LOCATION'));
  assert.ok(permissions.includes('ACCESS_COARSE_LOCATION'));
  assert.ok(permissions.includes('POST_NOTIFICATIONS'));
  // 선언하지 않고,
  assert.equal(permissions.includes('ACCESS_BACKGROUND_LOCATION'), false);
  // 라이브러리가 넣으려 해도 blockedPermissions 가 APK 에서 빼도록 한다.
  assert.ok(android.blockedPermissions.includes('android.permission.ACCESS_BACKGROUND_LOCATION'));
});
