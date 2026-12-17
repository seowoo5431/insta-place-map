import AsyncStorage from '@react-native-async-storage/async-storage';

import type { ApiClient } from '../api/client';

/** 첫 실행 어트리뷰션을 이미 보냈는지(설치당 한 번). */
export const ATTRIBUTION_SENT_KEY = 'pinmap.attribution.sent.v1';
/** 공유 링크에서 만난 ref id(첫 실행이 늦어도 잃지 않게 저장). */
export const ATTRIBUTION_REF_KEY = 'pinmap.attribution.ref.v1';
/** 공유 링크 없이 첫 실행했을 때 서버에 남기는 ref(웹 유입과 구분하는 기본값). */
export const FIRST_OPEN_REF = 'app-first-open';

/** 서버 `share_interest.normalize_ref`와 같은 모양만 받는다(`m-…`, `p-…`, `f-…`, `party-…`). */
const ATTRIBUTION_REF = /^(?:m|p|f|party)-[A-Za-z0-9:_-]{1,58}$/;

type StorageLike = Pick<typeof AsyncStorage, 'getItem' | 'setItem'>;

/**
 * 딥링크·웹 주소의 `?ref=`에서 **공유물 ref**만 꺼낸다.
 *
 * 추천코드(`PN-AB3K`)나 다른 쿼리는 첫 실행 어트리뷰션 값이 아니므로 버린다.
 * 예: `pinmap://m/abcd2345?ref=m-abcd2345` → `m-abcd2345`
 */
export function parseAttributionRef(url: string | null | undefined): string | null {
  const raw = (url ?? '').trim();
  if (!raw) return null;
  const queryStart = raw.indexOf('?');
  if (queryStart < 0) return null;
  const query = raw.slice(queryStart + 1).split('#')[0] ?? '';
  for (const pair of query.split('&')) {
    const [key, value = ''] = pair.split('=', 2);
    if (key !== 'ref') continue;
    let decoded = value;
    try {
      decoded = decodeURIComponent(value);
    } catch {
      return null;
    }
    const ref = decoded.trim();
    return ATTRIBUTION_REF.test(ref) ? ref : null;
  }
  return null;
}

/** 링크에 ref가 있으면 기기에 저장한다(다음 첫 실행 보고에 쓴다). */
export async function rememberAttributionRef(
  url: string | null | undefined,
  storage: StorageLike = AsyncStorage,
): Promise<string | null> {
  const ref = parseAttributionRef(url);
  if (!ref) return null;
  try {
    await storage.setItem(ATTRIBUTION_REF_KEY, ref);
  } catch {
    // 저장 실패는 조용히 넘긴다(첫 실행 보고는 기본 ref로 계속된다).
  }
  return ref;
}

export async function readStoredAttributionRef(storage: StorageLike = AsyncStorage): Promise<string | null> {
  try {
    const value = (await storage.getItem(ATTRIBUTION_REF_KEY)) ?? '';
    return ATTRIBUTION_REF.test(value.trim()) ? value.trim() : null;
  } catch {
    return null;
  }
}

export function platformForAttribution(os: string | null | undefined): 'ios' | 'android' | 'web' {
  const value = (os ?? '').toLowerCase();
  if (value === 'android') return 'android';
  if (value === 'ios') return 'ios';
  return 'web';
}

/**
 * 첫 실행 어트리뷰션을 서버에 한 번 보낸다(D, 2026-12-18).
 *
 * - 이미 보냈으면 다시 보내지 않는다(`sent`).
 * - 공유 링크로 들어왔으면 그 ref, 아니면 `app-first-open`을 쓴다.
 * - 실패(오프라인 등)면 표시를 남기지 않아 다음 실행에서 다시 시도한다.
 * 서버에는 `(ref, 플랫폼, 날짜)` 횟수만 쌓인다(계정·기기 id 없음).
 */
export async function reportFirstOpen(
  api: Pick<ApiClient, 'reportFirstOpen'>,
  options: { storage?: StorageLike; platform?: 'ios' | 'android' | 'web' } = {},
): Promise<'sent' | 'skipped' | 'failed'> {
  const storage = options.storage ?? AsyncStorage;
  const platform = options.platform ?? 'ios';
  try {
    if (await storage.getItem(ATTRIBUTION_SENT_KEY)) return 'skipped';
  } catch {
    // 저장을 못 읽어도 한 번은 보낸다(중복은 서버가 날짜별 횟수로만 센다).
  }
  const ref = (await readStoredAttributionRef(storage)) || FIRST_OPEN_REF;
  try {
    await api.reportFirstOpen({ ref, platform });
    try {
      await storage.setItem(ATTRIBUTION_SENT_KEY, '1');
    } catch {
      // 보냈는데 표시를 못 남기면 다음 실행에 한 번 더 갈 수 있다(횟수만 늘어난다).
    }
    return 'sent';
  } catch {
    return 'failed';
  }
}
