import { useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Platform, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { useMotionSettings } from '../hooks/useMotionSettings';
import { useThemeColors } from '../hooks/useTheme';
import { radius, spacing, touchSize, typography } from '../theme';
import type { ThemeColors } from '../theme/dark';
import { AppText as Text } from './AppText';
import { PressableScale } from './PressableScale';

type Scene = 'post' | 'share' | 'pin';

const PREVIEW_TITLE: Record<Scene, string> = {
  post: '게시물에서 공유',
  share: '공유 메뉴에서 땅콩 선택',
  pin: '확인하고 저장하면 지도에 핀!',
};

/** 사용 방법 안의 예시. 공유 시트, 저장 API, 위치에는 연결하지 않는다. */
export function GuidePreview() {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { animated } = useMotionSettings();
  const [scene, setScene] = useState<Scene>('post');
  const shareProgress = useRef(new Animated.Value(0)).current;
  const pinProgress = useRef(new Animated.Value(0)).current;
  const useNativeDriver = Platform.OS !== 'web';

  useEffect(() => {
    if (scene !== 'share') return;
    if (!animated) {
      setScene('pin');
      return;
    }
    let active = true;
    const reveal = Animated.timing(shareProgress, {
      toValue: 1, duration: 420, easing: Easing.out(Easing.cubic), useNativeDriver,
    });
    reveal.start(({ finished }) => {
      if (active && finished) setScene('pin');
    });
    return () => {
      active = false;
      reveal.stop();
    };
  }, [animated, scene, shareProgress, useNativeDriver]);

  useEffect(() => {
    if (scene !== 'pin') return;
    if (!animated) {
      pinProgress.setValue(1);
      return;
    }
    const drop = Animated.timing(pinProgress, {
      toValue: 1, duration: 290, easing: Easing.out(Easing.cubic), useNativeDriver,
    });
    drop.start();
    return () => drop.stop();
  }, [animated, pinProgress, scene, useNativeDriver]);

  const play = () => {
    if (scene === 'share') return;
    if (!animated) {
      pinProgress.setValue(1);
      setScene('pin');
      return;
    }
    shareProgress.setValue(0);
    pinProgress.setValue(0);
    setScene('share');
  };
  const busy = scene === 'share';
  const action = scene === 'pin' ? '다시 보기' : busy ? '보는 중' : '공유해 보기';
  const title = !animated && scene === 'pin'
    ? '공유에서 땅콩을 골라 내 지도에 저장'
    : PREVIEW_TITLE[scene];
  const actionLabel = scene === 'pin' ? '공유 예시 다시 보기' : busy ? '공유 예시 재생 중' : '연습: 게시물 공유해 보기';
  useEffect(() => {
    if (scene === 'pin' && Platform.OS === 'ios') {
      AccessibilityInfo.announceForAccessibility('공유 예시가 끝났어요. 실제로 저장하지 않았어요.');
    }
  }, [scene]);

  return (
    <View style={styles.card}>
      <View style={styles.picture} accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {scene === 'post' ? (
          <>
            <Ionicons name="cafe-outline" size={32} color={colors.accentIcon} />
            <View style={styles.gesture}><Ionicons name="share-outline" size={14} color={colors.ink} /></View>
          </>
        ) : scene === 'share' ? (
          <Animated.View style={[styles.sheet, {
            opacity: shareProgress.interpolate({ inputRange: [0, 0.45, 1], outputRange: [0.65, 1, 1] }),
            transform: [{ translateY: shareProgress.interpolate({ inputRange: [0, 0.45, 1], outputRange: [8, 0, 0] }) }],
          }]}>
            <View style={styles.handle} />
            <Ionicons name="bookmark" size={24} color={colors.accentIcon} />
          </Animated.View>
        ) : (
          <>
            <View style={[styles.road, styles.roadOne]} />
            <View style={[styles.road, styles.roadTwo]} />
            <Animated.View style={{ transform: [{ translateY: pinProgress.interpolate({
              inputRange: [0, 0.7, 0.9, 1], outputRange: [-21, 0, -4, 0],
            }) }] }}>
              <Ionicons name="location" size={33} color={colors.accentIcon} />
            </Animated.View>
          </>
        )}
      </View>

      <View style={styles.copy}>
        <Text style={styles.eyebrow}>예시 · 실제 저장 안 됨</Text>
        <Text accessibilityLiveRegion="polite" style={styles.title}>{title}</Text>
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel={actionLabel}
          accessibilityState={{ disabled: busy, busy }}
          disabled={busy}
          onPress={play}
          style={styles.play}
        >
          <Ionicons name={scene === 'pin' ? 'refresh-outline' : 'play-outline'} size={15} color={colors.ink}
            accessible={false} importantForAccessibility="no-hide-descendants" />
          <Text style={styles.playText}>{action}</Text>
        </PressableScale>
      </View>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  card: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.sm,
    borderRadius: radius.lg, backgroundColor: colors.surfaceWarm,
  },
  picture: {
    flexShrink: 0, width: 76, height: 76, alignItems: 'center', justifyContent: 'center',
    overflow: 'hidden', borderRadius: radius.md, backgroundColor: colors.surface,
  },
  gesture: {
    position: 'absolute', bottom: 6, right: 6, padding: 4, borderRadius: radius.sm, backgroundColor: colors.card,
  },
  sheet: {
    height: 53, width: 62, alignItems: 'center', gap: 5, paddingTop: 5,
    borderRadius: radius.sm, backgroundColor: colors.card,
  },
  handle: { width: 16, height: 3, borderRadius: radius.pill, backgroundColor: colors.lineStrong },
  road: { position: 'absolute', width: 102, height: 7, borderRadius: radius.pill, backgroundColor: colors.lineStrong },
  roadOne: { top: 29, transform: [{ rotate: '-24deg' }] },
  roadTwo: { top: 39, transform: [{ rotate: '38deg' }] },
  copy: { flex: 1, minWidth: 0, gap: 2 },
  eyebrow: { ...typography.micro, color: colors.inkSoft },
  title: { ...typography.body, fontWeight: '700', color: colors.ink },
  play: {
    minHeight: touchSize, flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start',
    gap: spacing.xs, paddingRight: spacing.sm,
  },
  playText: { ...typography.small, flexShrink: 1, fontWeight: '700', color: colors.ink },
});
