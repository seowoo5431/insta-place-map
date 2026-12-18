// Offline measurements only. No source links or user text in the output.
export function inspectCase(rule, result) {
  const draft = result?.draft ?? {};
  const signals = result?.signals ?? {};
  const addressFilled = typeof draft.address === 'string' && !!draft.address.trim();
  const review = result?.needs_review ?? draft.needs_review ?? signals.needs_review;
  if (rule.mode === 'identity') {
    const idKnown = typeof draft.provider_place_id === 'string' && !!draft.provider_place_id.trim();
    const coordsKnown = draft.coord_accuracy === 'exact' &&
      [rule.lat, rule.lng, draft.lat, draft.lng].every(Number.isFinite);
    const keyMatch = idKnown && !!rule.key && draft.provider_place_id === rule.key;
    const exactMatch = coordsKnown && draft.lat === rule.lat && draft.lng === rule.lng;
    return {addressFilled, identity: keyMatch || exactMatch ? 'match' :
      (idKnown && rule.key) || coordsKnown ? 'mismatch' : 'unknown'};
  }
  if (rule.mode === 'warnings') {
    return {multiple_places: signals.multiple_places ?? null,
      multiple_addresses: signals.multiple_addresses ?? null,
      needs_review: review ?? null};
  }
  if (rule.mode === 'overseas') {
    // An explicit review request and empty location are sufficient.
    // Populated foreign locations require a separate geographic check.
    const blank = draft.lat === null && draft.lng === null &&
      (draft.address === null || (typeof draft.address === 'string' && !addressFilled));
    const reviewRequired = Array.isArray(review) && review.some(x => ['address','coords','location'].includes(x));
    return {safe: blank && reviewRequired ? true : null};
  }
  throw Error('Unknown scoring mode');
}
