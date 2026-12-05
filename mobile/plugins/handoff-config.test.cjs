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
