import { readCoordinate } from './saveFlow';

interface OriginalLocation {
  name: string;
  address: string | null;
  lat: number | null;
  lng: number | null;
}

/** 주소만 바꾸거나 아직 완성하지 않은 좌표 입력도 닫기 확인에서 빠뜨리지 않는다. */
export function locationDraftChanged(
  original: OriginalLocation,
  draft: { name: string; address: string; latText: string; lngText: string },
): boolean {
  if (draft.name.trim() !== original.name.trim() || draft.address.trim() !== (original.address ?? '').trim()) return true;
  const coordinates = readCoordinate(draft.latText, draft.lngText);
  if (coordinates.state === 'invalid' || coordinates.state === 'partial') return true;
  return coordinates.lat !== original.lat || coordinates.lng !== original.lng;
}
