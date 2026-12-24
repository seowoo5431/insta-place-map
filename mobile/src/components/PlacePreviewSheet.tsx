import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Animated, PanResponder, ScrollView, StyleSheet, View } from 'react-native';

import { useMotionSettings } from '../hooks/useMotionSettings';
import { motion, radius, shadow, spacing } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import { placeSheetSwipe } from '../utils/homeSheet';
import { previewSheetSizing } from '../utils/previewSheetLayout';

import { STANDARD_EASING } from '../theme/easing';

interface Props {
  availableHeight: number;
  expanded: boolean;
  closing: boolean;
  header: ReactNode;
  details: ReactNode;
  footer?: ReactNode;
  onExpandedChange: (expanded: boolean) => void;
  onCloseRequest: () => void;
  onDismissed: () => void;
  onHeightSettled: (height: number) => void;
  /**
   * 헤더를 좌우로 스와이프했을 때(핀터레스트 감성 3번). 넘기면 부모가 다음/이전 장소를
   * 골라 카드와 지도 선택 핀을 함께 바꾼다. 없으면 스와이프를 받지 않는다.
   */
  onSwipe?: (direction: 'next' | 'prev') => void;
  /**
   * 접힌(작은 카드) 상태에서도 푸터를 보여 줄지.
   * - `false`(저장한 장소): 작은 카드에는 사진·이름·주소·닫기만 두고, 다녀왔어요·길찾기는 펼쳤을 때만
   *   보여 준다. 푸터는 그대로 마운트해 두고 아래로 밀어 숨기므로 접고 펼 때 튀지 않는다.
   * - `true`(지도에서 찍은 지점): 담기 버튼이 유일한 행동이라 접힌 상태에서도 그대로 둔다.
   *   다만 2026-12-13 부터 지도 이름표(저장 안 된 곳)의 담기·길찾기 버튼은 **작은 카드 안**으로
   *   옮겼다. 그래서 이 값은 사실상 쓰지 않고, 켜 두더라도 접힌 시트가 버튼만 남지 않게
   *   머리말 높이를 항상 확보한다(`previewSheetSizing`).
   */
  keepFooterCollapsed?: boolean;
}

