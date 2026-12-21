import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import { Animated, PanResponder, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import type { Place } from '../api/types';
import { hapticLight } from '../services/haptics';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import { radius, spacing, typography } from '../theme';
import {
  SWIPE_ACTIONS_WIDTH,
  swipeRowReveal,
  swipeRowSettle,
  swipeRowShouldCapture,
} from '../utils/swipeRow';
import { AppText as Text } from './AppText';
import { PressableScale } from './PressableScale';

export interface SwipeablePlaceRowProps {
  place: Place;
  /** 이 행이 열려 있는가. 부모가 한 행만 열리도록 관리한다. */
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onFolder: () => void;
  onDelete: () => void;
  /** 행 본문(PlaceCard). */
  children: ReactNode;
}

/**
 * 담은 곳 목록 행의 왼쪽 스와이프 액션(2026-12-21).
 *
 * 서우 님: 펼친 `담은 곳` 목록에서 각 장소 행을 왼쪽으로 밀면 오른쪽에 `폴더`·`삭제` 두 버튼이
 * 나타나야 한다. 가로 이동이 세로보다 확실히 클 때만(`swipeRowShouldCapture`) 스와이프로 잡아
 * FlatList 세로 스크롤과 싸우지 않는다. 다른 행을 열거나 스크롤하면 부모가 `open` 을 내린다.
 */
export function SwipeablePlaceRow({ place, open, onOpenChange, onFolder, onDelete, children }: SwipeablePlaceRowProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const translateX = useRef(new Animated.Value(open ? -SWIPE_ACTIONS_WIDTH : 0)).current;

  useEffect(() => {
    Animated.timing(translateX, {
      toValue: open ? -SWIPE_ACTIONS_WIDTH : 0,
      duration: 160,
      useNativeDriver: true,
    }).start();
  }, [open, translateX]);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_event, gesture) =>
          swipeRowShouldCapture(gesture.dx, gesture.dy, open),
        onMoveShouldSetPanResponderCapture: (_event, gesture) =>
          swipeRowShouldCapture(gesture.dx, gesture.dy, open),
        onPanResponderGrant: () => {
          translateX.stopAnimation();
        },
        onPanResponderMove: (_event, gesture) => {
          translateX.setValue(swipeRowReveal(gesture.dx, open));
        },
        onPanResponderRelease: (_event, gesture) => {
          const nextOpen = swipeRowSettle(gesture.dx, gesture.vx, open);
          if (nextOpen !== open) {
            hapticLight('select');
            onOpenChange(nextOpen);
            return;
          }
          Animated.timing(translateX, {
            toValue: nextOpen ? -SWIPE_ACTIONS_WIDTH : 0,
            duration: 140,
            useNativeDriver: true,
          }).start();
        },
        onPanResponderTerminate: () => {
          Animated.timing(translateX, {
            toValue: open ? -SWIPE_ACTIONS_WIDTH : 0,
            duration: 140,
            useNativeDriver: true,
          }).start();
        },
        // 스와이프를 잡은 뒤에는 목록 스크롤이 중간에 가로채지 않게 한다.
        onPanResponderTerminationRequest: () => false,
      }),
    [onOpenChange, open, translateX],
  );

  return (
    <View style={styles.wrap}>
      <View
        style={styles.actions}
        pointerEvents={open ? 'auto' : 'none'}
        accessibilityElementsHidden={!open}
        importantForAccessibility={open ? 'auto' : 'no-hide-descendants'}
      >
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel={`${place.name} 폴더에 담기`}
          onPress={() => {
            hapticLight('tap');
            onFolder();
          }}
          style={[styles.action, styles.folderAction]}
        >
          <Ionicons name="folder-outline" size={18} color={colors.accent} />
          <Text kind="tight" style={styles.folderText}>폴더</Text>
        </PressableScale>
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel={`${place.name} 삭제`}
          onPress={() => {
            hapticLight('warning');
            onDelete();
          }}
          style={[styles.action, styles.deleteAction]}
        >
          <Ionicons name="trash-outline" size={18} color={colors.danger} />
          <Text kind="tight" style={styles.deleteText}>삭제</Text>
        </PressableScale>
      </View>
      <Animated.View
        {...panResponder.panHandlers}
        style={[styles.content, { transform: [{ translateX }] }]}
      >
        {children}
      </Animated.View>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  wrap: { position: 'relative', overflow: 'hidden', backgroundColor: colors.surface },
  content: { backgroundColor: colors.surface },
  // 액션 두 개는 행 오른쪽 뒤에 나란히 깔린다(행이 왼쪽으로 밀리면 드러난다).
  // 좌우 여백은 밀려난 카드의 오른쪽 여백(paddingRight 8)과 같은 결로, 카드와 버튼 사이에 숨 쉴 틈을 준다.
  actions: {
    position: 'absolute',
    right: 0,
    top: 0,
    bottom: 0,
    width: SWIPE_ACTIONS_WIDTH,
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: spacing.xs,
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.sm,
  },
  action: {
    flex: 1,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  // 2026-12-21 서우 님 "폴더 삭제 조화": 꽉 찬 빨강 대신 폴더와 같은 연한 틴트 무게로 나란히 둔다.
  folderAction: { backgroundColor: colors.accentSoft },
  folderText: { ...typography.micro, color: colors.accent, fontWeight: '700' },
  deleteAction: { backgroundColor: colors.dangerSoft },
  deleteText: { ...typography.micro, color: colors.danger, fontWeight: '700' },
});
