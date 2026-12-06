/**
 * 위젯 데이터 다리(#52) — JS ↔ 네이티브(안전한 no-op 포함).
 *
 * - 항상 AsyncStorage 에 계정별 스냅숏을 써 둔다(위젯이 없어도 앱 안에서 쓸 수 있다).
 * - `TtangkongWidget` 네이티브 모듈이 있으면 App Group 저장소에도 같은 JSON 을 넘긴다.
 *   모듈이 없는 Expo Go·웹에서는 `requireOptionalNativeModule` 이 null 을 돌려주고 조용히 끝난다.
 * - 호출은 저장·삭제·로그인 때마다 일어나므로 마지막 스냅숏과 같으면 쓰지 않는다(절전).
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { requireOptionalNativeModule } from 'expo-modules-core';

import { buildWidgetSnapshot, widgetSnapshotKey, type WidgetPlaceInput, type WidgetSnapshot } from '../utils/widgetSnapshot';

interface WidgetBridgeModule {
  /** App Group UserDefaults 에 스냅숏 JSON 을 쓴다. */
  setSnapshot(json: string): Promise<void> | void;
  /** 위젯 데이터를 비운다(로그아웃·계정 삭제). */
  clearSnapshot?(): Promise<void> | void;
  /** 공유 확장이 보관한 링크 큐를 읽고 비운다(JSON 배열 문자열, 2차 점검 F3). 예전 버전 호환용. */
  takePendingShares?(): Promise<string> | string;
  /** 큐를 **비우지 않고** 읽는다(3차 점검 #3). */
  peekPendingShares?(): Promise<string> | string;
  /** 업로드에 성공한 항목만 큐에서 지운다(`idempotency_key` JSON 배열). */
  removePendingShares?(keysJson: string): Promise<void> | void;
  clearPendingShares?(): Promise<void> | void;
}

export interface PendingShare {
  url: string;
  text: string;
  idempotency_key: string;
  /** 공유를 보관한 계정 id. 로그인 전·예전 형식이면 null. */
  account_id?: string | null;
  /** 공유 시트에서 고른 폴더 id(선택). */
  collection_id?: string | null;
}

export type WidgetSyncResult = 'native' | 'stored' | 'skipped' | 'failed';

let cachedModule: WidgetBridgeModule | null | undefined;
let lastWritten = '';

/** 네이티브 위젯 모듈이 이 빌드에 있는지. Expo Go·웹에서는 null. */
export function widgetNativeModule(): WidgetBridgeModule | null {
  if (cachedModule !== undefined) return cachedModule;
  try {
    cachedModule = requireOptionalNativeModule<WidgetBridgeModule>('TtangkongWidget');
  } catch {
    cachedModule = null;
  }
  return cachedModule;
}

export function widgetNativeAvailable(): boolean {
  return Boolean(widgetNativeModule());
}

/**
 * 공유 확장이 오프라인·로그아웃 때 보관한 링크를 꺼낸다.
 *
 * 네이티브 모듈이 없는 Expo Go·웹에서는 빈 배열. **큐는 비우지 않는다** — 업로드에 성공한
 * 항목만 `removePendingShares` 로 지운다(3차 점검 #3). 예전 모듈만 있으면(takePendingShares)
 * 그쪽으로 물러선다.
 */
export async function peekPendingShares(): Promise<PendingShare[]> {
  const module = widgetNativeModule();
  if (!module) return [];
  const read = module.peekPendingShares ?? module.takePendingShares;
  if (!read) return [];
  try {
    const raw = await read.call(module);
    return parsePendingShares(raw);
  } catch {
    return [];
  }
}

/** 업로드에 성공한 항목만 큐에서 지운다. 실패하면 다음에 다시 읽어 다시 보낸다. */
export async function removePendingShares(keys: string[]): Promise<void> {
  const module = widgetNativeModule();
  if (!module?.removePendingShares || keys.length === 0) return;
  try {
    await module.removePendingShares(JSON.stringify(keys));
  } catch {
    /* 지우지 못해도 이미 보낸 항목은 idempotency_key 로 중복 처리된다. */
  }
}

