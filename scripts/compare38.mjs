// Compare paired offline runs. The collector supplies only indices and flags.
import {auditPairs} from './score38.mjs';

export function compare38(before,after){
  if(![before,after].every(rows=>Array.isArray(rows)&&rows.length===38))
    throw Error('expected 38 paired rows');
  const lost=[],newlyBlank=[],mixed=[],unresolved=[],warnings=[],unsafe=[],unread=[];
  const booleanFields=['addressFilled','hasCoords','hasKey','auto','multiple_places','ai'];
  const seen=new Set();
  for(let i=0;i<38;i++){
    const n=i+1,a=before[i],b=after[i];
    for(const r of [a,b]){
      if(r?.n!==n||r.ai!==false||!booleanFields.every(k=>typeof r[k]==='boolean')||
        typeof r.inputHash!=='string'||!/^[a-f0-9]{64}$/.test(r.inputHash)||!Number.isInteger(r.length)||r.length<0||
        !Array.isArray(r.addressMatch)||!Array.isArray(r.needs_review))
        throw Error('invalid offline evidence at '+n);
    }
    if(a.inputHash!==b.inputHash||seen.has(a.inputHash))throw Error('different or repeated inputs at '+n);
    seen.add(a.inputHash);
    if(!a.length||!b.length){unread.push(n);continue}
    if(n<=28 && a.addressFilled && !b.addressFilled)newlyBlank.push(n);
    if(n<=28 && a.addressMatch.includes(0) && (!b.addressFilled||!b.addressMatch.includes(0)))
      lost.push(n);
    // The fixed offline set has five non-place controls. A false draft is
    // unsafe even when it never reached the save endpoint.
    if(n>=31&&n<=35&&(b.addressFilled||b.hasCoords||b.hasKey||b.auto))unsafe.push(n);
    if(n<36)continue;
    if(!b.addressFilled&&b.draftStreet?.length)throw Error('inconsistent address at '+n);
    const {crossed}=auditPairs(6,{draftNames:b.draftMatch,draftAddresses:b.draftStreet,
      candidateNames:b.candidates,heldAddresses:n===38?[5]:[]});
    if(!b.multiple_places)warnings.push(n);
    if(crossed===true)mixed.push(n);
    if(crossed===null&&b.addressFilled)unresolved.push(n);
    if(b.auto||b.hasCoords||b.hasKey||(!b.addressFilled&&!b.needs_review.includes('address')))
      unsafe.push(n);
  }
  return {lost,newlyBlank,mixed,unresolved,warnings,unsafe,unread};
}
