import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, StyleSheet, View } from 'react-native';
import { AppText as Text } from './AppText';

import { PressableScale } from './PressableScale';
import { motion, radius, spacing, typography, fontFamily } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import { useMotionSettings } from '../hooks/useMotionSettings';
import type { ThemeColors } from '../theme/dark';

import { STANDARD_EASING } from '../theme/easing';

export interface SegmentOption<K extends string> {
  key: K;
  label: string;
}

export interface SegmentedControlProps<K extends string> {
  options: SegmentOption<K>[];
  value: K;
  onChange: (key: K) => void;
  /** 화면 읽기용 이름(예: `파티 보기 방식`). */
  accessibilityLabel?: string;
  /**
   * 2026-12-20 시안(동선 화면): 한 층 슬림한 알약 세그먼트(높이 30px, 바탕 3px 안쪽 여백).
   * 터치 영역은 hitSlop 으로 44px 이상을 유지한다.
   */
  compact?: boolean;
}

/** 바탕 안쪽 여백과 칸 사이 간격 — 흰 thumb 위치를 같은 값으로 계산한다. */
const TRACK_PADDING = 2;
const SEGMENT_GAP = 2;
const COMPACT_TRACK_PADDING = 3;

/**
 * iOS 스타일 세그먼트 컨트롤.
 *
 * 홈·동선 화면의 알약형 2분할과 달리, 파티 상세처럼 **3개 이상**을 한 줄에 놓을 때 쓴다.
 * 바탕은 옅은 회색 면, 선택된 칸만 흰 면 + 얕은 그림자로 떠 보이게 한다(iOS 기본 모양).
 *
 * 2026-12-17 손맛 개편: 흰 thumb 이 칸 사이를 **스프링으로 미끄러진다**(iOS 기본 세그먼트처럼).
 * 예전에는 칸이 즉시 반전돼 어느 쪽으로 옮겼는지 눈이 따라가지 못했다.
 * 모션을 꺼 두면 thumb 이 곧바로 그 칸으로 간다(선택 자체는 언제나 그대로).
 * 각 칸은 44px 터치 높이를 확보한다.
 */
export function SegmentedControl<K extends string>({
  options,
  value,
  onChange,
  accessibilityLabel,
  compact = false,
}: SegmentedControlProps<K>) {
  const colors = useThemeColors();
  const { animated } = useMotionSettings();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const padding = compact ? COMPACT_TRACK_PADDING : TRACK_PADDING;
  const index = Math.max(0, options.findIndex((option) => option.key === value));
  const [trackWidth, setTrackWidth] = useState(0);
  const thumb = useRef(new Animated.Value(index)).current;
  const mounted = useRef(false);

  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true;
      thumb.setValue(index);
      return undefined;
    }
    if (!animated) {
      thumb.setValue(index);
      return undefined;
    }
    const animation = Animated.timing(thumb, { toValue: index, duration: motion.transition, easing: STANDARD_EASING, useNativeDriver: true });
    animation.start();
    return () => animation.stop();
  }, [animated, index, thumb]);

  const slotWidth = trackWidth > 0
    ? Math.max(0, (trackWidth - padding * 2 - SEGMENT_GAP * (options.length - 1)) / Math.max(1, options.length))
    : 0;
  const translateX = Animated.multiply(thumb, slotWidth + SEGMENT_GAP);

  return (
    <View
      style={[styles.track, compact ? styles.trackCompact : null]}
      accessibilityRole="tablist"
      accessibilityLabel={accessibilityLabel}
      onLayout={(event) => setTrackWidth(Math.round(event.nativeEvent.layout.width))}
    >
      {slotWidth > 0 ? (
        <Animated.View
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={[styles.thumb, compact ? styles.thumbCompact : null, { width: slotWidth, top: padding, bottom: padding, left: padding, transform: [{ translateX }] }]}
        />
      ) : null}
      {options.map((option) => {
        const on = option.key === value;
        return (
          <PressableScale hitSlop={{ top: compact ? 8 : 4, bottom: compact ? 8 : 4 }}
            key={option.key}
            containerStyle={styles.segmentSlot}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            accessibilityLabel={option.label}
            hapticKind="select"
            intensity="chip"
            onPress={() => {
              if (!on) onChange(option.key);
            }}
            style={[styles.segment, compact ? styles.segmentCompact : null]}
          >
            <Text kind="tight" style={[styles.label, on ? styles.labelOn : null]} numberOfLines={1}>
              {option.label}
            </Text>
          </PressableScale>
        );
      })}
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  track: {
    flexDirection: 'row',
    padding: TRACK_PADDING,
    borderRadius: radius.control, borderCurve: 'continuous',
    backgroundColor: colors.surfaceWarm,
    gap: SEGMENT_GAP,
  },
  trackCompact: { padding: COMPACT_TRACK_PADDING, borderRadius: radius.control, borderCurve: 'continuous' },
  // 흰 thumb: 선택 칸 뒤에서 미끄러진다. 칸 자체는 투명해 thumb 이 비쳐 보인다.
  thumb: {
    position: 'absolute',
    top: TRACK_PADDING,
    bottom: TRACK_PADDING,
    left: TRACK_PADDING,
    borderRadius: radius.chip, borderCurve: 'continuous',
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
    shadowColor: '#1F1B16',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.06,
    shadowRadius: 3,
    elevation: 1,
  },
  thumbCompact: { borderRadius: 8, borderCurve: 'continuous' },
  segmentSlot: { flex: 1 },
  segment: {
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.chip, borderCurve: 'continuous',
    paddingHorizontal: spacing.xs,
  },
  segmentCompact: { minHeight: 32, borderRadius: 8, borderCurve: 'continuous' },
  label: { ...typography.small, color: colors.inkSoft, fontFamily: fontFamily.medium },
  labelOn: { color: colors.ink, fontFamily: fontFamily.bold },
});