/** 큐를 한 번에 읽고 비우는 예전 경로(새 코드는 peek + remove). */
export async function takePendingShares(): Promise<PendingShare[]> {
  const module = widgetNativeModule();
  if (!module?.takePendingShares) return [];
  try {
    const raw = await module.takePendingShares();
    return parsePendingShares(raw);
  } catch {
    return [];
  }
}

function parsePendingShares(raw: string): PendingShare[] {
  const parsed = JSON.parse(typeof raw === 'string' ? raw : '[]') as unknown;
  if (!Array.isArray(parsed)) return [];
  return parsed.flatMap((item) => {
    const row = item as Partial<PendingShare> | null;
    if (!row || typeof row.url !== 'string' || !row.url) return [];
    return [{
      url: row.url,
      text: typeof row.text === 'string' ? row.text : '',
      idempotency_key: typeof row.idempotency_key === 'string' && row.idempotency_key
        ? row.idempotency_key
        : `queued-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      // 확장이 적어 둔 계정·폴더. 없으면 null(예전 형식·로그인 전 공유).
      account_id: typeof row.account_id === 'string' && row.account_id ? row.account_id : null,
      collection_id: typeof row.collection_id === 'string' && row.collection_id ? row.collection_id : null,
    }];
  });
}

export interface SyncWidgetInput {
  baseUrl: string;
  ownerId: string | null;
  places: WidgetPlaceInput[];
  total: number;
  visited: number;
  /** 같은 내용이면 건너뛰기 위한 키(예: revision). */
  signature?: string;
}

/**
 * 위젯 스냅숏을 갱신한다. 실패해도 예외를 던지지 않는다(저장 흐름을 막지 않는다).
 * 같은 서명으로 이미 썼으면 `skipped`.
 */
export async function syncWidgetSnapshot(input: SyncWidgetInput): Promise<WidgetSyncResult> {
  const snapshot = buildWidgetSnapshot({
    ownerId: input.ownerId,
    places: input.places,
    total: input.total,
    visited: input.visited,
  });
  const signature = `${input.ownerId ?? 'guest'}|${input.signature ?? ''}|${snapshot.places.map((place) => `${place.id}:${place.visited ? 1 : 0}`).join(',')}|${snapshot.total}`;
  if (signature === lastWritten) return 'skipped';
  let stored = false;
  try {
    await AsyncStorage.setItem(widgetSnapshotKey(input.baseUrl, input.ownerId), JSON.stringify(snapshot));
    stored = true;
  } catch {
    /* 저장 실패는 무시: 다음 저장 때 다시 쓴다. */
  }
  const module = widgetNativeModule();
  if (module) {
    try {
      await module.setSnapshot(JSON.stringify(snapshot));
      lastWritten = signature;
      return 'native';
    } catch {
      return stored ? 'stored' : 'failed';
    }
  }
  if (stored) lastWritten = signature;
  return stored ? 'stored' : 'failed';
}

/** 로그아웃·계정 삭제: 위젯에 남은 이름이 보이지 않게 지운다. */
export async function clearWidgetSnapshot(baseUrl: string, ownerId: string | null): Promise<void> {
  lastWritten = '';
  try {
    await AsyncStorage.removeItem(widgetSnapshotKey(baseUrl, ownerId));
  } catch {
    /* 무시 */
  }
  try {
    await widgetNativeModule()?.clearSnapshot?.();
  } catch {
    /* 무시 */
  }
}

/** 저장된 스냅숏(설정 화면·디버그용). */
export async function readWidgetSnapshot(baseUrl: string, ownerId: string | null): Promise<WidgetSnapshot | null> {
  try {
    const raw = await AsyncStorage.getItem(widgetSnapshotKey(baseUrl, ownerId));
    return raw ? (JSON.parse(raw) as WidgetSnapshot) : null;
  } catch {
    return null;
  }
}
