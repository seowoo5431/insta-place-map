'use strict';
/**
 * iOS 공유 확장(인스타그램 → 땅콩) 마무리 플러그인.
 *
 * 하는 일(모두 Xcode 프로젝트 모드에서 한 번에 처리한다 — 아래 순서 주의 참고)
 * 1. `ShareViewController.swift` 를 땅콩 전용 코드로 덮어쓴다(공유 시트에서 바로 서버로 접수).
 * 2. 확장의 표시 이름(`CFBundleDisplayName`)을 `땅콩` 으로 바꾼다(타깃 이름은 그대로).
 * 3. 확장의 `CURRENT_PROJECT_VERSION` 을 앱 타깃과 같은 빌드 번호로 맞춘다.
 *    (TestFlight 는 앱과 확장의 CFBundleVersion 이 다르면 업로드를 반려한다.)
 * 4. 확장 Info.plist 에 `NSExtensionShareWantsFullScreenPresentation = true` 를 넣는다(2026-12-25).
 *    iOS 26 은 공유 확장을 호스트가 그린 전체 높이 시트에 "내용 높이만큼"만 잡아 주고, 시트 높이는
 *    확장 쪽에서 바꿀 수 없다. 전체 화면을 받아야 어두운 배경 + 키보드 높이의 하단 카드를 직접 그린다.
 *    (Apple Tech Talk "What's New in Sharing" 의 공유 확장 전용 키. Action 용 키와 이름이 다르다.)
 * 5. 다시 읽어 확인한다 — 커스텀 공유 화면·전체 화면 표시가 조용히 빠지는 일을 빌드 실패로 드러낸다.
 *
 * 실행 순서 주의
 * expo config plugin 의 **Xcode 프로젝트 모드**는 plugins 배열의 역순으로 실행된다.
 * `app.config.ts` 에서 이 플러그인을 `expo-share-intent` **보다 앞에** 두면, 공유 확장 타깃을
 * 만든 뒤 우리 코드가 마지막에 덮어쓴다. `plugins/ios-share/plugin.test.cjs` 가 그 순서를 고정한다.
 * (dangerous 모드는 반대 순서라 확장 폴더가 아직 없을 수 있어, 파일 작업도 여기서 한다.)
 */
const { withXcodeProject } = require('expo/config-plugins');
const { mkdir, readFile, readdir, writeFile } = require('node:fs/promises');
const { join } = require('node:path');

const DISPLAY_NAME = '땅콩';
const SWIFT_MARKER = 'TTANGKONG_SHARE_VIEW_CONTROLLER';
const INFO_PLIST = 'ShareExtension-Info.plist';

/** 확장 타깃의 모든 빌드 구성에서 CURRENT_PROJECT_VERSION 을 하나로 맞춘다. */
function syncExtensionBuildNumber(project, extensionName, version) {
  const value = String(version || '').trim();
  if (!value) return 0;
  const configs = project.pbxXCBuildConfigurationSection();
  let changed = 0;
  for (const key of Object.keys(configs)) {
    const settings = configs[key] && configs[key].buildSettings;
    if (!settings) continue;
    const product = String(settings.PRODUCT_NAME || '').replace(/"/g, '');
    if (product !== extensionName) continue;
    settings.CURRENT_PROJECT_VERSION = `"${value}"`;
    changed += 1;
  }
  return changed;
}

/** 확장 Info.plist(파싱한 객체)의 표시 이름만 바꾼다. */
function withDisplayName(plist, name = DISPLAY_NAME) {
  if (!plist || typeof plist !== 'object') return plist;
  plist.CFBundleDisplayName = name;
  return plist;
}

/**
 * 공유 확장을 전체 화면으로 띄우게 한다(2026-12-25).
 * 키는 Share 확장 전용이라 `NSExtension` → `NSExtensionAttributes` 아래에 둔다.
 * 기존 활성화 규칙·자바스크립트 전처리 설정은 건드리지 않는다.
 */
function withFullScreenSharePresentation(plist) {
  if (!plist || typeof plist !== 'object') return plist;
  if (!plist.NSExtension || typeof plist.NSExtension !== 'object') plist.NSExtension = {};
  const extension = plist.NSExtension;
  if (!extension.NSExtensionAttributes || typeof extension.NSExtensionAttributes !== 'object') {
    extension.NSExtensionAttributes = {};
  }
  extension.NSExtensionAttributes.NSExtensionShareWantsFullScreenPresentation = true;
  return plist;
}

async function findExtensionPlist(root, extensionName) {
  // expo-share-intent 는 `ios/<타깃>/ShareExtension-Info.plist` 에 만든다.
  const candidates = [join(root, extensionName, INFO_PLIST)];
  const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (entry.isDirectory() && entry.name.toLowerCase().includes('share')) {
      candidates.push(join(root, entry.name, INFO_PLIST));
    }
  }
  for (const file of candidates) {
    try {
      await readFile(file, 'utf8');
      return file;
    } catch {
      continue;
    }
  }
  return null;
}

