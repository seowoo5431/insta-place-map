import { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { useMotionSettings } from '../hooks/useMotionSettings';
import { useThemeColors } from '../hooks/useTheme';
import { radius, spacing, typography } from '../theme';
import { AppText as Text } from './AppText';

/** 새 장소가 지도에 들어간 순간만 표시. 탭과 카메라 이동을 막지 않는다. */
export function SavePinFeedback() {
  const { animated } = useMotionSettings();
  const colors = useThemeColors();
  const y = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    y.setValue(0);
    if (!animated) return;
    y.setValue(-10);
    const drop = Animated.sequence([
      Animated.timing(y, { toValue: 2, duration: 170, easing: Easing.in(Easing.quad), useNativeDriver: true }),
      Animated.timing(y, { toValue: 0, duration: 110, easing: Easing.out(Easing.quad), useNativeDriver: true }),
    ]);
    drop.start();
    return () => drop.stop();
  }, [animated, y]);
  return (
    <View style={[styles.badge, { backgroundColor: colors.accentSoft }]}
      pointerEvents="none" accessibilityLiveRegion="polite">
      <Animated.View
        style={animated ? { transform: [{ translateY: y }] } : undefined}
        accessible={false} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        <Ionicons name="location" size={15} color={colors.accentIcon} />
      </Animated.View>
      <Text style={[styles.text, { color: colors.accentDark }]}>지도에 담았어요</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start',
    columnGap: spacing.xs, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs,
    borderRadius: radius.pill },
  text: { ...typography.small, fontWeight: '700', flexShrink: 1 },
});
