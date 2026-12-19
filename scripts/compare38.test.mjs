import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compare38} from './compare38.mjs';

const fixture=()=>Array.from({length:38},(_,i)=>({
  n:i+1,inputHash:(i+1).toString(16).padStart(64,'0'),ai:false,length:50,
  auto:false,hasCoords:false,hasKey:false,multiple_places:i>=35,
  addressFilled:i<30||i>=35,addressMatch:i<30||i>=35?[0]:[],needs_review:[],draftMatch:[1],draftStreet:[1],candidates:[]
}));
test('matched inputs distinguish empty regressions, changed addresses and crossed pairs',()=>{
  const a=fixture(),b=fixture();
  Object.assign(b[3],{addressFilled:false,addressMatch:[]});
  b[26].addressMatch=[];
  b[35].draftStreet=[3];
  b[36].draftMatch=[3];
  b[37].draftMatch=[5];
  assert.deepEqual(compare38(a,b),{lost:[4,27],newlyBlank:[4],mixed:[36,37],
    unresolved:[38],warnings:[],unsafe:[],unread:[]});
});
test('blank multi drafts require no residual bindings and explicit address review',()=>{
  const a=fixture(),b=fixture();
  for(const r of b.slice(35))Object.assign(r,{addressFilled:false,draftStreet:[],addressMatch:[],needs_review:['address']});
  b[35].hasKey=true;
  b[36].hasCoords=true;
  b[37].needs_review=[];
  assert.deepEqual(compare38(a,b).unsafe,[36,37,38]);
  b[35].hasKey=false;
  assert.deepEqual(compare38(a,b).unsafe,[37,38]);
});
test('missing, swapped, online or changed inputs cannot establish a clean comparison',()=>{
  for(const change of [b=>b.pop(),b=>b.reverse(),b=>b[0].ai=true,b=>b[3].inputHash='f'.repeat(64)]){
    const b=fixture();
    change(b);
    assert.throws(()=>compare38(fixture(),b));
  }
  const b=fixture();
  b[1].inputHash=b[0].inputHash;
  assert.throws(()=>compare38(b,b));
  b[1].inputHash=fixture()[1].inputHash;
  b[3].length=0;
  assert.deepEqual(compare38(fixture(),b).unread,[4]);
});

test('non-place controls flag false drafts and automatic matches without counting overseas cases',()=>{
  const a=fixture(),b=fixture();
  b[29].hasCoords=true;
  b[30].addressFilled=true;
  b[31].hasCoords=true;
  b[32].auto=true;
  b[33].hasKey=true;
  Object.assign(b[34],{addressFilled:true,hasCoords:true,hasKey:true,auto:true});
  assert.deepEqual(compare38(a,b).unsafe,[31,32,33,34,35]);
  assert.deepEqual(compare38(b,a).unsafe,[]);
});
test('a filled address does not justify a single pin or binding for a multi-place draft',()=>{
  const a=fixture(),b=fixture();
  b[35].hasCoords=true;
  b[36].hasKey=true;
  b[37].hasCoords=true;
  assert.deepEqual(compare38(a,b).unsafe,[36,37,38]);
});
test('hash evidence must be a string even when both rows reference the same array',()=>{
  const a=fixture();
  a[0].inputHash=[a[0].inputHash];
  assert.throws(()=>compare38(a,a),/invalid offline evidence/);
});
