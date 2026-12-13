/**
 * 네이티브 스플래시(expo-splash-screen) 제어.
 *
 * - 앱이 켜지면 네이티브 스플래시(흰 바탕, 그림 없음)가 먼저 뜬다.
 * - JS 첫 화면(`SplashIntro`)이 같은 흰 바탕을 그린 뒤에 네이티브 스플래시를 숨긴다. 그래서
 *   흰 화면이 한 번 번쩍이지 않고 첫 화면으로 자연스럽게 이어진다(2026-12-14 캐릭터 제거).
 * - 예전 바이너리(네이티브 모듈이 없는 Expo Go·구 빌드)에서도 앱이 죽지 않게 지연 로드한다.
 */
type SplashModule = typeof import('expo-splash-screen');

let cached: SplashModule | null | undefined;

function loadSplash(): SplashModule | null {
  if (cached !== undefined) return cached;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    cached = require('expo-splash-screen') as SplashModule;
  } catch {
    cached = null;
  }
  return cached;
}

/** JS가 첫 화면을 그릴 때까지 네이티브 스플래시를 붙잡아 둔다. */
export function preventNativeSplashAutoHide(): void {
  try {
    void loadSplash()?.preventAutoHideAsync?.().catch(() => undefined);
  } catch {
    // 모듈이 없는 환경: 네이티브 스플래시가 알아서 사라진다.
  }
}

/** 첫 화면이 그려진 직후 네이티브 스플래시를 걷어 낸다. */
export function hideNativeSplash(): void {
  try {
    void loadSplash()?.hideAsync?.().catch(() => undefined);
  } catch {
    // 무해한 no-op.
  }
}
