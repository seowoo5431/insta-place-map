/**
 * 잠금화면·다이나믹 아일랜드 라이브 활동(#53) — 네이티브 다리.
 *
 * - 지금 빌드(Expo Go)에는 ActivityKit 모듈이 없으므로 "지원하지 않음"을 조용히 돌려준다.
 * - TestFlight 빌드에 `TtangkongLiveActivity` 모듈과 위젯 확장이 들어가면 같은 코드가
 *   실제 잠금화면 카드를 띄운다.
 * - 계획(무엇을 쓸지)은 `utils/liveActivityPlan.ts` 의 순수 함수가 만든다(테스트 대상).
 */

import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo-modules-core';

import {
  liveActivityAvailability,
  type LiveActivityPlan,
  type LiveActivityResult,
} from '../utils/liveActivityPlan';

export type { LiveActivityKind, LiveActivityPlan, CourseActivityStop } from '../utils/liveActivityPlan';
export { courseActivityPlan, partyActivityPlan, liveActivityAvailability, liveActivityMessage } from '../utils/liveActivityPlan';

interface LiveActivityModule {
  start(json: string): Promise<void> | void;
  update(json: string): Promise<void> | void;
  end(): Promise<void> | void;
}

let cachedModule: LiveActivityModule | null | undefined;

export function liveActivityModule(): LiveActivityModule | null {
  if (cachedModule !== undefined) return cachedModule;
  try {
    cachedModule = requireOptionalNativeModule<LiveActivityModule>('TtangkongLiveActivity');
  } catch {
    cachedModule = null;
  }
  return cachedModule;
}

export function liveActivitySupported(): boolean {
  return liveActivityAvailability(Platform.OS, Boolean(liveActivityModule()));
}

export async function startLiveActivity(plan: LiveActivityPlan | null): Promise<LiveActivityResult> {
  if (!plan) return 'unsupported';
  const module = liveActivityModule();
  if (!liveActivityAvailability(Platform.OS, Boolean(module)) || !module) return 'unsupported';
  try {
    await module.start(JSON.stringify(plan));
    return 'started';
  } catch {
    return 'failed';
  }
}

export async function updateLiveActivity(plan: LiveActivityPlan): Promise<LiveActivityResult> {
  const module = liveActivityModule();
  if (!liveActivityAvailability(Platform.OS, Boolean(module)) || !module) return 'unsupported';
  try {
    await module.update(JSON.stringify(plan));
    return 'started';
  } catch {
    return 'failed';
  }
}

export async function endLiveActivity(): Promise<void> {
  try {
    await liveActivityModule()?.end();
  } catch {
    /* 무시: 이미 끝났거나 모듈이 없다. */
  }
}
