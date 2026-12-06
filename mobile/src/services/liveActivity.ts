/**
 * 잠금화면·다이나믹 아일랜드 라이브 활동(#53) — 네이티브 다리.
 *
 * - Expo Go 에는 ActivityKit 모듈이 없으므로 "지원하지 않음"을 돌려준다.
 * - TestFlight 빌드에 `TtangkongLiveActivity` 모듈과 위젯 확장이 들어가면 실제 잠금화면 카드를 띄운다.
 * - 네이티브가 돌려주는 결과(started/already/ios_too_old/disabled/unavailable/invalid)를 그대로
 *   사용자 안내로 옮긴다. **띄우지 못했는데 띄웠다고 말하지 않는다**(2026-12-06 QA).
 * - 계획(무엇을 쓸지)은 `utils/liveActivityPlan.ts` 의 순수 함수가 만든다(테스트 대상).
 */

import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo-modules-core';

import {
  liveActivityAvailability,
  liveActivityResultOf,
  type LiveActivityPlan,
  type LiveActivityResult,
} from '../utils/liveActivityPlan';

export type { LiveActivityKind, LiveActivityPlan, CourseActivityStop } from '../utils/liveActivityPlan';
export {
  courseActivityPlan,
  partyActivityPlan,
  liveActivityAvailability,
  liveActivityMessage,
  liveActivityResultOf,
} from '../utils/liveActivityPlan';

interface LiveActivityModule {
  start(json: string): Promise<string> | string;
  update(json: string): Promise<string> | string;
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
    const result = await module.start(JSON.stringify(plan));
    return liveActivityResultOf(result);
  } catch {
    return 'failed';
  }
}

export async function updateLiveActivity(plan: LiveActivityPlan): Promise<LiveActivityResult> {
  const module = liveActivityModule();
  if (!liveActivityAvailability(Platform.OS, Boolean(module)) || !module) return 'unsupported';
  try {
    const result = await module.update(JSON.stringify(plan));
    return liveActivityResultOf(result);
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
