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
  if (rule.mode === 'warnings') {
    return {multiple_places: signals.multiple_places ?? null,
      multiple_addresses: signals.multiple_addresses ?? null,
      needs_review: review ?? null, includeInSingleRate:false,
      warningMiss:signals.multiple_places===true||signals.multiple_addresses===true ? false :
        signals.multiple_places===false && signals.multiple_addresses===false &&
        Array.isArray(review) && !review.length && evidence.singleAutoCompleted===true ? true : null};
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
