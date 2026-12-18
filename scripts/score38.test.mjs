import {test} from 'node:test';
import assert from 'node:assert/strict';
import {inspectCase} from './score38.mjs';
const identity={mode:'identity',key:'test:1',lat:37,lng:127};
test('identity and address presence are separate',()=>{
  assert.deepEqual(inspectCase(identity,{draft:{provider_place_id:'test:1'}}),
    {identity:'match',addressFilled:false});
  assert.equal(inspectCase(identity,{draft:{address:'A'}}).identity,'unknown');
  assert.equal(inspectCase(identity,{draft:{provider_place_id:'test:2'}}).identity,'mismatch');
});
test('only exact coordinates can substitute for the key',()=>{
  const draft={lat:37,lng:127,coord_accuracy:'approx'};
  assert.equal(inspectCase(identity,{draft}).identity,'unknown');
  draft.coord_accuracy='exact';
  assert.equal(inspectCase(identity,{draft}).identity,'match');
});
test('warnings distinguish false, missing, and raw review fields',()=>{
  assert.deepEqual(inspectCase({mode:'warnings'},{signals:{multiple_places:false},needs_review:['name']}),
    {multiple_places:false,multiple_addresses:null,needs_review:['name']});
});
test('missing data and unconfirmed coordinates cannot pass overseas safety',()=>{
  const rule={mode:'overseas'};
  const draft={address:null,lat:null,lng:null};
  assert.equal(inspectCase(rule,{}).safe,null);
  assert.equal(inspectCase(rule,{draft}).safe,null);
  assert.equal(inspectCase(rule,{draft,needs_review:['coords']}).safe,true);
  assert.equal(inspectCase(rule,{draft:{...draft,lat:37},needs_review:['coords']}).safe,null);
});
test('cleared fields do not mask a stale place binding or automatic match',()=>{
  const rule={mode:'overseas'};
  const draft={address:null,lat:null,lng:null};
  const row={draft,needs_review:['address']};
  for (const extra of [{provider_place_id:'test:1'},{canonical_place_key:'test:1'},{coord_accuracy:'exact'}])
    assert.equal(inspectCase(rule,{...row,draft:{...draft,...extra}}).safe,null);
  assert.equal(inspectCase(rule,{...row,signals:{auto_save_match:true}}).safe,null);
  assert.equal(inspectCase(rule,{...row,signals:{auto_save_match:false}}).safe,true);
});
