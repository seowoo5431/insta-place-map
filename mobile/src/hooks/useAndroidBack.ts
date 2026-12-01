import { useEffect, useRef } from 'react';
import { BackHandler, Platform } from 'react-native';

/**
 * 안드로이드 기기 뒤로가기(버튼·제스처)를 지금 화면에 연결한다.
 *
 * 내비게이션 라이브러리 없이 `App.tsx`가 조건부 렌더로 화면을 쌓기 때문에, 화면마다
 * 이 hook 을 달아 헤더의 '뒤로'와 같은 동작(확인창 포함)을 하게 한다.
 * 안드로이드에서는 가장 나중에 등록한 리스너가 먼저 불리고, `true`를 돌려주면 앱이
 * 종료되지 않는다. iOS·웹에서는 아무 것도 하지 않는다(스와이프 뒤로가기는 없다).
 */
export function useAndroidBack(handler: () => boolean | void, enabled = true): void {
  const handlerRef = useRef(handler);
  handlerRef.current = handler;

  useEffect(() => {
    if (!enabled || Platform.OS !== 'android') return undefined;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      // 핸들러가 false 를 돌려주면 "여기서는 처리하지 않음" → 다음(상위) 핸들러가 받는다.
      // (홈 화면 안 레벨을 먼저 닫고, 마지막에야 앱을 나가게 하려고 쓴다.)
      return handlerRef.current() !== false;
    });
    return () => subscription.remove();
  }, [enabled]);
}
