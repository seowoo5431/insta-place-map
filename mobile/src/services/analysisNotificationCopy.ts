import type { ExtractResponse } from '../api/types';
import { shareLocationReviewMessage } from '../utils/shareInput';

export type AnalysisAlertJobStatus = 'queued' | 'extracting' | 'ready' | 'needs_caption' | 'error' | 'canceled' | 'saved';
export interface AnalysisAlertJob {
  status: AnalysisAlertJobStatus;
  result: ExtractResponse | null;
}
export interface AnalysisAlertCopy {
  title: string;
  body: string;
}

/**
 * 공유 분석 결과 기기 알림 문구 — 서버 푸시(`analysis_push.py`)와 같은 3단계 문구를 쓴다.
 *   - 저장 완료: '{장소명} 장소가 확인되어 저장되었습니다'
 *   - 중복: '이미 담은 장소예요'
 *   - 찾지 못함·실패: '보내주신 장소를 찾지 못했어요'
 *
 * 2026-12-30 서우 님 지시("확인해주세요 안나오게해"): 확인만 남은 결과(needs_review)는
 * 알림을 띄우지 않는다(null). 결과는 결과함(인박스)에 그대로 남아 앱에서 후보를 고르거나
 * 직접 저장할 수 있다.
 */
export function analysisAlertCopy(job: AnalysisAlertJob): AnalysisAlertCopy | null {
  const auto = job.status === 'saved' ? job.result?.auto_save : null;
  const savedName = (job.result?.saved?.name || '').trim();
  const draftName = (job.result?.draft.name || '').trim();
  const foundPlace = Boolean((draftName && draftName !== '이름 미확인') || job.result?.candidates?.length);
  const savedTitle = savedName ? `${savedName} 장소가 확인되어 저장되었습니다` : '장소가 확인되어 저장되었습니다';
  if (auto === 'existing') {
    return { title: '이미 담은 장소예요', body: '전에 저장한 가게예요. 눌러서 확인해 보세요.' };
  }
  if (auto) {
    return { title: savedTitle, body: '잘못 담았으면 알림을 눌러 되돌릴 수 있어요.' };
  }
  if (job.status === 'error') {
    return { title: '보내주신 장소를 찾지 못했어요', body: '링크를 분석하는 중 문제가 생겼어요. 다시 시도하거나 가게를 검색해 주세요.' };
  }
  if (job.status === 'needs_caption') {
    return {
      title: '보내주신 장소를 찾지 못했어요',
      body: shareLocationReviewMessage(job.result, true) ?? '캡션이나 가게 이름을 함께 보내 주세요.',
    };
  }
  if (!foundPlace) {
    return { title: '보내주신 장소를 찾지 못했어요', body: '눌러서 링크를 다시 확인하거나 다시 공유해 주세요.' };
  }
  // 확인 필요(needs_review): 알림 없음. 결과함 기록은 그대로 남는다.
  return null;
}
