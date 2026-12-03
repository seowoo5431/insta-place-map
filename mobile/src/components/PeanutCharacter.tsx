import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Image,
  Pressable,
  StyleSheet,
  View,
  type ImageSourcePropType,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import {
  BLINK_MIN_INTERVAL,
  BREATHE_DURATION,
  DANCE_BOUNCE_Y,
  DANCE_REPEAT_INTERVAL,
  DANCE_SHIFT_X,
  DANCE_SQUASH_X,
  DANCE_START_DELAY,
  DANCE_STRETCH_Y,
  DANCE_SWAY_DEG,
  danceTimeline,
  shouldDance,
  BREATHE_RISE,
  BREATHE_SCALE,
  ENTER_FROM_SCALE,
  ENTER_SPRING,
  IDLE_SWAY_DEG,
  PLANT_JUMP_Y,
  PLANT_POP,
  PLANT_TILT_DEG,
  PRESS_SCALE,
  PRESS_SPRING,
  RELEASE_SPRING,
  SEARCH_PEEK_Y,
  SEARCH_SHIFT_X,
  SEARCH_TILT_DEG,
  TAP_POP_SCALE,
  TAP_WIGGLE_DEG,
  blinkTimeline,
  nextBlinkDelay,
  shouldBlink,
  shouldAnimateCharacter,
  tapTimeline,
} from '../services/characterAnimation';

/**
 * 땅콩 캐릭터 — 광택 나는 3D 땅콩(글로시 옐로).
 *
 * - 상태: `idle`(숨쉬기 + 눈 깜빡임) · `searching`(돋보기 들고 기웃) ·
 *   `planting`(반짝이와 함께 환호) · `calm_error`(걱정스러운 표정으로 차분히 알림).
 * - 그림은 `assets/peanut-*.png` 3D 클레이 렌더(512×512 투명 PNG)를 그대로 쓴다.
 * - 눈 깜빡임: `idle` 에서만 2.5~3.5초 간격으로 140ms 동안 `blink` 컷으로 바뀐다.
 *   두 그림을 항상 같이 띄워 두고 투명도만 바꾸므로, 바뀌는 순간 그림이 깜박이지 않는다.
 * - 움직임은 `scale`·`rotate`·`translate`·`opacity` 만 쓴다(네이티브 드라이버).
 * - 상태가 바뀔 때와 손가락으로 눌렀다 뗄 때 스프링으로 튄다. 상시 움직임은
 *   숨쉬기(1.6초에 1.07배·5px) + 좌우 갸우뚱(±2.2도)으로 **마이크로**하게 둔다.
 * - `searching` 은 돋보기를 든 채 좌우로 기웃(±3px·±4도·4px 들썩), `planting` 은 10px 점프와
 *   8% 부풀기로 환호한다. `calm_error` 는 움직이지 않는다(차분한 안내).
 * - `dance` 를 켜면 첫 화면에서 0.5초 서 있다가 1.6초 엉덩이춤(좌우 스웨이 + 바운스 +
 *   스쿼시-스트레치)을 추고, 멈춘 뒤 4.5초마다 다시 춘다.
 * - 손가락으로 탭하면 즉시 8% 부풀며 ±6도 흔드는 반응(520ms)을 한 번 한다.
 * - 기기 '동작 줄이기'(`AccessibilityInfo.isReduceMotionEnabled`)가 켜져 있으면
 *   `animated` 와 무관하게 아무것도 움직이지 않는다(그림만 그린다).
 * - 작은 표식(48px 미만)과 72px 미만 idle은 정적이다. 성공 반응은 한 번만 재생한다.
 * - `animated=false` 면 같은 그림을 정지 상태로 그린다.
 * - 애니메이션은 장식이라, 재생이 끝나기를 기다리게 만들지 않는다(호출부가 기다리지 않음).
 */
export type PeanutState = 'idle' | 'searching' | 'planting' | 'calm_error';

export interface PeanutRenderContext {
  state: PeanutState;
  size: number;
  animated: boolean;
  /** 지금 눈을 감은 컷을 보여 주는 중인지(커스텀 렌더러용). */
  blinking: boolean;
}

