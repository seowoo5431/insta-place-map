import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { colors, shadow } from '../theme';

/**
 * 지도 위에 떠 있는 검색바·필터 칩의 반투명 '글래스' 면(핀터레스트 감성 4번).
 *
 * 지도가 비쳐 보이면서도 글자는 읽히도록 **반투명 흰 면 + 헤어라인 테두리 + 얕은 그림자**
 * 세 겹으로 만든다. 위쪽에 아주 옅은 하이라이트를 한 줄 얹어 유리처럼 빛을 받은 느낌을 준다.
 *
 * `expo-blur` 의 `BlurView` 는 네이티브 모듈이라 이 저장소에는 설치되어 있지 않고,
 * 설치하면 새 네이티브 빌드(개발 클라이언트·TestFlight)를 다시 만들어야 한다.
 * 이 작업은 EAS 빌드·OTA 배포를 하지 않으므로, Expo Go·개발 클라이언트·웹·테스트 어디서나
 * 그대로 동작하는 이 반투명 면을 쓴다. 나중에 네이티브 빌드를 새로 만들 때
 * 이 컴포넌트 안쪽만 `BlurView` 로 바꾸면 화면 코드는 그대로 둘 수 있다.
 *
 * - iOS: 그림자 + 반투명 면이 겹쳐 유리처럼 보인다.
 * - Android: elevation 이 얕게 깔려 지도 위에서 면이 떠 보인다(블러 없이도 경계가 산다).
 */

/** 유리 면의 기본 불투명도. 지도 색이 은은하게 비치는 정도. */
export const GLASS_BACKGROUND = 'rgba(255, 255, 255, 0.74)';
/** 유리 테두리(흰 헤어라인). 지도 위에서 면의 윤곽을 잡아 준다. */
export const GLASS_BORDER = 'rgba(255, 255, 255, 0.92)';

export interface GlassSurfaceProps {
  children?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  /** 둥근 모서리(칩 줄은 pill, 검색바는 radius.md). */
  cornerRadius?: number;
  /** 위쪽 하이라이트를 그릴지. 아주 작은 면(칩)에는 끄면 깔끔하다. */
  sheen?: boolean;
}

export function GlassSurface({ children, style, cornerRadius = 14, sheen = true }: GlassSurfaceProps) {
  return (
    <View
      style={[
        styles.glass,
        { borderRadius: cornerRadius },
        style,
      ]}
    >
      {sheen ? <View pointerEvents="none" style={styles.sheen} /> : null}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  glass: {
    backgroundColor: GLASS_BACKGROUND,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: GLASS_BORDER,
    overflow: 'hidden',
    ...shadow.card,
  },
  // 위쪽 1/3만 아주 옅게 밝혀 유리에 빛이 스친 느낌을 준다(지도 위에서도 은은하게).
  sheen: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: '42%',
    backgroundColor: colors.white,
    opacity: 0.28,
  },
});
