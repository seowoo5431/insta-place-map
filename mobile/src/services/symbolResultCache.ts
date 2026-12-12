/**
 * 지도 이름표(저장 안 된 곳) 조회 결과를 잠깐 담아 둔다(2026-12-13).
 *
 * 서우 님: "이름표를 눌렀을 때도 이미 한 번 누른 곳은 0ms로". 같은 이름표를 다시 누르면
 * 서버를 다시 부르지 않고 방금 받은 이름·주소·사진·메뉴를 그대로 쓴다. 장소 정보는 몇 분
 * 사이에 잘 바뀌지 않으므로 10분만 남기고, 그 뒤에는 다시 받는다.
 */

import type { MapSymbolResult, MapSymbolTap } from '../api/types';

export const SYMBOL_RESULT_TTL_MS = 10 * 60 * 1000;

const memory = new Map<string, { at: number; result: MapSymbolResult }>();

/** 이름표(이름·좌표) 하나를 가리키는 키. 좌표는 소수 넷째 자리까지. */
export function symbolResultKey(tap: MapSymbolTap): string {
  return `${tap.caption.trim()}|${tap.latitude.toFixed(4)}|${tap.longitude.toFixed(4)}`;
}

/** 담아 둔 결과(없거나 10분이 지났으면 `null`). */
export function readSymbolResult(tap: MapSymbolTap, now: number = Date.now()): MapSymbolResult | null {
  const key = symbolResultKey(tap);
  const row = memory.get(key);
  if (!row) return null;
  if (now - row.at > SYMBOL_RESULT_TTL_MS) {
    memory.delete(key);
    return null;
  }
  return row.result;
}

/** 결과를 담는다. 오류 응답은 담지 않는다(다음에 다시 시도해야 하므로). */
export function writeSymbolResult(tap: MapSymbolTap, result: MapSymbolResult): void {
  if (!result.place) return;
  memory.set(symbolResultKey(tap), { at: Date.now(), result });
}

/** 테스트용: 캐시를 비운다. */
export function resetSymbolResultCache(): void {
  memory.clear();
}
