import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compare38} from './compare38.mjs';

const fixture=()=>Array.from({length:38},(_,i)=>({
  n:i+1,inputHash:(i+1).toString(16).padStart(64,'0'),ai:false,length:50,
  auto:false,hasCoords:false,hasKey:false,multiple_places:i>=35,
  addressFilled:true,addressMatch:[0],needs_review:[],draftMatch:[1],draftStreet:[1],candidates:[]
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
