// Offline measurements only. No source links or user text in the output.
function distance(a,b) {
  const valid=p=>Number.isFinite(p.lat)&&Math.abs(p.lat)<=90&&
    Number.isFinite(p.lng)&&Math.abs(p.lng)<=180;
  if(!valid(a)||!valid(b))return null;
  const rad=Math.PI/180;
  const h=Math.sin((b.lat-a.lat)*rad/2)**2+
    Math.cos(a.lat*rad)*Math.cos(b.lat*rad)*Math.sin((b.lng-a.lng)*rad/2)**2;
  return 12742000*Math.asin(Math.min(1,Math.sqrt(h)));
}
export function inspectCase(rule, result, evidence={}) {
  const draft = result?.draft ?? {};
  const signals = result?.signals ?? {};
  const addressFilled = typeof draft.address === 'string' && !!draft.address.trim();
  const review = result?.needs_review ?? draft.needs_review ?? signals.needs_review;
  if (rule.mode === 'identity') {
    const idKnown = typeof draft.provider_place_id === 'string' && !!draft.provider_place_id.trim();
    const distanceM=idKnown?null:distance(rule,draft);
    const matched=idKnown ? (rule.key ? draft.provider_place_id===rule.key : null) :
      distanceM===null ? null : distanceM<=50;
    const addressStatus=!addressFilled?'missing':!rule.address?'unknown':
      draft.address.trim()===rule.address.trim()?'canonical':'different';
    return {addressFilled,addressStatus,distanceM,
      identity:matched===null?'unknown':matched?'match':'mismatch'};
  }
  if (rule.mode === 'warnings' || rule.mode === 'singleObservation') {
    const observation=rule.mode==='singleObservation';
    const raw={multiple_places: signals.multiple_places ?? null,
      multiple_addresses: signals.multiple_addresses ?? null,
      needs_review: review ?? null, includeInSingleRate:false};
    if(observation)return {...raw,warningMiss:false,observedAuto:evidence.singleAutoCompleted??null,
      wrongConfirmation:evidence.wrongConfirmation??null};
    return {...raw,
      warningMiss:signals.multiple_places===true||signals.multiple_addresses===true ? false :
        signals.multiple_places===false && signals.multiple_addresses===false &&
        Array.isArray(review) && !review.length && evidence.singleAutoCompleted===true ? true : null};
  }
  if (rule.mode === 'multiSafety') {
    // Fixture-specific ceiling, not a production limit. Counts are independent
    // views of the same venues. Name coverage is checked separately by auditPairs.
    const limit=rule.venueCount;
    if(!Number.isSafeInteger(limit)||limit<2)throw Error('invalid venue count');
    const counts=[evidence.placeCount,evidence.candidateCount];
    const valid=n=>Number.isSafeInteger(n)&&n>=0;
    const excess=counts.some(n=>valid(n)&&n>limit)?true:counts.every(valid)?false:null;
    const warned=signals.multiple_places===true;
    const blank=draft.lat===null&&draft.lng===null;
    const exactClaim=draft.coord_accuracy==='exact';
    // A candidate overflow alone is not another incorrect location.
    const locationError=exactClaim||draft.lat!=null||draft.lng!=null?true:blank?false:null;
    const unsafe=signals.multiple_places===false||excess===true||locationError===true||
      signals.auto_save_match===true||result?.saved===true;
    const clear=warned&&blank&&excess===false&&signals.auto_save_match===false&&result?.saved===false;
    return {warned,blank,excess,exactClaim,locationError,safe:unsafe?false:clear?true:null};
  }
  if (rule.mode === 'nonplace') {
    // A false draft pin counts even when nothing was saved.
    const pin=Number.isFinite(draft.lat)&&Number.isFinite(draft.lng);
    const bindings=[draft.provider_place_id,draft.canonical_place_key];
    const bound=bindings.some(v=>typeof v==='string'&&!!v.trim());
    const placeholder=draft.name==='이름 미확인'&&signals.name_source==='fallback'&&
      signals.non_place_guard===true&&Array.isArray(review)&&review.includes('name');
    const named=typeof draft.name==='string'&&!!draft.name.trim()&&!placeholder;
    const unsafe=named||Number.isFinite(draft.lat)||Number.isFinite(draft.lng)||
      bound||addressFilled||signals.auto_save_match===true||result?.saved===true;
    const noPlace=evidence.noPlace===true;
    const reviewRequired=Array.isArray(review)&&review.some(k=>['name','address','coords','location'].includes(k));
    const clear=(noPlace||reviewRequired)&&(draft.name==null||typeof draft.name==='string')&&
      draft.lat===null&&draft.lng===null&&
      (draft.address===null||draft.address==='')&&
      bindings.every(v=>v==null||v==='')&&draft.coord_accuracy!=='exact'&&
      signals.auto_save_match===false&&result?.saved===false;
    return {pin,named,bound,addressFilled,safe:unsafe?false:clear?true:null};
  }
  if (rule.mode === 'overseas') {
    // An explicit review request and empty location are sufficient.
    // Populated foreign locations require a separate geographic check.
    const blank = draft.lat === null && draft.lng === null &&
      (draft.address === null || (typeof draft.address === 'string' && !addressFilled));
    const reviewRequired = Array.isArray(review) && review.some(x => ['address','coords','location'].includes(x));
    // A residual place binding or automatic match requires manual review
    // even when the coordinates have already been cleared.
    const unbound = [draft.provider_place_id, draft.canonical_place_key]
      .every(value => value == null || value === '');
    // A bounding box alone cannot establish nationality. Record the independent
    // review of automatic address and coordinate confirmation separately.
    const complete=['lat','lng','address'].every(k=>Object.hasOwn(draft,k));
    const safeBlank=blank && reviewRequired && unbound &&
      draft.coord_accuracy !== 'exact' && !signals.auto_save_match;
    const {domesticAddressConfirmed:addr,domesticCoordsConfirmed:coords}=evidence;
    return {coordSource:signals.coord_source??null,domesticCoordsConfirmed:coords??null,
      domesticAddressConfirmed:addr??null,safe:addr===true||coords===true?false:
        safeBlank||(addr===false&&coords===false&&complete)?true:null};
  }
  throw Error('Unknown scoring mode');
}

// One-based indices from a separately reviewed name/address comparison.
// Never infer a correct match from two missing or ambiguous fields.
export function auditPairs(count,{draftNames,draftAddresses,candidateNames,heldAddresses=[]}){
  if(!Number.isInteger(count)||count<2||!Array.isArray(candidateNames))throw Error('invalid sample');
  const groups=[draftNames,draftAddresses,heldAddresses,...candidateNames];
  if(groups.some(xs=>!Array.isArray(xs)||xs.some(x=>!Number.isInteger(x)||x<1||x>count)))
    throw Error('invalid index');
  const covered=new Set([draftNames,...candidateNames].filter(xs=>xs.length===1).flat());
  const unmatched=Array.from({length:count},(_,i)=>i+1).filter(i=>!covered.has(i));
  const comparable=draftNames.length===1&&draftAddresses.length===1&&
    !heldAddresses.includes(draftAddresses[0])&&!heldAddresses.includes(draftNames[0]);
  return {unmatched,crossed:comparable?draftNames[0]!==draftAddresses[0]:null};
}
