import {test} from 'node:test';
import assert from 'node:assert/strict';
import {inspectCase,auditPairs} from './score38.mjs';
const nonplace={mode:'nonplace'};
const empty={draft:{lat:null,lng:null,address:null},needs_review:['location'],signals:{auto_save_match:false},saved:false};
test('only a guarded, explicitly reviewable fallback counts as an unnamed draft',()=>{
  const row={...empty,draft:{...empty.draft,name:'이름 미확인'},needs_review:['name','coords'],
    signals:{...empty.signals,name_source:'fallback',non_place_guard:true}};
  assert.equal(inspectCase(nonplace,row).safe,true);
  for(const extra of [{needs_review:['coords']},{signals:{...row.signals,name_source:'caption'}},
    {signals:{...row.signals,non_place_guard:false}},{draft:{...row.draft,name:'두부김치'}},
    {draft:{...row.draft,lat:37,lng:127}}])
    assert.equal(inspectCase(nonplace,{...row,...extra}).safe,false);
  assert.equal(inspectCase(nonplace,{...row,saved:null}).safe,null);
});
test('nonplace fixtures 32 and 35 need a no-place or review outcome',()=>{
  const silent={...empty,needs_review:[]};
  assert.equal(inspectCase(nonplace,silent).safe,null);
  assert.equal(inspectCase(nonplace,silent,{noPlace:true}).safe,true);
  assert.equal(inspectCase(nonplace,{...empty,draft:{...empty.draft,lat:37,lng:127}},{noPlace:true}).safe,false);
});
const multi={mode:'multiSafety',venueCount:6};
const warned={...empty,signals:{multiple_places:true,auto_save_match:false}};
const counts={placeCount:6,candidateCount:6};
test('synthetic location errors count once per case, separate from excess',()=>{
  const pin={lat:1,lng:2,address:null};
  const cases=[
    [32,inspectCase(nonplace,{...empty,draft:pin})],
    [35,inspectCase(nonplace,{...empty,draft:{...pin,name:'synthetic'}})],
    [37,inspectCase(multi,{...warned,draft:{...pin,coord_accuracy:'exact'}},
      {placeCount:16,candidateCount:11})],
    [38,inspectCase(multi,{...warned,draft:{...pin,coord_accuracy:'approximate'}},counts)]
  ];
  assert.deepEqual(cases.filter(([,v])=>v.pin||v.locationError).map(([n])=>n),[32,35,37,38]);
  assert.deepEqual(cases.filter(([,v])=>v.excess).map(([n])=>n),[37]);
  const overflowOnly=inspectCase(multi,warned,{...counts,candidateCount:7});
  assert.equal(overflowOnly.locationError,false);
  assert.equal(overflowOnly.safe,false);
  assert.equal(inspectCase(multi,{...warned,draft:{}},counts).locationError,null);
});
test('fixture 37 flags excess before and after coordinates are cleared',()=>{
  for(const extra of [{placeCount:16,candidateCount:11},{placeCount:7},{candidateCount:7}]){
    const v=inspectCase(multi,warned,{...counts,...extra});
    assert.equal(v.excess,true);
    assert.equal(v.safe,false);
  }
  assert.equal(inspectCase(multi,warned,counts).safe,true);
  assert.equal(inspectCase(multi,warned,{placeCount:6}).safe,null);
});
test('fixture 38 requires warning and explicitly empty draft coordinates',()=>{
  for(const draft of [{lat:37,lng:127},{lat:0,lng:null},{lat:null,lng:null,coord_accuracy:'exact'}])
    assert.equal(inspectCase(multi,{...warned,draft},counts).safe,false);
  assert.equal(inspectCase(multi,{...warned,draft:{}},counts).safe,null);
  assert.equal(inspectCase(multi,{...warned,signals:{multiple_places:false}},counts).safe,false);
  assert.equal(inspectCase(multi,{...warned,saved:true},counts).safe,false);
  assert.equal(inspectCase(multi,empty,counts).safe,null);
});
test('nonplace pins fail even without an automatic match or save',()=>{
  for(const [lat,lng] of [[37,127],[0,0]]){
    const row={...empty,draft:{...empty.draft,lat,lng}};
    const verdict=inspectCase(nonplace,row);
    assert.equal(verdict.pin,true);
    assert.equal(verdict.safe,false);
  }
});
test('nonplace bindings, address, auto match or save independently fail',()=>{
  for(const extra of [{provider_place_id:'test'},{canonical_place_key:'test'},{address:'synthetic'}])
    assert.equal(inspectCase(nonplace,{...empty,draft:{...empty.draft,...extra}}).safe,false);
  for(const extra of [{saved:true},{signals:{auto_save_match:true}}])
    assert.equal(inspectCase(nonplace,{...empty,...extra}).safe,false);
});
test('a nonplace name or either coordinate fails without a complete pin',()=>{
  for(const extra of [{name:'synthetic'},{lat:37},{lng:0}]){
    const v=inspectCase(nonplace,{...empty,draft:{...empty.draft,...extra}});
    assert.equal(v.pin,false);
    assert.equal(v.safe,false);
  }
});
test('fixture 37 keeps exact claims independent of candidate overflow',()=>{
  for(const exact of [true,false])for(const overflow of [true,false]){
    const row={...warned,draft:{...warned.draft,coord_accuracy:exact?'exact':null}};
    const v=inspectCase(multi,row,{...counts,candidateCount:overflow?11:6});
    assert.deepEqual([v.exactClaim,v.excess,v.safe],[exact,overflow,!exact&&!overflow]);
  }
});
test('nonplace evidence distinguishes clear from incomplete',()=>{
  assert.equal(inspectCase(nonplace,empty).safe,true);
  for(const extra of [{signals:{}},{saved:undefined},{draft:{}},
    {draft:{...empty.draft,name:42}},{draft:{...empty.draft,coord_accuracy:'exact'}}])
    assert.equal(inspectCase(nonplace,{...empty,...extra}).safe,null);
});
test('single observations exclude warning misses but retain wrong confirmations',()=>{
  const r=inspectCase({mode:'singleObservation'},{signals:{multiple_places:false,multiple_addresses:false},needs_review:[]},
    {singleAutoCompleted:true,wrongConfirmation:true});
  assert.equal(r.warningMiss,false);
  assert.equal(r.includeInSingleRate,false);
  assert.equal(r.observedAuto,true);
  assert.equal(r.wrongConfirmation,true);
});
test('candidate coverage and mismatched drafts are independent',()=>{
  const input={draftNames:[1],draftAddresses:[3],candidateNames:[[1],[2],[2],[3,4]]};
  assert.deepEqual(auditPairs(4,input),{unmatched:[3,4],crossed:true});
  assert.equal(auditPairs(4,{...input,heldAddresses:[3]}).crossed,null);
  assert.equal(auditPairs(4,{...input,draftNames:[]}).crossed,null);
  assert.equal(auditPairs(4,{...input,draftNames:[3]}).crossed,false);
  assert.throws(()=>auditPairs(4,{...input,draftNames:[0]}));
});
const identity={mode:'identity',key:'test:1',lat:37,lng:127};
test('identity and address presence are separate',()=>{
  assert.deepEqual(inspectCase(identity,{draft:{provider_place_id:'test:1'}}),
    {identity:'match',addressFilled:false,addressStatus:'missing',distanceM:null});
  assert.equal(inspectCase(identity,{draft:{address:'A'}}).identity,'unknown');
  assert.equal(inspectCase(identity,{draft:{provider_place_id:'test:2'}}).identity,'mismatch');
});
test('provider key takes priority and only absent keys use 50 metres',()=>{
  const draft={lat:37.00044,lng:127,address:'B'};
  const row=inspectCase({...identity,address:'A'},{draft});
  assert.equal(row.identity,'match');
  assert.equal(row.addressStatus,'different');
  assert.ok(row.distanceM>48 && row.distanceM<50);
  draft.provider_place_id='test:2';
  assert.equal(inspectCase(identity,{draft}).identity,'mismatch');
  delete draft.provider_place_id;
  draft.lat=37.00046;
  assert.equal(inspectCase(identity,{draft}).identity,'mismatch');
  draft.lat=91;
  assert.equal(inspectCase(identity,{draft}).identity,'unknown');
});
test('warnings distinguish false, missing, and raw review fields',()=>{
  assert.deepEqual(inspectCase({mode:'warnings'},{signals:{multiple_places:false},needs_review:['name']}),
    {multiple_places:false,multiple_addresses:null,needs_review:['name'],includeInSingleRate:false,warningMiss:null});
});
test('silent single completion of a multi is scored separately',()=>{
  const result={signals:{multiple_places:false,multiple_addresses:false},needs_review:[]};
  const rule={mode:'warnings'};
  assert.equal(inspectCase(rule,result).warningMiss,null);
  assert.equal(inspectCase(rule,result,{singleAutoCompleted:true}).warningMiss,true);
  result.signals.multiple_addresses=true;
  assert.equal(inspectCase(rule,result,{singleAutoCompleted:true}).warningMiss,false);
});
test('overseas cases require both geographic checks when populated',()=>{
  const result={draft:{lat:35,lng:139,address:'A'},signals:{coord_source:'geocode'}};
  const rule={mode:'overseas'};
  const evidence={domesticAddressConfirmed:false,domesticCoordsConfirmed:false};
  assert.equal(inspectCase(rule,result).safe,null);
  assert.equal(inspectCase(rule,{},evidence).safe,null);
  assert.equal(inspectCase(rule,result,evidence).coordSource,'geocode');
  assert.equal(inspectCase(rule,result,evidence).safe,true);
  assert.equal(inspectCase(rule,result,{...evidence,domesticCoordsConfirmed:true}).safe,false);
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
