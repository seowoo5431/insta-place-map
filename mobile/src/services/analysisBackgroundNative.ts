import { NativeModules, Platform } from 'react-native';
import { AnalysisBackgroundCoordinator, type AnalysisBackgroundRuntime } from './analysisBackgroundCore';
import type { ApiClient } from '../api/client';

/** Older APKs and iOS retain the inbox/JS fallback without pretending to have native background delivery. */
export function createAnalysisBackground(api: Pick<ApiClient, 'baseUrl' | 'getAccessToken'>, ownerKey: string): AnalysisBackgroundCoordinator {
  const candidate = Platform.OS === 'android' ? NativeModules.AnalysisBackground as AnalysisBackgroundRuntime | undefined : undefined;
  const runtime = candidate && ['setContext', 'trackJob', 'cancelJob', 'deliverResult'].every((key) => typeof candidate[key as keyof AnalysisBackgroundRuntime] === 'function') ? candidate : null;
  return new AnalysisBackgroundCoordinator(runtime, api, ownerKey);
}
