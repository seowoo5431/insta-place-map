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
test('map setting reaches native plugin and JS together without hardcoded keys',()=>{const c=load({EXPO_PUBLIC_GOOGLE_MAPS_API_KEY:'test-placeholder-not-a-real-key'});assert.equal(c.extra.googleMapsApiKey,'test-placeholder-not-a-real-key');const p=c.plugins.find(p=>Array.isArray(p)&&p[0]==='react-native-maps');assert.equal(p[1].androidGoogleMapsApiKey,c.extra.googleMapsApiKey);assert.equal(load().extra.googleMapsApiKey,undefined);});
