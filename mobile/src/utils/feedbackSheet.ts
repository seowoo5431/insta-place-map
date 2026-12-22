/**
 * 내 정보 → '의견 보내기' 한 줄 피드백(2026-12-17).
 *
 * 화면(AccountScreen)에서 쓰는 작은 규칙만 모아 둔다. react-native 를 쓰지 않아 테스트에서
 * 그대로 부른다.
 *
 * - 종류는 세 가지뿐이다: 버그 제보 · 기능 제안 · 기타(서버 `category` 값과 같다).
 * - 빈 칸(공백만)은 보내지 않는다. 서버도 422 로 거절하지만, 버튼을 미리 잠가 헛걸음을 막는다.
 * - 실패 문구는 서버·네트워크 사정을 사용자 말로 바꾼다. 404(아직 서버에 없음)는
 *   "다음 업데이트에 열릴 예정"처럼 솔직하게 알린다.
 */
import type { FeedbackCategory } from '../api/types';

export interface FeedbackCategoryOption {
  value: FeedbackCategory;
  label: string;
}

export const FEEDBACK_CATEGORY_OPTIONS: FeedbackCategoryOption[] = [
  { value: 'bug', label: '불편한 점' },
  { value: 'idea', label: '바라는 기능' },
  { value: 'etc', label: '기타' },
];

/** 글자 수 상한(서버 Field(max_length=1000)와 같다). */
export const FEEDBACK_MESSAGE_MAX = 1000;

/** 공백만 있는 입력은 보낼 수 없다. */
export function isFeedbackSendable(text: string | null | undefined): boolean {
  const value = (text ?? '').trim();
  return value.length > 0 && value.length <= FEEDBACK_MESSAGE_MAX;
}

/** 서버 응답의 `category` 를 화면 라벨로 바꾼다(모르는 값은 '기타'). */
export function feedbackCategoryLabel(value: string | null | undefined): string {
  return FEEDBACK_CATEGORY_OPTIONS.find((option) => option.value === value)?.label ?? '기타';
}

/**
 * 실패 문구. `describe` 는 앱의 공통 오류 문구 변환(`toUserMessage`)을 넘긴다.
 * 404 는 "아직 준비 중"이다 — 앱이 서버보다 먼저 나간 경우(이번 PR 은 머지 전이라 실제로 그렇다).
 */
export function feedbackErrorMessage(error: unknown, describe: (error: unknown) => string): string {
  const status = (error as { status?: unknown } | null)?.status;
  if (status === 404) return '의견 보내기는 다음 업데이트에 열려요. 지금은 보내지 못했어요.';
  if (status === 429) return '잠깐 사이에 너무 많이 보냈어요. 조금 뒤에 다시 보내 주세요.';
  const message = describe(error);
  return message ? `보내지 못했어요. ${message}` : '보내지 못했어요. 잠시 뒤 다시 시도해 주세요.';
}
