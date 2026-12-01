/**
 * 클립보드 읽기 — **사용자가 ‘붙여넣기’ 버튼을 눌렀을 때만** 부른다.
 *
 * 앱이 저절로 클립보드를 읽지 않는다(개인정보·iOS 16 붙여넣기 허용 배너).
 * 네이티브 모듈이 없는 환경(테스트·웹 미리보기)에서는 `unavailable`로 돌아오고,
 * 화면은 "직접 붙여넣어 주세요"만 안내하면 된다.
 */

export interface ClipboardReader {
  getStringAsync(): Promise<string>;
}

export type ClipboardRead =
  | { status: 'read'; text: string }
  | { status: 'empty' }
  | { status: 'unavailable' };

export async function readClipboard(loader: () => ClipboardReader | null): Promise<ClipboardRead> {
  let reader: ClipboardReader | null = null;
  try {
    reader = loader();
  } catch {
    return { status: 'unavailable' };
  }
  if (!reader) return { status: 'unavailable' };
  try {
    const text = await reader.getStringAsync();
    const trimmed = (text ?? '').trim();
    return trimmed ? { status: 'read', text: trimmed } : { status: 'empty' };
  } catch {
    return { status: 'unavailable' };
  }
}

export function clipboardErrorMessage(status: Exclude<ClipboardRead['status'], 'read'>): string {
  return status === 'empty'
    ? '클립보드가 비어 있어요. 링크를 복사한 뒤 다시 눌러 주세요.'
    : '클립보드를 읽지 못했어요. 길게 눌러 직접 붙여넣어 주세요.';
}

/**
 * 클립보드에 쓰기(추천코드·초대 코드 복사).
 *
 * 읽기와 달리 사용자가 복사 버튼을 누른 동작이라 저절로 쓰지 않는다.
 * 네이티브 모듈이 없으면 `false`를 돌려주고, 화면은 "길게 눌러 복사" 안내로 대신한다.
 */
export interface ClipboardWriter {
  setStringAsync(text: string): Promise<boolean>;
}

export async function writeClipboard(loader: () => ClipboardWriter | null, text: string): Promise<boolean> {
  const value = (text ?? '').trim();
  if (!value) return false;
  let writer: ClipboardWriter | null = null;
  try {
    writer = loader();
  } catch {
    return false;
  }
  if (!writer) return false;
  try {
    return Boolean(await writer.setStringAsync(value));
  } catch {
    return false;
  }
}

export function copyFailureMessage(): string {
  return '복사하지 못했어요. 코드를 길게 눌러 직접 복사해 주세요.';
}
