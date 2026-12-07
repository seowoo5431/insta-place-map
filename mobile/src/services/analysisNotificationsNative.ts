import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { buildAnalysisReviewLink, type AnalysisReview } from './analysisQueue';
import { shareLocationReviewMessage } from '../utils/shareInput';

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
  // 상태는 서버 푸시와 같은 네 가지로 나눈다(7차 점검): 저장 완료 / 실제 실패 / 후보 준비 / 추가 정보 필요.
  // 후보를 찾았거나 캡션이 더 필요할 뿐인데 '저장하지 못했어요'를 띄우지 않는다.
  const auto = job.status === 'saved' ? job.result?.auto_save : null;
  const title = auto === 'existing' ? '이미 담은 장소예요'
    : auto ? '장소를 담았어요'
    : job.status === 'error' ? '장소를 저장하지 못했어요'
    : job.status === 'needs_caption' ? '조금 더 알려 주세요'
    : '장소 후보를 찾았어요';
  const body = job.status === 'error'
    ? '링크를 분석하는 중 문제가 생겼어요. 다시 시도하거나 가게를 검색해 주세요.'
    : job.status === 'needs_caption'
      ? shareLocationReviewMessage(job.result, true) ?? '캡션이나 가게 이름을 함께 보내 주세요.'
    : auto ? (job.result?.saved?.name ?? '내 지도에서 확인해 보세요.')
      : `${job.result?.draft.name || '공유한 장소'} · 가게명과 위치를 확인한 뒤 저장해 주세요.`;
  const nativeHandled = nativeDelivery ? await nativeDelivery(title, body) : null;
  if (nativeHandled !== null) return; // false(중복/권한)와 예외를 다른 발신으로 우회하지 않는다.
  await ensureAnalysisChannel();
  await Notifications.scheduleNotificationAsync({
    identifier: `place-analysis-${job.remoteId ?? job.id}-${job.attempts}`,
    content: { title, body, data: { url: buildAnalysisReviewLink(job.remoteId ?? job.id), reviewId: job.id, analysisJobId: job.remoteId } },
    trigger: Platform.OS === 'android' ? { channelId: 'place-analysis-results' } : null,
  });
}
