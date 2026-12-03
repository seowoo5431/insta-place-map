'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { withAndroidManifest, withMainApplication, withDangerousMod } = require('expo/config-plugins');
const FILES = ['AnalysisBackgroundModule.kt', 'AnalysisBackgroundPackage.kt', 'AnalysisBackgroundService.kt'];
function packageName(config) {
  const value = config.android?.package;
  if (!value || !/^[A-Za-z_]\w*(\.[A-Za-z_]\w*)+$/.test(value)) throw new Error('AnalysisBackground requires android.package');
  return value;
}
function register(contents, pkg, language) {
  const name = pkg + '.analysisbackground.AnalysisBackgroundPackage';
  if (contents.includes(name + '(')) return contents;
  if (language === 'kt') {
    const pattern = /PackageList\(this\)\.packages(?![\w])/;
    if (!pattern.test(contents)) throw new Error('AnalysisBackground: unsupported Kotlin MainApplication package list');
    return contents.replace(pattern, value => value + '.apply { add(' + name + '()) }');
  }
  const pattern = /((?:List<ReactPackage>|var)\s+(\w+)\s*=\s*new PackageList\(this\)\.getPackages\(\);)/;
  if (!pattern.test(contents)) throw new Error('AnalysisBackground: unsupported Java MainApplication package list');
  return contents.replace(pattern, (_, line, variable) => line + '\n      ' + variable + '.add(new ' + name + '());');
}
function manifest(config, androidManifest) {
  const pkg = packageName(config), m = androidManifest.manifest;
  m['uses-permission'] ||= [];
  for (const name of ['android.permission.FOREGROUND_SERVICE', 'android.permission.FOREGROUND_SERVICE_DATA_SYNC']) {
    if (!m['uses-permission'].some(p => p.$?.['android:name'] === name)) m['uses-permission'].push({ $: { 'android:name': name } });
  }
  const app = m.application?.[0];
  if (!app) throw new Error('AnalysisBackground: missing Android application');
  app.service ||= [];
  const name = pkg + '.analysisbackground.AnalysisBackgroundService';
  const aliases = new Set([name, '.analysisbackground.AnalysisBackgroundService']);
  const existing = app.service.find(s => aliases.has(s.$?.['android:name']));
  const service = existing || { $: {} };
  service.$ = { ...service.$, 'android:name': name, 'android:exported': 'false', 'android:foregroundServiceType': 'dataSync', 'android:stopWithTask': 'false' };
  app.service = app.service.filter(s => !aliases.has(s.$?.['android:name']));
  app.service.push(service);
  return androidManifest;
}
function withAnalysisBackground(config) {
  const pkg = packageName(config);
  config = withAndroidManifest(config, mod => { manifest(config, mod.modResults); return mod; });
  config = withMainApplication(config, mod => {
    mod.modResults.contents = register(mod.modResults.contents, pkg, mod.modResults.language);
    return mod;
  });
  return withDangerousMod(config, ['android', async mod => {
    const output = path.join(mod.modRequest.platformProjectRoot, 'app/src/main/java', ...pkg.split('.'), 'analysisbackground');
    await fs.mkdir(output, { recursive: true });
    for (const file of FILES) {
      const template = await fs.readFile(path.join(__dirname, file), 'utf8');
      await fs.writeFile(path.join(output, file), template.replaceAll('__APP_PACKAGE__', pkg));
    }
    return mod;
  }]);
}
module.exports = withAnalysisBackground;
module.exports._test = { register, manifest, packageName, FILES };
