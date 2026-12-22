import { useCallback, useEffect, useMemo, useRef } from 'react';
import {
  Animated,
  Easing,
  PanResponder,
  Platform,
  View,
  useWindowDimensions,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { motion } from '../theme';
import { useMotionSettings } from '../hooks/useMotionSettings';
import { useThemeColors } from '../hooks/useTheme';
import { hapticLight } from '../services/haptics';
import {
  EDGE_SWIPE_EXIT_DURATION,
  shouldCompleteSwipe,
  shouldStartSwipe,
  swipeTranslate,
} from '../utils/swipeBack';
import { edgeSwipeCorner, edgeSwipeShadow } from '../utils/transition';

import { STANDARD_EASING } from '../theme/easing';

/**
 * iOS 전체화면 서브 뷰의 가장자리 스와이프 뒤로가기(#37).
 *
 * - 화면 왼쪽 22px 안에서 오른쪽으로 밀면 화면이 **손가락을 따라** 움직인다.
 *   충분히 밀거나 튕겨 놓으면 `onBack` 으로 닫힌다(다른 앱의 뒤로가기 제스처와 같은 손맛).
 * - 미는 동안 화면 가장자리에 얕은 그림자와 모서리가 생겨, 앞 화면이 카드처럼 뒤로 물러나는
 *   느낌을 준다(iOS 기본 전환과 같은 결). 값은 `utils/transition.ts` 에 숫자로 고정돼 있다.
 * - 세로 스크롤이 우세하면 목록에 양보한다(스크롤을 뺏지 않는다).
 * - 안드로이드는 기기 하드웨어 뒤로가기가 있으므로 이 래퍼는 아무 것도 하지 않는다.
 *   화면 안의 `useAndroidBack` 이 그대로 동작한다.
 * - 화면 모션을 꺼 두면 밀리는 그림 없이, 놓는 순간 바로 닫는다(동작은 그대로).
 */
export interface EdgeSwipeBackProps {
  children: React.ReactNode;
  onBack: () => void;
  /** 닫을 수 없는 상태(저장 중 등)에서는 false. */
  enabled?: boolean;
  style?: StyleProp<ViewStyle>;
}

export function EdgeSwipeBack({ children, onBack, enabled = true, style }: EdgeSwipeBackProps) {
  const { animated } = useMotionSettings();
  const colors = useThemeColors();
  const { width } = useWindowDimensions();
  const translateX = useRef(new Animated.Value(0)).current;
  // 그림자·모서리는 네이티브 드라이버가 지원하지 않는 스타일이라, 같은 거리 값을 JS 드라이버로 따로 민다.
  // (translateX 를 JS 로 내리면 손가락을 따라오는 화면이 끊겨 보인다.)
  const chrome = useRef(new Animated.Value(0)).current;
  const onBackRef = useRef(onBack);
  const widthRef = useRef(width);
  const motionRef = useRef(animated);
  const enabledRef = useRef(enabled);
  onBackRef.current = onBack;
  widthRef.current = width;
  motionRef.current = animated;
  enabledRef.current = enabled;

  const settleBack = useCallback(
    (velocity = 0) => {
      translateX.stopAnimation(() => {
        Animated.timing(translateX, {
          toValue: 0,
          duration: motion.transition,
          easing: STANDARD_EASING,
          useNativeDriver: true,
        }).start();
        Animated.timing(chrome, { toValue: 0, duration: motion.transition, easing: STANDARD_EASING, useNativeDriver: false }).start();
      });
    },
    [chrome, translateX],
  );

  const finish = useCallback(() => {
    hapticLight('select');
    if (!motionRef.current) {
      translateX.setValue(0);
      chrome.setValue(0);
      onBackRef.current();
      return;
    }
    Animated.timing(translateX, {
      toValue: Math.max(widthRef.current, 1),
      duration: EDGE_SWIPE_EXIT_DURATION,
      easing: STANDARD_EASING,
      useNativeDriver: true,
    }).start(() => {
      // 다음 화면이 밀린 채로 뜨지 않게 먼저 되돌린 뒤 닫는다.
      translateX.setValue(0);
      chrome.setValue(0);
      onBackRef.current();
    });
  }, [chrome, translateX]);

  const responder = useMemo(
    () =>
      PanResponder.create({
        // 탭은 자식에게 그대로 넘긴다. 가로로 끌기 시작할 때만 가로챈다.
        onStartShouldSetPanResponder: () => false,
        onStartShouldSetPanResponderCapture: () => false,
        onMoveShouldSetPanResponder: (_, gesture) => enabledRef.current && shouldStartSwipe(gesture),
        onMoveShouldSetPanResponderCapture: (_, gesture) => enabledRef.current && shouldStartSwipe(gesture),
        onPanResponderMove: (_, gesture) => {
          const distance = swipeTranslate(gesture.dx, widthRef.current);
          translateX.setValue(distance);
          chrome.setValue(distance);
        },
        onPanResponderRelease: (_, gesture) => {
          if (shouldCompleteSwipe({ dx: gesture.dx, vx: gesture.vx, width: widthRef.current })) {
            finish();
            return;
          }
          settleBack(gesture.vx);
        },
        onPanResponderTerminate: () => settleBack(),
        onPanResponderTerminationRequest: () => false,
      }),
    [finish, settleBack, translateX],
  );

  // 닫을 수 없게 되면(예: 저장 중) 끌던 화면을 제자리로 돌린다.
  useEffect(() => {
    if (!enabled) {
      translateX.setValue(0);
      chrome.setValue(0);
    }
  }, [chrome, enabled, translateX]);

  if (Platform.OS !== 'ios') {
    return <View style={[{ flex: 1 }, style]}>{children}</View>;
  }

  // 미는 거리(dx)에 비례한 그림자·모서리. translateX 값에서 그대로 계산한다.
  const shadowOpacity = chrome.interpolate({
    inputRange: [0, Math.max(1, width * 0.4)],
    outputRange: [0, edgeSwipeShadow(width * 0.4, width)],
    extrapolate: 'clamp',
  });
  const borderRadius = chrome.interpolate({
    inputRange: [0, Math.max(1, width * 0.4)],
    outputRange: [0, edgeSwipeCorner(width * 0.4, width)],
    extrapolate: 'clamp',
  });

  return (
    <Animated.View
      {...responder.panHandlers}
      style={[{ flex: 1 }, { transform: [{ translateX }] }, style]}
    >
      {/* 앞 화면이 카드처럼 떠 보이게 하는 그림자·모서리(JS 드라이버). */}
      <Animated.View
        style={{
          flex: 1,
          backgroundColor: colors.bg,
          borderRadius,
          shadowColor: '#000000',
          shadowOffset: { width: -6, height: 0 },
          shadowRadius: 16,
          shadowOpacity,
        }}
      >
        {children}
      </Animated.View>
    </Animated.View>
  );
}
