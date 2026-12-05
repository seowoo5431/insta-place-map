import test from 'node:test';
import assert from 'node:assert/strict';
import { AnalysisBackgroundCoordinator, type AnalysisBackgroundRuntime } from './analysisBackgroundCore';
import { parseSharedIntent } from '../utils/shareInput';
import type { AnalysisReview } from './analysisQueue';

function review(patch: Partial<AnalysisReview> = {}): AnalysisReview {
  return { id:'local-1', key:'url:fixture', remoteId:null, payload:parseSharedIntent({text:'성수동 어니언'}), status:'queued', result:null, message:null, createdAt:1, updatedAt:1, attempts:0, canceledLocally:false, savedPlaceId:null, savedPlace:null, folderId:null, notificationKey:null, ...patch };
}
function fixture() {
  const tracks: Parameters<AnalysisBackgroundRuntime['trackJob']>[0][]=[];
  const contexts: unknown[][]=[]; const cancels:string[]=[]; const deliveries:Parameters<AnalysisBackgroundRuntime['deliverResult']>[0][]=[];
  const runtime:AnalysisBackgroundRuntime={setContext(...args){contexts.push(args);},async trackJob(input){tracks.push(input);return true;},cancelJob(id){cancels.push(id);},async deliverResult(input){deliveries.push(input);return true;}};
  const api={baseUrl:'http://127.0.0.1:8767',getAccessToken:()=> 'synthetic-test-token-not-a-credential'};
  const bridge=new AnalysisBackgroundCoordinator(runtime,api,'owner-1');
  return {bridge,runtime,api,tracks,contexts,cancels,deliveries};
}
test('starts native tracking from a persisted receipt before remote acknowledgement',async()=>{
  const f=fixture();f.bridge.setContext(true,'local-1',true);
  assert.equal(await f.bridge.track(review()),true);assert.equal(f.tracks.length,1);
  assert.equal(f.tracks[0]?.localId,'local-1');assert.equal(f.tracks[0]?.remoteId,null);assert.equal(f.tracks[0]?.ownerKey,'owner-1');
  assert.deepEqual(f.contexts[0],['owner-1','local-1',true]);
});
test('duplicate local callbacks do not start duplicate services and remote receipt updates track',async()=>{
  const f=fixture();f.bridge.setContext(true,null,true);const job=review();
  await f.bridge.track(job);await f.bridge.track(job);assert.equal(f.tracks.length,1);
  await f.bridge.track({...job,remoteId:'remote-1',attempts:1,status:'extracting'});assert.equal(f.tracks.length,2);
});
test('terminal sync stops polling without canceling the server job',async()=>{
  const f=fixture();f.bridge.setContext(true,null,true);await f.bridge.track(review());
  f.bridge.syncJobs([review({status:'ready',remoteId:'remote-1'})]);assert.deepEqual(f.cancels,['local-1']);
});
test('explicit cancel is forwarded even before native tracking acknowledgement',()=>{
  const f=fixture();f.bridge.setContext(true,null,true);f.bridge.cancelJob('local-1');assert.deepEqual(f.cancels,['local-1']);
});
test('saved, canceled, empty and unauthorized jobs never begin native work',async()=>{
  const f=fixture();f.bridge.setContext(true,null,true);
  for(const job of [review({status:'saved',savedPlaceId:'place-1'}),review({canceledLocally:true}),review({payload:parseSharedIntent({})})])assert.equal(await f.bridge.track(job),false);
  f.bridge.setContext(false,null,false);assert.equal(await f.bridge.track(review()),false);assert.equal(f.tracks.length,0);assert.deepEqual(f.contexts.at(-1),[null,null,false]);
});
test('missing token never enters a native service intent',async()=>{
  const f=fixture();const bridge=new AnalysisBackgroundCoordinator(f.runtime,{...f.api,getAccessToken:()=>null},'owner-1');bridge.setContext(true,null,true);
  assert.equal(await bridge.track(review()),false);assert.equal(f.tracks.length,0);
});
test('old development APK has a null delivery result for explicit JS fallback',async()=>{
  const f=fixture();const bridge=new AnalysisBackgroundCoordinator(null,f.api,'owner-1');bridge.setContext(true,null,true);
  assert.equal(bridge.available,false);assert.equal(await bridge.track(review()),false);assert.equal(await bridge.deliverResult(review({status:'ready',remoteId:'remote-1'}),'title','body'),null);
});
test('native worker and JS result callback share the same native notification claim',async()=>{
  const f=fixture();f.bridge.setContext(true,null,false);
  assert.equal(await f.bridge.deliverResult(review({status:'needs_caption',remoteId:'remote-1',attempts:2}),'title','body'),true);
  assert.deepEqual(f.deliveries[0],{ownerKey:'owner-1',localId:'local-1',remoteId:'remote-1',attempts:2,status:'needs_caption',title:'title',body:'body'});
});
test('saved or signed-out results do not fall back to leaking a stale notification',async()=>{
  const f=fixture();f.bridge.setContext(true,null,true);
  assert.equal(await f.bridge.deliverResult(review({status:'saved',savedPlaceId:'place-1',remoteId:'remote-1'}),'title','body'),false);
  f.bridge.setContext(false,null,false);assert.equal(await f.bridge.deliverResult(review({status:'ready',remoteId:'remote-1'}),'title','body'),false);assert.equal(f.deliveries.length,0);
});
test('failed native start can be retried without changing or deleting the receipt',async()=>{
  const f=fixture();let count=0;f.runtime.trackJob=async input=>{f.tracks.push(input);if(++count===1)throw new Error('fixture start rejected');return true;};
  f.bridge.setContext(true,null,true);const job=review();assert.equal(await f.bridge.track(job),false);assert.equal(await f.bridge.track(job),true);assert.equal(job.status,'queued');assert.equal(f.tracks.length,2);
});

test('retry tracking waits for a newer attempt rather than replaying the old terminal result',async()=>{
  const f=fixture();f.bridge.setContext(true,null,true);await f.bridge.track(review({remoteId:'remote-1',attempts:1,status:'queued'}));
  assert.equal(f.tracks[0]?.minAttempts,2);
});
test('native ready and error statuses are canonical and posting failures never use another emitter',async()=>{
  const f=fixture();f.bridge.setContext(true,null,false);
  await f.bridge.deliverResult(review({status:'ready',remoteId:'remote-1'}),'title','body');
  await f.bridge.deliverResult(review({status:'error',remoteId:'remote-1'}),'title','body');
  assert.deepEqual(f.deliveries.map(x=>x.status),['succeeded','failed']);
  f.runtime.deliverResult=async()=>{throw new Error('synthetic scheduling failure');};
  await assert.rejects(f.bridge.deliverResult(review({status:'ready',remoteId:'remote-1'}),'title','body'),/synthetic scheduling failure/);
});

test('a late queued snapshot and result callback cannot revive an explicitly canceled receipt',async()=>{
  const f=fixture();f.bridge.setContext(true,null,true);const job=review();await f.bridge.track(job);
  f.bridge.cancelJob(job.id);f.bridge.syncJobs([job]);await Promise.resolve();
  assert.equal(f.tracks.length,1);
  assert.equal(await f.bridge.deliverResult({...job,status:'ready',remoteId:'remote-1'},'title','body'),false);
  f.bridge.allowRetry(job.id);await f.bridge.track(job);assert.equal(f.tracks.length,2);
});
