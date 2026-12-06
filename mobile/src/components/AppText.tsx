import { Text as RNText, type TextProps } from 'react-native';

import { maxFontSizeMultiplierFor, type TextScaleKind } from '../theme/typeScale';

/**
 * 앱 공통 글자(#41).
 *
 * - 기기 글자 크기 설정을 그대로 따른다(`allowFontScaling` 기본 true).
 * - 다만 화면 종류별 상한(`kind`)을 둬 고정 높이 칩·탭 바·제목이 넘치지 않게 한다.
 *   기본은 본문(1.6배), 좁은 칸은 `tight`(1.2배), 큰 제목은 `display`(1.3배).
 * - 호출부가 `maxFontSizeMultiplier` 를 직접 주면 그 값이 이긴다.
 * - `Text` 와 똑같이 쓰도록 `Text` 라는 이름으로 다시 내보낼 수 있게 한다.
 */
export interface AppTextProps extends TextProps {
  kind?: TextScaleKind;
}

export function AppText({ kind = 'body', maxFontSizeMultiplier, ...props }: AppTextProps) {
  return <RNText maxFontSizeMultiplier={maxFontSizeMultiplier ?? maxFontSizeMultiplierFor(kind)} {...props} />;
}
