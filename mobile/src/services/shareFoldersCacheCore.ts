/**
 * iOS 공유 시트 폴더 목록 캐시의 순수 계산(네이티브·React Native 없이 테스트한다).
 *
 * 공유 확장(`plugins/ios-share/ShareViewController.swift`)은 시트를 열자마자 폴더 줄
 * (색 아이콘·이름·`N개 장소`·`최근` 배지)을 그려야 한다. 본 앱이 폴더 목록을 읽거나 바꿀 때마다
 * App Group(`Library/Application Support/ios-share/folders.json`)에 이 계정의 폴더 요약을 동기화한다(2026-12-21).
 *
 * 개인정보: 확장으로 넘기는 것은 계정 id, 폴더 id·이름·이모지·색·장소 수·수정 시각뿐이다.
 * 확장은 키체인의 지금 계정 id 와 캐시의 account_id 가 같을 때만 이 목록을 그린다.
 */

/** 캐시에 담는 폴더 한 줄 — 시트가 그리는 데 필요한 값만. */
export interface ShareFolderCacheItem {
  id: string;
  title: string;
  emoji: string | null;
  color: string | null;
  place_count: number;
  updated_at: string | null;
}

export interface ShareFoldersCachePayload {
  account_id: string | null;
  updated_at: number;
  items: ShareFolderCacheItem[];
}

/** 앱의 폴더 목록에서 공유 시트 캐시 JSON 을 만든다(최근 수정 순). */
export function buildShareFoldersCacheJson(
  accountId: string | null,
  folders: readonly {
    id: string;
    title: string;
    emoji?: string | null;
    color?: string | null;
    place_count?: number | null;
    updated_at?: string | null;
  }[],
  now: number = Date.now(),
): string {
  const seen = new Set<string>();
  const items: ShareFolderCacheItem[] = [];
  for (const folder of folders) {
    const id = String(folder.id ?? '').trim();
    const title = String(folder.title ?? '').trim();
    if (!id || !title || seen.has(id)) continue;
    seen.add(id);
    const count = Number(folder.place_count);
    items.push({
      id,
      title,
      emoji: folder.emoji ?? null,
      color: folder.color ?? null,
      place_count: Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0,
      updated_at: folder.updated_at ?? null,
    });
  }
  items.sort((a, b) => (b.updated_at ?? '').localeCompare(a.updated_at ?? ''));
  const payload: ShareFoldersCachePayload = { account_id: accountId, updated_at: now, items };
  return JSON.stringify(payload);
}
