/**
 * iOS 공유 시트 폴더 목록 캐시 — 앱 ↔ 네이티브(안전한 no-op 포함).
 *
 * 공유 확장(`plugins/ios-share/ShareViewController.swift`)은 시트를 열자마자 폴더 줄
 * (색 아이콘·이름·`N개 장소`·`최근` 배지)을 그려야 한다. 확장이 서버를 기다리면 한동안
 * 빈 목록이 보이므로, 본 앱이 폴더 목록을 읽거나 바꿀 때마다 App Group
 * (`Library/Application Support/ios-share/folders.json`)에 이 계정의 폴더 요약을 동기화한다(2026-12-21).
 *
 * 순수 계산은 `shareFoldersCacheCore.ts` 에 있다.
 */

import { requireOptionalNativeModule } from 'expo-modules-core';
import { buildShareFoldersCacheJson } from './shareFoldersCacheCore';

export { buildShareFoldersCacheJson } from './shareFoldersCacheCore';
export type { ShareFolderCacheItem, ShareFoldersCachePayload } from './shareFoldersCacheCore';

interface ShareFoldersModule {
  /** 폴더 캐시 JSON 을 App Group 컨테이너에 쓴다. */
  setShareFolders?(json: string): Promise<boolean | void> | boolean | void;
  /** 폴더 캐시를 지운다(로그아웃·계정 삭제). */
  clearShareFolders?(): Promise<void> | void;
}

let cachedModule: ShareFoldersModule | null | undefined;

/** 위젯·공유 확장 모듈(TtangkongWidget). Expo Go·웹에서는 null. */
function shareFoldersModule(): ShareFoldersModule | null {
  if (cachedModule !== undefined) return cachedModule;
  try {
    cachedModule = requireOptionalNativeModule<ShareFoldersModule>('TtangkongWidget');
  } catch {
    cachedModule = null;
  }
  return cachedModule;
}

/** 폴더 목록을 공유 시트 캐시로 동기화한다. 모듈이 없거나 실패하면 조용히 넘어간다. */
export async function syncShareFoldersCache(
  accountId: string | null,
  folders: readonly {
    id: string;
    title: string;
    emoji?: string | null;
    color?: string | null;
    place_count?: number | null;
    updated_at?: string | null;
  }[],
): Promise<boolean> {
  const module = shareFoldersModule();
  if (!module?.setShareFolders) return false;
  try {
    const result = await module.setShareFolders(buildShareFoldersCacheJson(accountId, folders));
    return result !== false;
  } catch {
    return false;
  }
}

/** 폴더 목록 캐시를 지운다(로그아웃·계정 삭제). */
export async function clearShareFoldersCache(): Promise<void> {
  const module = shareFoldersModule();
  if (!module?.clearShareFolders) return;
  try {
    await module.clearShareFolders();
  } catch {
    // 지우지 못해도 확장은 계정 id 가 다르면 캐시를 그리지 않는다.
  }
}
