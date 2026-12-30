import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { buildAnalysisReviewLink, type AnalysisReview } from './analysisQueue';
import { analysisAlertCopy } from './analysisNotificationCopy';

export type AnalysisAlertPermission = 'granted' | 'undetermined' | 'denied' | 'unavailable';

/** 조회는 권한 창을 띄우지 않는다. 분석 접수와 알림 허용은 별개의 선택이다. */
export async function getAnalysisAlertPermission(): Promise<AnalysisAlertPermission> {
  try {
    const permission = await Notifications.getPermissionsAsync();
    return permission.granted ? 'granted' : permission.canAskAgain ? 'undetermined' : 'denied';
  } catch { return 'unavailable'; }
}

async function ensureAnalysisChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync('place-analysis-results', {
    name: '장소 찾기 결과', importance: Notifications.AndroidImportance.DEFAULT,
  });
}

/** 사용자가 '결과 알림 받기'를 직접 누른 때만 호출한다. */
export async function requestAnalysisAlertPermission(): Promise<AnalysisAlertPermission> {
  const current = await getAnalysisAlertPermission();
  if (current !== 'undetermined') return current;
  try {
    await ensureAnalysisChannel();
    const result = await Notifications.requestPermissionsAsync();
    return result.granted ? 'granted' : result.canAskAgain ? 'undetermined' : 'denied';
  }
  catch { return 'unavailable'; }
}

/** Android 서비스와 JS는 네이티브 단일 예약을 공유한다. 구형 APK/iOS만 JS 경로를 사용한다. */
export async function notifyAnalysisResult(job: AnalysisReview, nativeDelivery?: (title: string, body: string) => Promise<boolean | null>): Promise<void> {
  if (await getAnalysisAlertPermission() !== 'granted') return;
  // 2026-12-25 서우 님 3단계 알림 문구를 서버 푸시(analysis_push.py)와 맞춘다.
  // 2026-12-30 확인 필요(needs_review) 결과는 알림을 띄우지 않는다 — 결과함에 남는다.
  const copy = analysisAlertCopy(job);
  if (!copy) return;
  const nativeHandled = nativeDelivery ? await nativeDelivery(copy.title, copy.body) : null;
  if (nativeHandled !== null) return; // false(중복/권한)와 예외를 다른 발신으로 우회하지 않는다.
  await ensureAnalysisChannel();
  await Notifications.scheduleNotificationAsync({
    identifier: `place-analysis-${job.remoteId ?? job.id}-${job.attempts}`,
    content: { title: copy.title, body: copy.body, data: { url: buildAnalysisReviewLink(job.remoteId ?? job.id), reviewId: job.id, analysisJobId: job.remoteId } },
    trigger: Platform.OS === 'android' ? { channelId: 'place-analysis-results' } : null,
  });
}