export interface PeanutCharacterProps {
  state: PeanutState;
  /** 그림 한 변의 크기(px). 기본 96. */
  size?: number;
  /** 실제로 움직일지. 기기 동작 줄이기 + 사용자 토글을 합친 값. */
  animated?: boolean;
  style?: StyleProp<ViewStyle>;
  /** 다른 그림·Lottie 로 바꿀 때 쓰는 상태별 렌더러. */
  renderState?: Partial<Record<PeanutState, (context: PeanutRenderContext) => React.ReactNode>>;
  /**
   * 첫 화면에서 한 번 **엉덩이춤**(로그인·회원가입 화면). 0.9초 서 있다가
   * 좌우 스웨이 + 바운스 + 스쿼시-스트레치로 1.2초 춘다. 동작 줄이기면 추지 않는다.
   */
  dance?: boolean;
  /** 화면 낭독기 설명. 없으면 상태별 기본 문구. */
  accessibilityLabel?: string;
  /** 옆 안내 글이 의미를 모두 전달할 때 중복 낭독을 피한다. */
  decorative?: boolean;
}

export const PEANUT_STATE_LABELS: Record<PeanutState, string> = {
  idle: '땅콩 캐릭터가 쉬고 있어요.',
  searching: '땅콩 캐릭터가 돋보기로 장소를 찾고 있어요.',
  planting: '땅콩 캐릭터가 반짝이며 기뻐해요.',
  calm_error: '땅콩 캐릭터가 걱정스러운 표정으로 알려 주고 있어요. 실패 원인은 옆 안내 글을 참고하세요.',
};

/** 상태별 그림. 같은 캐릭터를 같은 크기·같은 여백으로 잘라 두었다. */
export const PEANUT_STATE_IMAGES: Record<PeanutState, ImageSourcePropType> = {
  idle: require('../../assets/peanut-idle.png'),
  searching: require('../../assets/peanut-searching.png'),
  planting: require('../../assets/peanut-planting.png'),
  calm_error: require('../../assets/peanut-error.png'),
};

/**
 * 눈을 감은 컷. `idle` 과 같은 구도·같은 몸통이고 두 눈만 감고 웃는다.
 * 같은 `<View>` 안에 늘 올려 두고 투명도만 바꾸므로, 깜빡일 때 이미지가 새로 뜨지 않는다.
 */
export const PEANUT_BLINK_IMAGE: ImageSourcePropType = require('../../assets/peanut-blink.png');

/** 기기 '동작 줄이기' 설정. 캐릭터가 스스로도 확인해, 호출부가 놓쳐도 움직이지 않게 한다. */
function useSystemReduceMotion(): boolean {
  const [reduceMotion, setReduceMotion] = useState(true);

  useEffect(() => {
    let cancelled = false;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((value) => {
        if (!cancelled) setReduceMotion(Boolean(value));
      })
      .catch(() => {
        /* 읽지 못하면 움직임을 줄이는 기본값을 유지한다. */
      });
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', (value) => {
      setReduceMotion(Boolean(value));
    });
    return () => {
      cancelled = true;
      subscription.remove();
    };
  }, []);

  return reduceMotion;
}

