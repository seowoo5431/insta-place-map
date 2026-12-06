'use strict';
/**
 * 안드로이드 `<queries>` 선언(4차 점검 #4).
 *
 * Android 11+ 패키지 가시성 때문에, 매니페스트 `<queries>` 에 없는 스킴은
 * `Linking.canOpenURL('kakaomap://…')` 이 **항상 false** 다. 그동안 iOS 는
 * `LSApplicationQueriesSchemes` 에 같은 목록을 두고 있었지만 안드로이드만 빠져 있어서,
 * 카카오맵·네이버지도 앱이 깔려 있어도 길찾기가 늘 웹 지도로 열리고,
 * 인스타 스토리 공유는 스토리 스킴을 못 열어 공유 시트로 떨어졌다.
 *
 * 이 플러그인은 prebuild 때 `AndroidManifest.xml` 의 `<queries>` 에
 * - 스킴(intent + VIEW): kakaomap, nmap, tmap, instagram, instagram-stories
 * - 패키지: 카카오맵·네이버지도·티맵·인스타그램
 * 를 **중복 없이** 넣는다. 앱이 그 앱들을 실행하는 것이 아니라, 설치 여부만 물어보는 선언이다.
 *
 * 하는 일이 없어도 `npx expo config`·prebuild 는 그대로 통과한다.
 */
const { withAndroidManifest } = require('expo/config-plugins');

/** `Linking.canOpenURL` 로 확인하는 앱 스킴(iOS LSApplicationQueriesSchemes 와 같은 목록 + tmap). */
const SCHEMES = ['kakaomap', 'nmap', 'tmap', 'instagram', 'instagram-stories'];

/** 같은 앱들의 패키지 이름. 스킴만으로 충분하지만, 제조사별로 스킴 처리가 다를 때를 대비한다. */
const PACKAGES = [
  'net.daum.android.map', // 카카오맵
  'com.nhn.android.nmap', // 네이버 지도
  'com.skt.tmap.ku', // 티맵
  'com.instagram.android', // 인스타그램
];

function attr(value) {
  return { $: { 'android:name': value } };
}

/**
 * 매니페스트에 queries 항목을 더한다(이미 있으면 건너뛴다).
 * `manifest.queries` 는 xml2js 배열이라 첫 노드에 모아 넣는다.
 */
function addQueries(manifest, schemes = SCHEMES, packages = PACKAGES) {
  if (!Array.isArray(manifest.queries)) manifest.queries = [];
  if (manifest.queries.length === 0) manifest.queries.push({});
  const node = manifest.queries[0];

  const intents = Array.isArray(node.intent) ? node.intent : [];
  const existingSchemes = new Set();
  for (const intent of intents) {
    for (const data of intent.data || []) {
      const scheme = data?.$?.['android:scheme'];
      if (scheme) existingSchemes.add(scheme);
    }
  }
  for (const scheme of schemes) {
    if (existingSchemes.has(scheme)) continue;
    intents.push({
      action: [attr('android.intent.action.VIEW')],
      data: [{ $: { 'android:scheme': scheme } }],
    });
  }
  node.intent = intents;

  const packageNodes = Array.isArray(node.package) ? node.package : [];
  const existingPackages = new Set(packageNodes.map((entry) => entry?.$?.['android:name']).filter(Boolean));
  for (const name of packages) {
    if (existingPackages.has(name)) continue;
    packageNodes.push(attr(name));
  }
  node.package = packageNodes;

  return manifest;
}

module.exports = function withAndroidQueries(config) {
  return withAndroidManifest(config, (mod) => {
    mod.modResults.manifest = addQueries(mod.modResults.manifest);
    return mod;
  });
};

module.exports._test = { addQueries, SCHEMES, PACKAGES };
