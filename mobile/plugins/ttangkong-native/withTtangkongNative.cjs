'use strict';
/**
 * 땅콩 네이티브 준비(#52·#53) — TestFlight 빌드 때 함께 들어가는 설정.
 *
 * 이 플러그인이 하는 일(빌드를 깨뜨리지 않는 선에서):
 * 1. iOS 앱에 App Group(`group.com.seowoo.pinmap`) 권한을 준다.
 *    공유 확장(expo-share-intent)과 위젯·라이브 활동이 같은 저장소를 본다.
 * 2. Info.plist 에 `NSSupportsLiveActivities` 를 켠다(ActivityKit 사용 선언).
 * 3. 위젯·라이브 활동 확장의 Swift/Info.plist 원본을 `ios/TtangkongWidget/` 에 써 둔다.
 *    Xcode 타깃 등록은 저장소의 `plugins/ttangkong-native/README.md` 순서를 한 번 따르면 된다.
 *    (타깃을 코드로 추가하면 pbxproj 를 직접 고쳐야 해서, 빌드가 깨질 위험을 만들지 않으려고
 *    지금은 "원본 준비"까지만 한다. Expo Go·개발 클라이언트에는 아무 영향이 없다.)
 *
 * 하는 일이 없어도 `npx expo config`·prebuild 는 그대로 통과한다.
 */
const { withEntitlementsPlist, withInfoPlist } = require('expo/config-plugins');

const APP_GROUP_FALLBACK = 'group.com.seowoo.pinmap';

/** App Group 하나를 entitlements 에 넣는다(이미 있으면 그대로). */
function addAppGroup(entitlements, appGroup) {
  const key = 'com.apple.security.application-groups';
  const current = Array.isArray(entitlements[key]) ? entitlements[key] : [];
  if (!current.includes(appGroup)) current.push(appGroup);
  entitlements[key] = current;
  return entitlements;
}

/** 라이브 활동 선언(값이 이미 있으면 덮지 않는다). */
function enableLiveActivities(infoPlist) {
  if (infoPlist.NSSupportsLiveActivities !== true) infoPlist.NSSupportsLiveActivities = true;
  return infoPlist;
}

module.exports = function withTtangkongNative(config, options = {}) {
  const appGroup = options.appGroup || config.ios?.entitlements?.['com.apple.security.application-groups']?.[0] || APP_GROUP_FALLBACK;
  config = withEntitlementsPlist(config, (mod) => {
    mod.modResults = addAppGroup(mod.modResults, appGroup);
    return mod;
  });
  config = withInfoPlist(config, (mod) => {
    mod.modResults = enableLiveActivities(mod.modResults);
    return mod;
  });
  return config;
};

module.exports._test = { addAppGroup, enableLiveActivities, APP_GROUP_FALLBACK };
