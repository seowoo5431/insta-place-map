/**
 * '같이 가자' 1탭 공유의 앱 쪽 연결.
 *
 * - 누르면 `POST /api/places/{id}/share` 로 공유 링크를 받고(서버가 같은 범위의 기존 링크를
 *   재사용한다) 곧바로 네이티브 공유 시트(iOS `UIActivityViewController`)를 연다.
 * - 같은 장소를 연달아 누르면(중복 클릭) 서버를 다시 부르지 않고 `busy` 로 끝낸다.
 * - 문구·순서는 `utils/togetherShare`(순수)에 있다.
 */
import { Share } from 'react-native';

import { toUserMessage, type ApiClient } from '../api/client';
import type { Place } from '../api/types';
import { runTogetherShare, type TogetherShareResult } from '../utils/togetherShare';
import { hapticLight } from './haptics';

/** 지금 공유 중인 장소 id. 연타로 링크 요청이 겹치지 않게 한다. */
const inFlight = new Set<string>();

export function isTogetherShareBusy(placeId: string): boolean {
  return inFlight.has(placeId);
}

/**
 * 공유 시트를 연다. 사용자가 그냥 닫으면 `dismissed`.
 *
 * 2026-12-17 실기기: `message` 에 이미 공유 링크가 들어 있는데 `url` 로도 같이 넘겨서,
 * iOS 카카오톡이 **같은 링크 미리보기 카드를 두 번** 붙였다(IMG_9840). 한 벌만 넘긴다 —
 * `message` 안의 주소를 카톡이 그대로 미리보기로 만든다.
 */
async function openShareSheet(payload: { title: string; message: string }): Promise<{ ok: boolean; dismissed?: boolean }> {
  const result = await Share.share({ title: payload.title, message: payload.message });
  if (result.action === Share.dismissedAction) return { ok: false, dismissed: true };
  return { ok: true };
}

/** 장소를 친구에게 한 번에 보낸다(중간 시트 없음). */
export async function sharePlaceTogether(api: ApiClient, place: Place): Promise<TogetherShareResult> {
  if (inFlight.has(place.id)) return { status: 'busy' };
  inFlight.add(place.id);
  try {
    const result = await runTogetherShare(
      { id: place.id, name: place.name, region: place.region ?? null },
      {
        ensureLink: () => api.sharePlace(place.id),
        openSheet: openShareSheet,
        describeError: (error) => toUserMessage(error),
      },
    );
    if (result.status === 'shared') hapticLight('success');
    return result;
  } finally {
    inFlight.delete(place.id);
  }
}
