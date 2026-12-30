'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const plugin = require('./withAnalysisBackground.cjs');
const { register, manifest, packageName } = plugin._test;
const config = { android: { package: 'com.seowoo.pinmap' } };
test('Kotlin package registration twice is idempotent, preserves existing apply', () => {
  const source = 'val packages = PackageList(this).packages.apply { add(OtherPackage()) }';
  const result = register(source, packageName(config), 'kt');
  assert.equal(register(result, packageName(config), 'kt'), result);
  assert.equal(result.match(/AnalysisBackgroundPackage/g).length, 1);
  assert.match(result, /add\(OtherPackage\(\)\)/);
});
test('Java package registration twice is idempotent', () => {
  const source = 'List<ReactPackage> packages = new PackageList(this).getPackages();';
  const result = register(source, 'org.example.changed', 'java');
  assert.equal(register(result, 'org.example.changed', 'java'), result);
  assert.match(result, /packages.add\(new org.example.changed.analysisbackground.AnalysisBackgroundPackage\(\)\)/);
});
test('manifest adds only two permissions, one private dataSync service', () => {
  const m = { manifest: { application: [{ service: [{ $: { 'android:name': '.OtherService' } }] }] } };
  manifest(config, m); const once = JSON.stringify(m); manifest(config, m);
  assert.equal(JSON.stringify(m), once);
  assert.equal(m.manifest['uses-permission'].length, 2);
  const service = m.manifest.application[0].service[1].$;
  assert.equal(service['android:exported'], 'false');
  assert.equal(service['android:foregroundServiceType'], 'dataSync');
  assert.equal(service['android:stopWithTask'], 'false');
  assert.doesNotMatch(JSON.stringify(m), /LOCATION|WAKE_LOCK|POST_NOTIFICATIONS|android:process/);
});
test('fail closed on unsupported application and invalid package', () => {
  assert.throws(() => register('unknown', 'org.example.app', 'kt'));
  assert.throws(() => packageName({ android: { package: '../invalid' } }));
});
test('actual dangerous mod writes three dynamically packaged templates idempotently in isolated fixture', async () => {
  const output = path.join(__dirname, '.offline-fixture');
  try {
    const cfg = plugin({ android: { package: 'org.example.changed' } });
    const mod = { ...cfg, modRequest: { platformProjectRoot: output } };
    await cfg.mods.android.dangerous(mod);
    const target = path.join(output, 'app/src/main/java/org/example/changed/analysisbackground');
    const first = await Promise.all(plugin._test.FILES.map(f => fs.readFile(path.join(target, f), 'utf8')));
    await cfg.mods.android.dangerous(mod);
    const second = await Promise.all(plugin._test.FILES.map(f => fs.readFile(path.join(target, f), 'utf8')));
    assert.deepEqual(first, second);
    for (const text of first) { assert.match(text, /^package org.example.changed.analysisbackground/); assert.doesNotMatch(text, /__APP_PACKAGE__/); }
    const service = first[2];
    assert.doesNotMatch(service, /\/save|\/api\/places|START_STICKY|WakeLock|Log\./);
    assert.match(service, /START_NOT_STICKY/);
    assert.match(service, /idempotency_key/);
    assert.match(first[0], /getLaunchIntentForPackage[\s\S]*putExtra\(REVIEW_EXTRA, remoteId\)[\s\S]*addCategory\("pinmap.analysis.result." \+ remoteId\)/);
    assert.match(first[0], /intent.action = Intent.ACTION_VIEW[\s\S]*\.authority\("analysis"\)\.appendPath\(remoteId\)/);
    assert.match(first[0], /onNewIntent\(intent: Intent\)\s*\{\s*captureReview\(intent\)\s*captureShareOrigin\(intent\)/);
    assert.match(first[0], /returnAfterShare[\s\S]*Intent.EXTRA_TEXT[\s\S]*shareOrigin = null\s*promise.resolve\(activity.moveTaskToBack\(true\)\)/);
    assert.match(first[0], /takeReviewId[\s\S]*pendingReview.getAndSet\(null\)/);
    assert.match(first[0], /foreground && visible == localId/);
  } finally { await fs.rm(output, { recursive: true, force: true }); }
});
test('cancellation generations guard late starts, HTTP completions and notification; activity destroy is visibility only', async () => {
  const module = await fs.readFile(path.join(__dirname, 'AnalysisBackgroundModule.kt'), 'utf8');
  const service = await fs.readFile(path.join(__dirname, 'AnalysisBackgroundService.kt'), 'utf8');
  assert.match(module, /job.ownerGeneration == ownerGeneration/);
  assert.match(module, /generations\[job.localId\] == job.generation/);
  assert.match(module, /advanceLocked\(localId\)[\s\S]*jobs.remove\(localId\)/);
  assert.match(module, /if \(AnalysisState.servicePending\) return promise.resolve\(true\)[\s\S]*context.startForegroundService\(intent\)/);
  assert.doesNotMatch(module, /context\.stopService\(/);
  assert.match(service, /onStartCommand[\s\S]*currentLocked\(it\)/);
  assert.match(service, /val code = connection.responseCode\s+if \(!active\(job\)\)/);
  assert.match(service, /if \(!active\(job\)\) throw IOException\("Canceled"\)\s+return JSONObject/);
  assert.match(module, /onHostDestroy\(\) \{ shareOrigin = null; synchronized\(AnalysisState.lock\) \{ AnalysisState.foreground = false \} \}/);
  assert.doesNotMatch(service, /getStringExtra|putExtra/);
});
test('delivery failure rejects, worker retries, owner change clears only native analysis result tags', async () => {
  const module = await fs.readFile(path.join(__dirname, 'AnalysisBackgroundModule.kt'), 'utf8');
  const service = await fs.readFile(path.join(__dirname, 'AnalysisBackgroundService.kt'), 'utf8');
  assert.match(module, /promise.reject\("E_ANALYSIS_RESULT"/);
  assert.match(module, /throw IllegalStateException\("analysis_result_storage_failed"\)/);
  assert.match(module, /throw IllegalStateException\("analysis_result_schedule_failed"\)/);
  assert.match(module, /activeNotifications/);
  assert.match(module, /startsWith\("analysis:"\)/);
  assert.doesNotMatch(module, /cancelAll\(/);
  assert.match(service, /catch \(_:\s*Exception\) \{ retry\(job\) \}/);
});
test('retry generation waits for minAttempts without calling retry endpoint', async () => {
  const module = await fs.readFile(path.join(__dirname, 'AnalysisBackgroundModule.kt'), 'utf8');
  const service = await fs.readFile(path.join(__dirname, 'AnalysisBackgroundService.kt'), 'utf8');
  assert.ok(module.includes('old.minAttempts = maxOf(old.minAttempts, minAttempts)'), 'existing job must advance minimum attempt');
  assert.ok(service.includes('!saved && server != "canceled" && attempts < job.minAttempts'), 'old terminal attempt must wait; saved/canceled may quietly finish');
  assert.doesNotMatch(service, /\/retry/);
});

require('node:test')('result intent resolves launcher when application ID differs from namespace', () => {
  const source = require('node:fs').readFileSync(require('node:path').join(__dirname, 'AnalysisBackgroundModule.kt'), 'utf8');
  require('node:assert/strict').match(source, /getLaunchIntentForPackage\(context\.packageName\)/);
  require('node:assert/strict').doesNotMatch(source, /context\.packageName \+ "\.MainActivity"/);
});

test('확인 필요(succeeded·저장 안 됨) 결과는 Android 결과 알림을 띄우지 않는다', async () => {
  const service = await fs.readFile(path.join(__dirname, 'AnalysisBackgroundService.kt'), 'utf8');
  assert.match(service, /val quiet = status == "succeeded"/);
  assert.match(service, /server == "canceled" \|\| quiet\)/);
  assert.doesNotMatch(service, /장소 후보를 찾았어요/);
  assert.doesNotMatch(service, /가게명과 위치를 확인한 뒤 저장해 주세요/);
});