module.exports = (config, { extensionName, appGroup, apiBaseUrl, displayName } = {}) => {
  const name = displayName || DISPLAY_NAME;
  const buildNumber = String((config.ios && config.ios.buildNumber) || '1');

  return withXcodeProject(config, async (mod) => {
    if (!extensionName) return mod;
    const root = mod.modRequest.platformProjectRoot;
    const origin = new URL(apiBaseUrl || 'https://pinmap-api.onrender.com');
    if (origin.protocol !== 'https:') throw new Error('iOS 공유 API는 HTTPS 주소가 필요해요.');

    // 1) 빌드 번호(앱과 같은 값)
    syncExtensionBuildNumber(mod.modResults, extensionName, buildNumber);

    // 2) 공유 화면 코드
    const source = await readFile(join(__dirname, 'ShareViewController.swift'), 'utf8');
    const target = join(root, extensionName, 'ShareViewController.swift');
    await mkdir(join(root, extensionName), { recursive: true });
    await writeFile(
      target,
      source.replace('__APP_GROUP__', appGroup || '').replace('__API_BASE_URL__', origin.origin),
    );

    // 3) 확장 표시 이름
    const plistPath = await findExtensionPlist(root, extensionName);
    // @expo/plist 는 CJS 기본 내보내기(default)에 parse/build 가 들어 있다(문자열 ↔ 객체).
    const plistLib = require('@expo/plist').default || require('@expo/plist');
    const readPlist = (xml) => plistLib.parse(xml);
    const writePlist = (file, value) => writeFile(file, plistLib.build(value), 'utf8');
    if (plistPath) {
      const plist = readPlist(await readFile(plistPath, 'utf8'));
      withDisplayName(plist, name);
      withFullScreenSharePresentation(plist);
      await writePlist(plistPath, plist);
    }

    // 4) 확인 — 덮어써졌다면 조용히 넘어가지 않고 빌드를 세운다.
    const written = await readFile(target, 'utf8');
    if (!written.includes(SWIFT_MARKER)) {
      throw new Error(
        `공유 확장 코드(${target})가 다른 플러그인에 덮어써졌어요. app.config.ts 에서 expo-share-intent 를 ` +
          'plugins/ios-share/withIosShare.cjs 뒤에 두세요.',
      );
    }
    if (plistPath) {
      const plist = readPlist(await readFile(plistPath, 'utf8'));
      if (plist.CFBundleDisplayName !== name) {
        throw new Error(`공유 확장 표시 이름이 ${name} 이 아니에요: ${plist.CFBundleDisplayName}`);
      }
      const attributes = plist.NSExtension && plist.NSExtension.NSExtensionAttributes;
      if (!attributes || attributes.NSExtensionShareWantsFullScreenPresentation !== true) {
        throw new Error('공유 확장이 전체 화면 표시(NSExtensionShareWantsFullScreenPresentation)를 잃었어요.');
      }
    }
    return mod;
  });
};

module.exports._test = {
  syncExtensionBuildNumber,
  withDisplayName,
  withFullScreenSharePresentation,
  DISPLAY_NAME,
  SWIFT_MARKER,
};
