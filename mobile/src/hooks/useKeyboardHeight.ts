import { useEffect, useState } from 'react';
import { Keyboard, Platform } from 'react-native';

/**
 * 지금 떠 있는 키보드 높이(px). 없으면 0.
 *
 * 검색 시트가 키보드에 결과를 가리지 않도록 높이를 계산하는 데 쓴다(#4).
 * iOS 는 `keyboardWillShow`(애니메이션 시작)를, Android 는 `keyboardDidShow` 를 쓴다
 * (Android 에는 will 이벤트가 없다).
 */
export function useKeyboardHeight(): number {
  const [height, setHeight] = useState(0);

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const show = Keyboard.addListener(showEvent, (event) => {
      const next = event?.endCoordinates?.height;
      setHeight(typeof next === 'number' && Number.isFinite(next) ? Math.max(0, Math.round(next)) : 0);
    });
    const hide = Keyboard.addListener(hideEvent, () => setHeight(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  return height;
}
