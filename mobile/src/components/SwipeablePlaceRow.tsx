import { memo, useEffect, useMemo, useRef, type ReactNode } from 'react';
import { Animated, PanResponder, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import type { Place } from '../api/types';
import { hapticLight } from '../services/haptics';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import { fontFamily, motion, typography } from '../theme';
import { STANDARD_EASING } from '../theme/easing';
import {
  SWIPE_ACTIONS_WIDTH,
  SWIPE_ACTION_WIDTH,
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
 * 담은 곳 목록 행의 왼쪽 스와이프 액션(2026-12-21, 2026-12-22 개편).
 *
 * 서우 님: 펼친 `담은 곳` 목록에서 각 장소 행을 왼쪽으로 밀면 오른쪽에 `폴더`·`삭제` 두 버튼이
 * 나타나야 한다. 가로 이동이 세로보다 확실히 클 때만(`swipeRowShouldCapture`) 스와이프로 잡아
 * FlatList 세로 스크롤과 싸우지 않는다. 다른 행을 열거나 스크롤하면 부모가 `open` 을 내린다.
 *
 * 2026-12-22 `0.2.0 (1621)` 스크린샷 수정: 버튼이 약 20px 폭의 세로 알약 두 개로 찌그러져
 * 떠 보였다. 원인은 `PressableScale` 이 `style` 을 **안쪽 Animated.View** 에 넣기 때문에
 * `flex: 1` 이 바깥 터치 영역(행의 직접 자식)에 닿지 않았던 것 — 바깥은 내용 폭(20px)만큼만
 * 차지하고 144px 컨테이너의 왼쪽에 몰려 앉았다.
 * - 폭은 `containerStyle`(바깥 Pressable)로 주고, 안쪽 `style` 은 꽉 채우는 면만 맡긴다.
 * - 각 버튼은 76px 고정 폭(`SWIPE_ACTION_WIDTH`)을 꽉 채우고, 두 블록이 합쳐 152px.
 * - 행 높이를 꽉 채우는 풀블리드 블록을 행 오른쪽 끝에 붙이고(여백·둥근 모서리 없음),
 *   사이는 2px 흰 틈으로 나눈다(iOS 스와이프 액션의 결).
 */
export const SwipeablePlaceRow = memo(function SwipeablePlaceRow({ place, open, onOpenChange, onFolder, onDelete, children }: SwipeablePlaceRowProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const translateX = useRef(new Animated.Value(open ? -SWIPE_ACTIONS_WIDTH : 0)).current;

  useEffect(() => {
    Animated.timing(translateX, {
      toValue: open ? -SWIPE_ACTIONS_WIDTH : 0,
      duration: motion.transition,
      easing: STANDARD_EASING,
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
            duration: motion.press,
            easing: STANDARD_EASING,
            useNativeDriver: true,
          }).start();
        },
        onPanResponderTerminate: () => {
          Animated.timing(translateX, {
            toValue: open ? -SWIPE_ACTIONS_WIDTH : 0,
            duration: motion.press,
            easing: STANDARD_EASING,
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
          containerStyle={styles.actionSlot}
          style={[styles.action, styles.folderAction]}
        >
          <Ionicons name="folder-outline" size={20} color={colors.ink} />
          <Text kind="tight" style={styles.folderText}>폴더</Text>
        </PressableScale>
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel={`${place.name} 삭제`}
          onPress={() => {
            hapticLight('warning');
            onDelete();
          }}
          containerStyle={[styles.actionSlot, styles.deleteSlot]}
          style={[styles.action, styles.deleteAction]}
        >
          <Ionicons name="trash-outline" size={20} color={colors.onPrimary} />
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
});

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  wrap: { position: 'relative', overflow: 'hidden', backgroundColor: colors.surface },
  content: { backgroundColor: colors.surface },
  // 액션 두 개는 행 오른쪽 뒤에 나란히 깔린다(행이 왼쪽으로 밀리면 드러난다).
  // 여백 없이 행 높이를 꽉 채우고 오른쪽 끝에 딱 붙인다(152px = 76px * 2).
  actions: {
    position: 'absolute',
    right: 0,
    top: 0,
    bottom: 0,
    width: SWIPE_ACTIONS_WIDTH,
    flexDirection: 'row',
    alignItems: 'stretch',
    backgroundColor: colors.surface,
  },
  // 폭·높이는 바깥 터치 영역(PressableScale containerStyle)이 정한다 — 안쪽 style 에 넣으면 찌그러진다.
  actionSlot: { width: SWIPE_ACTION_WIDTH },
  // 두 버튼 사이 2px 흰 틈(iOS 스와이프 블록 사이 구분).
  deleteSlot: { borderLeftWidth: 2, borderLeftColor: colors.surface },
  // 안쪽 면: 터치 영역을 꽉 채우고 아이콘·글씨를 가운데 정렬.
  action: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  // 2026-12-22 언슬롭 1차: 폴더는 중립 회색 면 + 잉크 글씨, 삭제는 단색 danger + 흰 글씨.
  folderAction: { backgroundColor: colors.surfaceMuted },
  folderText: { ...typography.small, color: colors.ink, fontFamily: fontFamily.bold },
  deleteAction: { backgroundColor: colors.danger },
  deleteText: { ...typography.small, color: colors.onPrimary, fontFamily: fontFamily.bold },
});
