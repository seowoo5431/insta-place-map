import { AppState, DeviceEventEmitter, NativeModules, Platform } from 'react-native';
import { AnalysisBackgroundCoordinator, type AnalysisBackgroundRuntime } from './analysisBackgroundCore';
import type { ApiClient } from '../api/client';

export async function returnAfterAndroidShare(text: string): Promise<void> {
  const native = Platform.OS === 'android' ? NativeModules.AnalysisBackground : null;
  if (typeof native?.returnAfterShare !== 'function' || await native.returnAfterShare(text)) return;
  // 공유 인텐트가 열린 화면에 포커스보다 먼저 전달될 수 있다.
  await new Promise<void>((resolve) => setTimeout(resolve, 220));
  await native.returnAfterShare(text);
}

export function watchNativeAnalysisReview(open: (id: string) => void): () => void {
  const native = Platform.OS === 'android' ? NativeModules.AnalysisBackground : null;
  if (typeof native?.takeReviewId !== 'function') return () => undefined;
  let active = true;
  const read = () => {
    void (native.takeReviewId() as Promise<unknown>).then((id) => {
      if (active && typeof id === 'string') open(id);
    }).catch(() => undefined);
  };
  const subscription = DeviceEventEmitter.addListener('pinmapAnalysisReview', read);
  const resume = AppState.addEventListener('change', (state) => { if (state === 'active') read(); });
  read();
  return () => { active = false; subscription.remove(); resume.remove(); };
}

/** Older APKs and iOS retain the inbox/JS fallback without pretending to have native background delivery. */
export function createAnalysisBackground(api: Pick<ApiClient, 'baseUrl' | 'getAccessToken'>, ownerKey: string): AnalysisBackgroundCoordinator {
  const candidate = Platform.OS === 'android' ? NativeModules.AnalysisBackground as AnalysisBackgroundRuntime | undefined : undefined;
  const runtime = candidate && ['setContext', 'trackJob', 'cancelJob', 'deliverResult'].every((key) => typeof candidate[key as keyof AnalysisBackgroundRuntime] === 'function') ? candidate : null;
  return new AnalysisBackgroundCoordinator(runtime, api, ownerKey);
}
