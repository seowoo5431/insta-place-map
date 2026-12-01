/**
 * 첫 사용 3컷 온보딩의 "봤음" 표시 (웹 `localStorage`의 `ttangkong.onboarding.v1`과 같은 키).
 *
 * - 앱을 처음 열었을 때만 홈에서 안내를 띄우고, 건너뛰기·시작하기를 누르면 다시 띄우지 않는다.
 * - 저장소는 `KeyValueStore`로 주입한다(앱은 AsyncStorage, 테스트는 메모리 저장소).
 * - 저장소를 읽지 못하면 안내를 띄우지 않는다(자동화·복원 오류가 첫 화면을 가로막지 않게).
 * - 공유 지도(`/m/{slug}`) 화면은 이 안내를 부르지 않는다.
 */

export const ONBOARDING_STORAGE_KEY = 'ttangkong.onboarding.v1';

export interface KeyValueStore {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
}

/** 안내를 이미 봤는지. 저장소 오류 시 true(다시 띄우지 않음). */
export async function hasSeenOnboarding(store: KeyValueStore): Promise<boolean> {
  try {
    return (await store.getItem(ONBOARDING_STORAGE_KEY)) !== null;
  } catch {
    return true;
  }
}

/** 안내를 닫았음을 저장한다. 저장에 실패해도 예외를 던지지 않는다. */
export async function markOnboardingSeen(store: KeyValueStore, now: Date = new Date()): Promise<void> {
  try {
    await store.setItem(ONBOARDING_STORAGE_KEY, now.toISOString());
  } catch {
    /* 저장 실패는 무시: 다음 실행에서 한 번 더 보여 줄 뿐이다. */
  }
}
