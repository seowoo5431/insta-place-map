import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { AppText as Text } from './AppText';

import { PressableScale } from './PressableScale';
import { radius, spacing, typography } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';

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
}

/**
 * iOS 스타일 세그먼트 컨트롤.
 *
 * 홈·동선 화면의 알약형 2분할과 달리, 파티 상세처럼 **3개 이상**을 한 줄에 놓을 때 쓴다.
 * 바탕은 옅은 회색 면, 선택된 칸만 흰 면 + 얕은 그림자로 떠 보이게 한다(iOS 기본 모양).
 * 각 칸은 44px 터치 높이를 확보한다.
 */
export function SegmentedControl<K extends string>({
  options,
  value,
  onChange,
  accessibilityLabel,
}: SegmentedControlProps<K>) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <View style={styles.track} accessibilityRole="tablist" accessibilityLabel={accessibilityLabel}>
      {options.map((option) => {
        const on = option.key === value;
        return (
          <PressableScale hitSlop={{ top: 4, bottom: 4 }}
            key={option.key}
            containerStyle={styles.segmentSlot}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            accessibilityLabel={option.label}
            onPress={() => {
              if (!on) onChange(option.key);
            }}
            style={[styles.segment, on ? styles.segmentOn : null]}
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
    padding: 2,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
    gap: 2,
  },
  segmentSlot: { flex: 1 },
  segment: {
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.sm,
    paddingHorizontal: spacing.xs,
  },
  // 선택 칸: 흰 면 + 헤어라인. iOS 세그먼트의 '떠 있는' 느낌만, 그림자는 아주 얕게.
  segmentOn: {
    backgroundColor: colors.surface,
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.08,
    shadowRadius: 2,
    elevation: 1,
  },
  label: { ...typography.body, color: colors.inkSoft, fontWeight: '600' },
  labelOn: { color: colors.ink, fontWeight: '700' },
});