export function PeanutCharacter({
  state,
  size = 96,
  animated = true,
  style,
  renderState,
  dance = false,
  accessibilityLabel,
  decorative = false,
}: PeanutCharacterProps) {
  const systemReduceMotion = useSystemReduceMotion();
  const live = shouldAnimateCharacter(state, size, animated, systemReduceMotion);

  const enter = useRef(new Animated.Value(0)).current;
  const clock = useRef(new Animated.Value(0)).current;
  const blink = useRef(new Animated.Value(0)).current;
  const press = useRef(new Animated.Value(0)).current;
  // 엉덩이춤: 0=제자리, 0→1/1→0 을 왕복하며 좌우 스웨이.
  const danceClock = useRef(new Animated.Value(0)).current;
  // 탭 반응: 0=제자리, 1=한 번 톡 튀어 오른 상태.
  const tap = useRef(new Animated.Value(0)).current;
  const [blinking, setBlinking] = useState(false);

  // 상태 진입: 작게 시작해 스프링으로 제자리까지 튄다.
  useEffect(() => {
    if (!live) {
      enter.setValue(1);
      return;
    }
    enter.setValue(0);
    Animated.spring(enter, { toValue: 1, ...ENTER_SPRING, useNativeDriver: true }).start();
  }, [enter, live, state]);

  // 상시 루프(숨쉬기·기웃거림·환호). `calm_error` 는 움직이지 않는다.
  useEffect(() => {
    clock.setValue(0);
    if (!live) return;

    let loop: Animated.CompositeAnimation | null = null;
    if (state === 'idle') {
      loop = Animated.loop(
        Animated.sequence([
          Animated.timing(clock, {
            toValue: 1,
            duration: BREATHE_DURATION,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
          Animated.timing(clock, {
            toValue: 0,
            duration: BREATHE_DURATION,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
        ]),
      );
    } else if (state === 'searching') {
      loop = Animated.loop(
        Animated.sequence([
          Animated.timing(clock, { toValue: 1, duration: 900, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
          Animated.timing(clock, { toValue: 0, duration: 900, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
        ]),
      );
    } else if (state === 'planting') {
      // 저장 성공은 한 번만 반응하고 멈춰 다음 행동을 방해하지 않는다.
      loop = Animated.sequence([
        Animated.timing(clock, { toValue: 1, duration: 420, easing: Easing.out(Easing.quad), useNativeDriver: true }),
        Animated.timing(clock, { toValue: 0, duration: 620, easing: Easing.in(Easing.quad), useNativeDriver: true }),
      ]);
    }

    loop?.start();
    return () => {
      loop?.stop();
      clock.stopAnimation();
    };
  }, [clock, live, state]);

  // 엉덩이춤: 로그인·가입 화면에서 0.5초 서 있다가 1.6초 춘다. 그 뒤 4.5초마다 다시 춘다.
  useEffect(() => {
    danceClock.setValue(0);
    if (!shouldDance(dance, state, live)) return;

    let cancelled = false;
    let animation: Animated.CompositeAnimation | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const schedule = (delay: number) => {
      timer = setTimeout(() => {
        if (cancelled) return;
        animation = Animated.sequence(
          danceTimeline().map((step) =>
            Animated.timing(danceClock, {
              toValue: step.toValue,
              duration: step.duration,
              // 박자마다 살짝 튕기듯 멈춘다(스웨이 끝에서 힙을 흔드는 느낌).
              easing: Easing.inOut(Easing.cubic),
              useNativeDriver: true,
            }),
          ),
        );
        animation.start(({ finished }) => {
          if (cancelled) return;
          // 다 췄으면 제자리(숨쉬기)로 돌아갔다가, 잠시 뒤 다시 춘다.
          danceClock.setValue(0);
          if (finished) schedule(DANCE_REPEAT_INTERVAL);
        });
      }, delay);
    };

    schedule(DANCE_START_DELAY);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      animation?.stop();
      danceClock.setValue(0);
    };
  }, [dance, danceClock, live, state]);

  // 탭 반응: 즉시 한 번 톡 튀며 반갑게 흔든다(동작 줄이기면 조용히 넘어간다).
  const reactToTap = useCallback(() => {
    if (!live) return;
    tap.stopAnimation();
    tap.setValue(0);
    const animation = Animated.sequence(
      tapTimeline().map((step) =>
        Animated.timing(tap, {
          toValue: step.toValue,
          duration: step.duration,
          easing: step.toValue === 1 ? Easing.out(Easing.cubic) : Easing.inOut(Easing.quad),
          useNativeDriver: true,
        }),
      ),
    );
    animation.start(({ finished }) => {
      if (finished) tap.setValue(0);
    });
  }, [live, tap]);

  // 눈 깜빡임: idle 에서만 3.5~4.5초 사이 간격으로 한 번씩.
  useEffect(() => {
    blink.setValue(0);
    setBlinking(false);
    if (!shouldBlink(state, live)) return;

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let animation: Animated.CompositeAnimation | null = null;

    const schedule = () => {
      timer = setTimeout(() => {
        if (cancelled) return;
        setBlinking(true);
        animation = Animated.sequence(
          blinkTimeline().map((step) =>
            step.kind === 'hold'
              ? Animated.delay(step.duration)
              : Animated.timing(blink, {
                  toValue: step.toValue,
                  duration: step.duration,
                  easing: Easing.linear,
                  useNativeDriver: true,
                }),
          ),
        );
        animation.start(({ finished }) => {
          if (cancelled) return;
          setBlinking(false);
          if (finished) schedule();
        });
      }, nextBlinkDelay());
    };

    schedule();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      animation?.stop();
      blink.setValue(0);
    };
  }, [blink, live, state]);

  const handlePressIn = useCallback(() => {
    if (!live) return;
    Animated.spring(press, { toValue: 1, ...PRESS_SPRING, useNativeDriver: true }).start();
  }, [live, press]);

  const handlePressOut = useCallback(() => {
    if (!live) return;
    Animated.spring(press, { toValue: 0, ...RELEASE_SPRING, useNativeDriver: true }).start();
  }, [live, press]);

  const bodyStyle = useMemo<Animated.WithAnimatedValue<ViewStyle>>(() => {
    if (!live) {
      return { opacity: 1, transform: state === 'calm_error' ? [{ rotate: '-2deg' }] : [{ scale: 1 }] };
    }

    const scaleIn = enter.interpolate({ inputRange: [0, 1], outputRange: [ENTER_FROM_SCALE, 1] });
    const pressScale = press.interpolate({ inputRange: [0, 1], outputRange: [1, 1 - PRESS_SCALE] });
    const breathe = clock.interpolate({ inputRange: [0, 1], outputRange: [1, BREATHE_SCALE] });
    const rise = clock.interpolate({ inputRange: [0, 1], outputRange: [0, -BREATHE_RISE] });
    // idle: 숨쉬기와 같은 박자로 아주 가볍게 갸우뚱(±2.2도).
    const idleSway = clock.interpolate({
      inputRange: [0, 1],
      outputRange: [`-${IDLE_SWAY_DEG}deg`, `${IDLE_SWAY_DEG}deg`],
    });
    // searching: 돋보기를 든 채 좌우로 기웃(±3px·±4도)하며 4px 들썩.
    const searchX = clock.interpolate({ inputRange: [0, 1], outputRange: [0, SEARCH_SHIFT_X] });
    const searchRotate = clock.interpolate({
      inputRange: [0, 1],
      outputRange: ['0deg', `${SEARCH_TILT_DEG}deg`],
    });
    const searchY = clock.interpolate({
      inputRange: [0, 0.5, 1],
      outputRange: [0, -SEARCH_PEEK_Y, 0],
    });
    // 탭: 8% 부풀며 ±6도 흔든다.
    const tapScale = tap.interpolate({ inputRange: [0, 1], outputRange: [1, 1 + TAP_POP_SCALE] });
    const tapRotate = tap.interpolate({
      inputRange: [0, 1],
      outputRange: ['0deg', `${TAP_WIGGLE_DEG}deg`],
    });

    // 엉덩이춤 키프레임: 0.25 오른쪽 끝, 0.75 왼쪽 끝(박자마다 두 번 튄다).
    const danceX = danceClock.interpolate({ inputRange: [0, 0.25, 0.5, 0.75, 1], outputRange: [0, DANCE_SHIFT_X, 0, -DANCE_SHIFT_X, 0] });
    const danceRotate = danceClock.interpolate({
      inputRange: [0, 0.25, 0.5, 0.75, 1],
      outputRange: ['0deg', `${DANCE_SWAY_DEG}deg`, '0deg', `${-DANCE_SWAY_DEG}deg`, '0deg'],
    });
    const danceY = danceClock.interpolate({
      inputRange: [0, 0.25, 0.5, 0.75, 1],
      outputRange: [0, -DANCE_BOUNCE_Y, 0, -DANCE_BOUNCE_Y, 0],
    });
    const danceScaleX = danceClock.interpolate({
      inputRange: [0, 0.25, 0.5, 0.75, 1],
      outputRange: [1, 1 - DANCE_SQUASH_X, 1, 1 - DANCE_SQUASH_X, 1],
    });
    const danceScaleY = danceClock.interpolate({
      inputRange: [0, 0.25, 0.5, 0.75, 1],
      outputRange: [1, 1 + DANCE_STRETCH_Y, 1, 1 + DANCE_STRETCH_Y, 1],
    });

    switch (state) {
      case 'searching':
        return {
          opacity: enter,
          transform: [
            { scale: scaleIn },
            { scale: pressScale },
            { scale: tapScale },
            { translateX: searchX },
            { translateY: searchY },
            { rotate: searchRotate },
            { rotate: tapRotate },
          ],
        };
      case 'planting':
        return {
          opacity: enter,
          transform: [
            { scale: scaleIn },
            { scale: pressScale },
            { scale: tapScale },
            { scale: clock.interpolate({ inputRange: [0, 1], outputRange: [1, 1 + PLANT_POP] }) },
            { translateY: clock.interpolate({ inputRange: [0, 1], outputRange: [0, -PLANT_JUMP_Y] }) },
            {
              rotate: clock.interpolate({
                inputRange: [0, 1],
                outputRange: ['0deg', `${PLANT_TILT_DEG}deg`],
              }),
            },
            { rotate: tapRotate },
          ],
        };
      case 'calm_error':
        return {
          opacity: enter,
          transform: [
            { scale: scaleIn },
            { scale: pressScale },
            { scale: tapScale },
            { rotate: '-2.5deg' },
            { translateY: enter.interpolate({ inputRange: [0, 1], outputRange: [4, 0] }) },
          ],
        };
      default:
        return {
          opacity: enter,
          transform: [
            { scale: scaleIn },
            { scale: breathe },
            { scale: pressScale },
            { scale: tapScale },
            { translateX: danceX },
            { translateY: rise },
            { translateY: danceY },
            { rotate: idleSway },
            { rotate: danceRotate },
            { rotate: tapRotate },
            { scaleX: danceScaleX },
            { scaleY: danceScaleY },
          ],
        };
    }
  }, [clock, danceClock, enter, live, press, state, tap]);

  const custom = renderState?.[state];

  return (
    <View
      accessible={!decorative}
      accessibilityElementsHidden={decorative}
      importantForAccessibility={decorative ? "no-hide-descendants" : "auto"}
      accessibilityRole={decorative ? undefined : "image"}
      accessibilityLabel={decorative ? undefined : accessibilityLabel ?? PEANUT_STATE_LABELS[state]}
      style={[{ width: size, height: size }, style]}
    >
      {custom ? (
        custom({ state, size, animated: live, blinking })
      ) : (
        <Animated.View style={[StyleSheet.absoluteFill, styles.body, bodyStyle]}>
          <Pressable
            onPressIn={handlePressIn}
            onPressOut={handlePressOut}
            onPress={reactToTap}
            // 캐릭터는 장식이다. 누르면 반응만 하고, 화면 이동·저장은 하지 않는다.
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={styles.fill}
          >
            <Image source={PEANUT_STATE_IMAGES[state]} style={styles.image} resizeMode="contain" accessibilityIgnoresInvertColors />
            <Animated.Image
              source={PEANUT_BLINK_IMAGE}
              style={[StyleSheet.absoluteFill, styles.image, { opacity: blink }]}
              resizeMode="contain"
              accessibilityIgnoresInvertColors
            />
          </Pressable>
        </Animated.View>
      )}
    </View>
  );
}

/** 첫 깜빡임까지의 기본 간격(테스트·문서용). */
export const PEANUT_FIRST_BLINK_MIN_MS = BLINK_MIN_INTERVAL;

const styles = StyleSheet.create({
  body: { alignItems: 'center', justifyContent: 'center' },
  fill: { width: '100%', height: '100%' },
  image: { width: '100%', height: '100%' },
});
