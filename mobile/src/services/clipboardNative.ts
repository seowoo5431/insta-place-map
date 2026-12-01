import type { ClipboardReader } from '../utils/clipboard';

/**
 * `expo-clipboard`(Expo SDK 58 번들 버전 ~58.0.4) 로더.
 *
 * - import 를 지연시켜, 네이티브 모듈이 없는 테스트/웹 환경에서도 앱이 뜨게 한다.
 * - 모듈이 없거나 모양이 다르면 null → 화면은 "직접 붙여넣어 주세요"를 안내한다.
 * - 읽기는 `getStringAsync`만 쓴다(자동 읽기·구독 없음).
 */
export function loadClipboardReader(): ClipboardReader | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const module = require('expo-clipboard') as { getStringAsync?: () => Promise<string> };
    if (!module || typeof module.getStringAsync !== 'function') return null;
    return { getStringAsync: () => module.getStringAsync!() };
  } catch {
    return null;
  }
}

/** 복사(쓰기) 로더. `expo-clipboard.setStringAsync`만 쓴다. */
export function loadClipboardWriter(): {
  setStringAsync(text: string): Promise<boolean>;
} | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const module = require('expo-clipboard') as {
      setStringAsync?: (text: string) => Promise<boolean>;
    };
    if (!module || typeof module.setStringAsync !== 'function') return null;
    return { setStringAsync: (text: string) => module.setStringAsync!(text).then(() => true) };
  } catch {
    return null;
  }
}
