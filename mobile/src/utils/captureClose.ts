/**
 * 캡처로 담기 화면의 닫기 순서.
 *
 * 읽는 중이던 요청은 끊되(닫아도 서버 요청이 계속 돌던 버그), **닫기는 어떤 경우에도**
 * 실행돼야 한다. 예전에는 `abort()`가 먼저 실행되고 `onClose()`가 뒤따라서, 취소 쪽에서
 * 예외가 나면 화면이 닫히지 않았다. 여기서는 순서를 지키면서 예외를 삼킨다.
 *
 * 순수 함수로 두어 node 테스트에서 그대로 검증한다.
 */
export function closeCapture(
  abort: (() => void) | null | undefined,
  onClose: () => void,
): void {
  try {
    abort?.();
  } catch {
    // 요청 취소가 실패해도 화면은 닫는다.
  }
  onClose();
}
