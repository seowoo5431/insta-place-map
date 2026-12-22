import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, PanResponder } from 'react-native';

import { motion } from '../theme';
import { useMotionSettings } from '../hooks/useMotionSettings';
import { hapticLight } from '../services/haptics';
import { shouldDismissSheet, shouldStartSheetDrag } from '../utils/sheetDismiss';

import { STANDARD_EASING } from '../theme/easing';

/** 닫히는 동안 시트가 아래로 빠지는 거리(px). */
const CLOSE_OFFSET = 32;

export interface SheetAnimationOptions {
  /** 아래로 끌어 내렸을 때 실제로 닫을 때 쓰는 콜백(화면의 close 와 같다). */
  onClose?: () => void;
  /** 스와이프 닫기를 끄고 싶을 때 false. */
  swipeEnabled?: boolean;
}

/**
 * 시트(모달) 진입·이탈 모션.
 *
 * - 여는 것: `Modal animationType="none"` 으로 두고 시트·배경만 직접 움직인다(220ms).
 *   배경은 투명도만, 시트는 28px 아래에서 올라온다.
 * - 닫는 것: **역재생**(190ms)으로 아래로 살짝 내려가며 사라진 뒤 실제로 언마운트한다.
 *   그래서 닫기 버튼을 눌러도 화면이 '툭' 사라지지 않는다. `rendered` 를 Modal 의 visible 에,
 *   `closing` 을 입력 차단에 쓴다.
 * - 아래로 끌어 닫기: 잡는 곳(핸들)에 `panHandlers` 를 붙이면 손가락을 따라 내려오고,
 *   92px 넘게 내리거나 빠르게 튕기면 닫힌다(닫힐 때 아주 가벼운 진동).
 * - 화면 모션을 꺼 두면 밀리는 그림 없이 바로 닫힌다(동작은 그대로).
 */
export function useSheetAnimation(visible: boolean, options: SheetAnimationOptions = {}) {
  const preference = useMotionSettings();
  const progress = useRef(new Animated.Value(0)).current;
  const drag = useRef(new Animated.Value(0)).current;
  const [rendered, setRendered] = useState(visible);
  const enabled = preference.ready && preference.animated;
  const onCloseRef = useRef(options.onClose);
  onCloseRef.current = options.onClose;
  const swipeRef = useRef(options.swipeEnabled ?? true);
  swipeRef.current = options.swipeEnabled ?? true;

  useEffect(() => {
    if (visible) {
      setRendered(true);
      drag.setValue(0);
      if (!enabled) {
        progress.setValue(1);
        return undefined;
      }
      progress.setValue(0);
      // 여는 것은 같은 곡선의 timing: 아래에서 올라와 흔들림 없이 앉는다(2026-12-22 패스 9).
      const animation = Animated.timing(progress, {
        toValue: 1,
        duration: motion.sheet,
        easing: STANDARD_EASING,
        useNativeDriver: true,
      });
      animation.start();
      return () => animation.stop();
    }

    // 닫기: 아래로 살짝 빠지며 사라진 뒤 언마운트한다.
    if (!enabled) {
      progress.setValue(0);
      setRendered(false);
      return undefined;
    }
    const animation = Animated.timing(progress, {
      toValue: 0,
      duration: motion.sheetClose,
      easing: STANDARD_EASING,
      useNativeDriver: true,
    });
    animation.start(({ finished }) => {
      if (finished) setRendered(false);
    });
    return () => animation.stop();
  }, [drag, enabled, progress, visible]);

  const settleBack = useCallback(() => {
    Animated.timing(drag, {
      toValue: 0,
      duration: motion.transition,
      easing: STANDARD_EASING,
      useNativeDriver: true,
    }).start();
  }, [drag]);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, gesture) =>
          swipeRef.current && Boolean(onCloseRef.current) && shouldStartSheetDrag(gesture),
        onPanResponderMove: (_, gesture) => {
          if (!enabled) return;
          drag.setValue(Math.max(0, gesture.dy));
        },
        onPanResponderRelease: (_, gesture) => {
          if (!shouldDismissSheet(gesture)) {
            settleBack();
            return;
          }
          hapticLight('select');
          if (!enabled) {
            drag.setValue(0);
            onCloseRef.current?.();
            return;
          }
          Animated.timing(drag, {
            toValue: gesture.dy + 260,
            duration: motion.sheetClose,
            easing: STANDARD_EASING,
            useNativeDriver: true,
          }).start(() => {
            // drag 를 되돌리지 않는다: 시트가 내려간 자리에서 그대로 사라지고,
            // 다음에 열 때 visible 분기가 0으로 되돌린다(되돌리면 화면 밖에서 툭 튀어 오른다).
            onCloseRef.current?.();
          });
        },
        onPanResponderTerminate: () => settleBack(),
        onPanResponderTerminationRequest: () => false,
      }),
    [drag, enabled, settleBack],
  );

  const translateY = Animated.add(
    progress.interpolate({ inputRange: [0, 1], outputRange: [CLOSE_OFFSET, 0] }),
    drag,
  );

  return {
    /** Modal 의 visible 에 넘긴다(닫힘 모션이 끝날 때까지 true). */
    rendered,
    /** 닫히는 중인가. 이 동안에는 시트 안 입력을 막는다. */
    closing: rendered && !visible,
    backdropStyle: { opacity: progress },
    sheetStyle: {
      opacity: progress,
      transform: [{ translateY }],
    },
    /** 시트를 잡는 곳(핸들)에 붙인다. */
    panHandlers: panResponder.panHandlers,
  };
}