export function PlacePreviewSheet({ availableHeight, expanded, closing, header, details, footer, onExpandedChange,
  onCloseRequest, onDismissed, onHeightSettled, onSwipe, keepFooterCollapsed = false }: Props) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { animated } = useMotionSettings();
  const [headerHeight, setHeaderHeight] = useState(0);
  const [footerHeight, setFooterHeight] = useState(0);
  const [keepDetails, setKeepDetails] = useState(expanded);
  const [settleCount, setSettleCount] = useState(0);
  const progress = useRef(new Animated.Value(expanded ? 0 : 1)).current;
  // 좌우 스와이프 중 카드가 손끝을 살짝 따라가는 정도.
  const swipeX = useRef(new Animated.Value(0)).current;
  const drag = useRef({ start: 1, dy: 0, active: false });
  const releaseVelocity = useRef(0);
  const scrollY = useRef(0);
  const reportedHeight = useRef(false);
  const footerInCompact = Boolean(footer) && keepFooterCollapsed;
  // 2026-12-13: 시트 높이는 `previewSheetLayout.ts` 한 곳에서 계산한다.
  // 측정값이 0·NaN 이거나 컨테이너가 비정상으로 작아도 **머리말(이름·사진)이 들어가는 높이**를
  // 항상 확보해, 푸터(버튼)만 덩그러니 남는 화면이 나오지 않는다.
  const sizing = previewSheetSizing({
    availableHeight,
    headerHeight,
    footerHeight,
    footerInCompact,
    fallbackAvailableHeight: 480,
  });
  const compactHeight = sizing.compactHeight;
  const fullHeight = sizing.fullHeight;
  const travel = sizing.travel;
  const hideProgress = sizing.hideProgress;
  // 접힌 동안 푸터를 아래로 밀어 숨긴다(마운트는 유지해 펼 때 바로 제자리에 온다).
  const footerHidden = Boolean(footer) && !keepFooterCollapsed && !expanded;
  const measured = headerHeight > 0 && (!footer || footerHeight > 0);
  const canExpand = Boolean(details);

  useEffect(() => {
    if (expanded) setKeepDetails(true);
    else scrollY.current = 0;
    if (drag.current.active) return;
    const target = closing ? hideProgress : expanded ? 0 : 1;
    const restingHeight = expanded ? fullHeight : compactHeight;
    if (measured && !reportedHeight.current && !closing) {
      reportedHeight.current = true;
      onHeightSettled(restingHeight);
    }
    const finish = () => {
      if (closing) { onDismissed(); return; }
      if (measured) onHeightSettled(restingHeight);
      if (!expanded) setKeepDetails(false);
    };
    if (!animated) {
      progress.setValue(target);
      finish();
      return;
    }
    const velocity = releaseVelocity.current;
    releaseVelocity.current = 0;
    const animation = Animated.timing(progress, { toValue: target, duration: closing ? motion.sheetClose : motion.sheet,
      easing: STANDARD_EASING, useNativeDriver: true });
    animation.start(({ finished }) => { if (finished) finish(); });
    return () => animation.stop();
  }, [animated, closing, compactHeight, expanded, fullHeight, hideProgress, measured, onDismissed, onHeightSettled, progress, settleCount]);

  const responder = useMemo(() => {
    const follow = (dy: number) => {
      if (animated) progress.setValue(Math.max(0, Math.min(hideProgress, drag.current.start + dy / travel)));
    };
    const settle = () => {
      drag.current.active = false;
      setSettleCount((count) => count + 1);
    };
    return PanResponder.create({
      onMoveShouldSetPanResponderCapture: (_event, { dx, dy }) => !closing && Math.abs(dy) > 8
        && Math.abs(dy) > Math.abs(dx) * 1.35 && (!expanded || (dy > 0 && scrollY.current <= 0)),
      onPanResponderGrant: () => {
        const currentDrag = { active: true, start: expanded ? 0 : 1, dy: 0 };
        drag.current = currentDrag;
        progress.stopAnimation((position) => {
          if (drag.current !== currentDrag || !currentDrag.active) return;
          currentDrag.start = position;
          follow(currentDrag.dy);
        });
      },
      onPanResponderMove: (_event, { dy }) => { drag.current.dy = dy; follow(dy); },
      onPanResponderRelease: (_event, { dy, vy }) => {
        drag.current.active = false;
        releaseVelocity.current = Math.max(-4, Math.min(4, vy * 1000 / travel));
        const action = placeSheetSwipe(expanded, dy, vy);
        if (action === 'dismiss') onCloseRequest();
        else if ((action === 'expand' && canExpand) || action === 'collapse') onExpandedChange(action === 'expand');
        else settle();
      },
      onPanResponderTerminate: settle,
    });
  }, [animated, canExpand, closing, expanded, hideProgress, onCloseRequest, onExpandedChange, progress, travel]);

  /**
   * 헤더 좌우 스와이프. 세로 드래그(접기·펴기)와 싸우지 않게 가로가 더 클 때만 받고,
   * 44px 이상 움직였을 때만 넘긴다. 사진 갤러리(가로 스크롤)는 본문 안에 있어 영향받지 않는다.
   */
  const pager = useMemo(() => {
    const reset = () => {
      if (!animated) { swipeX.setValue(0); return; }
      Animated.timing(swipeX, { toValue: 0, duration: motion.transition, easing: STANDARD_EASING, useNativeDriver: true }).start();
    };
    return PanResponder.create({
      onMoveShouldSetPanResponder: (_event, gesture) => Boolean(onSwipe)
        && !closing && Math.abs(gesture.dx) > 12 && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 1.4,
      onPanResponderMove: (_event, gesture) => {
        if (animated && onSwipe) swipeX.setValue(Math.max(-56, Math.min(56, gesture.dx * 0.35)));
      },
      onPanResponderRelease: (_event, gesture) => {
        reset();
        if (!onSwipe || Math.abs(gesture.dx) < 44) return;
        onSwipe(gesture.dx < 0 ? 'next' : 'prev');
      },
      onPanResponderTerminate: reset,
    });
  }, [animated, closing, onSwipe, swipeX]);

  const panelOffset = progress.interpolate({ inputRange: [0, 1, hideProgress], outputRange: [0, travel, fullHeight + spacing.lg], extrapolate: 'clamp' });
  // 펼친 자리(progress 0)에서는 0, 접힌 자리(1)에서는 푸터 높이만큼 내려 화면 밖으로 보낸다.
  // 접고 펴는 스프링과 같이 움직이므로 도중에 튀지 않는다.
  const footerRest = keepFooterCollapsed ? 0 : footerHeight + spacing.sm;
  const footerOffset = progress.interpolate({
    inputRange: [0, 1, hideProgress], outputRange: [0, footerRest, footerHeight + spacing.lg], extrapolate: 'clamp',
  });

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents={closing ? 'none' : 'box-none'}
      accessibilityElementsHidden={closing} importantForAccessibility={closing ? 'no-hide-descendants' : 'auto'}>
      <Animated.View {...responder.panHandlers} style={[styles.panel, { height: fullHeight, transform: [{ translateY: panelOffset }] }]}>
        <Animated.View {...(onSwipe ? pager.panHandlers : {})}
          style={{ transform: [{ translateX: swipeX }] }}
          onLayout={(event) => setHeaderHeight(Math.ceil(event.nativeEvent.layout.height))}>
          <View style={styles.gripArea} importantForAccessibility="no">
            <View style={styles.grip} />
          </View>
          <View style={styles.header}>{header}</View>
        </Animated.View>
        {expanded || keepDetails ? <ScrollView style={{ marginBottom: footer ? footerHeight + spacing.sm : spacing.md }}
          contentContainerStyle={styles.details}
          scrollIndicatorInsets={{ bottom: footer ? footerHeight : 0 }}
          accessibilityElementsHidden={!expanded} importantForAccessibility={expanded ? 'auto' : 'no-hide-descendants'}
          scrollEventThrottle={32} onScroll={(event) => { scrollY.current = event.nativeEvent.contentOffset.y; }}
          keyboardShouldPersistTaps="handled">
          {details}
        </ScrollView> : null}
      </Animated.View>
      {footer ? <Animated.View onLayout={(event) => setFooterHeight(Math.ceil(event.nativeEvent.layout.height))}
        accessibilityElementsHidden={footerHidden} importantForAccessibility={footerHidden ? 'no-hide-descendants' : 'auto'}
        style={[styles.footer, { transform: [{ translateY: footerOffset }] }]}>{footer}</Animated.View> : null}
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  // 2026-12-20 시안: 지도 하단 카드 — 모서리 28px, 테두리 선 없이 그늘로만 띄운다.
  panel: { position: 'absolute', bottom: 0, left: 0, right: 0, backgroundColor: colors.surface,
    borderTopLeftRadius: radius.sheet, borderTopRightRadius: radius.sheet, ...shadow.md, elevation: 0,
    // 2026-12-17: 접힌 카드 내용이 시트 밑변을 넘치면 화면(overflow hidden) 끝에서 뚝 잘려
    // 광고 자리와 맞닿아 '광고가 카드를 덮은 것'처럼 보였다. 시트 안에서 둥글게 잘라 낸다.
    overflow: 'hidden' },
  gripArea: { alignItems: 'center', justifyContent: 'center', height: 16 },
  grip: { width: 40, height: 4, borderRadius: 2, borderCurve: 'continuous', backgroundColor: colors.lineStrong },
  // 마지막 줄이 밑변에 붙지 않게 아래 여백을 둔다(높이 계산에도 들어간다).
  header: { paddingHorizontal: spacing.lg, paddingBottom: spacing.sm },
  details: { paddingVertical: spacing.md },
  footer: { position: 'absolute', bottom: 0, left: 0, right: 0, zIndex: 1, backgroundColor: colors.surface,
    paddingHorizontal: spacing.lg, paddingTop: spacing.sm, paddingBottom: spacing.md, gap: spacing.xs },
});
