/**
 * 공유 지도에서 '나'를 구분하는 기기 키 (비로그인 열람자용).
 *
 * 좋아요는 누가 눌렀는지 서버에 남기지 않는다. 대신 이 기기에 저장한 임의 문자열을
 * `viewer_key`로 보내 같은 사람이 두 번 눌러도 하나로 세게 한다. 계정·이메일과는
 * 아무 관계가 없고, 앱을 지우면 사라진다.
 */

export const VIEWER_KEY_STORAGE = 'pinmap.viewerKey.v1';

/** AsyncStorage와 같은 최소 표면(테스트에서 가짜 저장소 주입). */
export interface ViewerKeyStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
}

/** 추측되지 않을 만큼 긴 임의 문자열. 암호학적 난수가 아니어도 익명 구분에는 충분하다. */
export function makeViewerKey(random: () => number = Math.random, now: number = Date.now()): string {
  const part = () => Math.floor(random() * 0x100000000).toString(36);
  return `v_${now.toString(36)}_${part()}${part()}`.slice(0, 64);
}

/** 저장된 키를 읽고, 없으면 만들어 저장한다. 저장소를 못 쓰면 메모리 키를 돌려준다. */
export async function getViewerKey(
  storage: ViewerKeyStorage,
  options: { random?: () => number; now?: number } = {},
): Promise<string> {
  try {
    const saved = await storage.getItem(VIEWER_KEY_STORAGE);
    if (saved && saved.trim()) return saved.trim();
  } catch {
    // 저장소를 읽지 못하면 아래에서 새 키를 만든다.
  }
  const created = makeViewerKey(options.random, options.now);
  try {
    await storage.setItem(VIEWER_KEY_STORAGE, created);
  } catch {
    // 저장하지 못해도 이번 화면에서는 같은 키를 쓴다.
  }
  return created;
}
