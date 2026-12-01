/**
 * 비트 캐릭터의 "장식 애니메이션" 설정.
 *
 * - 기기 설정(동작 줄이기, `AccessibilityInfo.isReduceMotionEnabled()`)이 켜져 있으면 항상 멈춘다.
 * - 그 위에 사용자가 앱에서 직접 끌 수 있는 토글을 둔다(AsyncStorage 저장).
 * - 저장소는 `KeyValueStore`로 주입한다(앱은 AsyncStorage, 테스트는 메모리 저장소).
 * - 무엇을 저장했든 읽지 못하면 기본값(애니메이션 켜짐)으로 돌아간다. 기기 설정은 항상 우선한다.
 *
 * 애니메이션은 장식일 뿐이라, 꺼져 있어도 저장·이동 버튼은 처음부터 그대로 동작한다.
 */
export const MOTION_STORAGE_KEY = 'ttangkong.motion.decorative.v1';

export interface KeyValueStore {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem?(key: string): Promise<void>;
}

/** 사용자 토글의 기본값. 처음 쓰는 사람은 애니메이션을 본다. */
export const DEFAULT_DECORATIVE_MOTION = true;

/** 저장값 → 사용자 토글. 알아볼 수 없으면 기본값. */
export function parseMotionPreference(raw: string | null | undefined): boolean {
  const value = (raw ?? '').trim().toLowerCase();
  if (!value) return DEFAULT_DECORATIVE_MOTION;
  if (value === 'off' || value === 'false' || value === '0' || value === 'no') return false;
  if (value === 'on' || value === 'true' || value === '1' || value === 'yes') return true;
  return DEFAULT_DECORATIVE_MOTION;
}

export function serializeMotionPreference(enabled: boolean): string {
  return enabled ? 'on' : 'off';
}

/**
 * 실제로 애니메이션을 그릴지. 기기 설정이 켜져 있으면 사용자 토글과 상관없이 멈춘다.
 * (사용자가 앱에서 켜 두었어도 접근성 설정이 우선이다 — 음식점에서 조용히 보기 원하는 사람 포함.)
 */
export function resolveDecorativeMotion(input: {
  userEnabled: boolean;
  systemReduceMotion: boolean;
}): boolean {
  return input.userEnabled && !input.systemReduceMotion;
}

export type MotionInit =
  | { userEnabled: boolean; systemReduceMotion: boolean }
  /** 저장소를 읽지 못해 기기 설정만 반영한 상태. */
  | { userEnabled: null; systemReduceMotion: boolean };

/** 앱 시작 시 한 번: 저장된 토글 + 기기 설정을 함께 읽는다. */
export async function loadMotionPreference(
  store: KeyValueStore,
  systemReduceMotion: boolean,
): Promise<{ userEnabled: boolean; systemReduceMotion: boolean; stored: boolean }> {
  try {
    const raw = await store.getItem(MOTION_STORAGE_KEY);
    return {
      userEnabled: parseMotionPreference(raw),
      systemReduceMotion,
      stored: raw !== null,
    };
  } catch {
    return { userEnabled: DEFAULT_DECORATIVE_MOTION, systemReduceMotion, stored: false };
  }
}

/** 토글을 저장한다. 저장에 실패해도 예외를 던지지 않고 이번 실행에는 적용한다. */
export async function saveMotionPreference(store: KeyValueStore, enabled: boolean): Promise<boolean> {
  try {
    await store.setItem(MOTION_STORAGE_KEY, serializeMotionPreference(enabled));
    return true;
  } catch {
    return false;
  }
}

/** 토글을 저장값에서 지운다(다음 실행부터 기본값). */
export async function clearMotionPreference(store: KeyValueStore): Promise<void> {
  try {
    await store.removeItem?.(MOTION_STORAGE_KEY);
  } catch {
    /* 무시: 지우지 못해도 이번 실행 동작은 그대로다. */
  }
}

/** 설정 화면·공유 확인 화면에서 쓰는 안내 문구. 색만으로 구분하지 않도록 글자로 알려 준다. */
export function motionStatusText(input: { userEnabled: boolean; systemReduceMotion: boolean }): string {
  if (input.systemReduceMotion) return '기기 설정의 동작 줄이기가 켜져 있어 애니메이션을 멈췄어요.';
  return input.userEnabled ? '장식 애니메이션 켜짐' : '장식 애니메이션 꺼짐';
}
