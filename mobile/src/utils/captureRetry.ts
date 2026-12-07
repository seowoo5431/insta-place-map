/**
 * 캡처 한도 재시도 포인터.
 *
 * 캡처 화면에서 AI 한도에 막히면 "광고 보고 +5회" 뒤에 그 읽기를 다시 돌리려고
 * 함수를 하나 보관한다. 그런데 한도 시트나 캡처 화면을 닫아 버리면 그 보관은
 * 유효하지 않다. 남아 있으면 다음에 다른 곳에서 광고를 봤을 때 **이미 닫힌 캡처**의
 * 재시도가 대신 실행된다(6차 점검 D).
 *
 * 그래서 보관은 짧게: 닫힘·언마운트에서 지우고, 광고 보상 때 한 번만 꺼내 쓴다.
 */
export type CaptureRetryPointer = { current: (() => void) | null };

/** 한도에 막힌 캡처 읽기를 보관한다. */
export function rememberCaptureRetry(pointer: CaptureRetryPointer, retry: (() => void) | null): void {
  pointer.current = retry;
}

/** 닫힌 화면의 재시도를 버린다(한도 시트 닫기·캡처 화면 닫기·언마운트). */
export function clearCaptureRetry(pointer: CaptureRetryPointer): void {
  pointer.current = null;
}

/** 광고 보상이 끝나 다시 돌릴 재시도를 꺼낸다(꺼내면 보관은 비운다). */
export function takeCaptureRetry(pointer: CaptureRetryPointer): (() => void) | null {
  const retry = pointer.current;
  pointer.current = null;
  return retry;
}
