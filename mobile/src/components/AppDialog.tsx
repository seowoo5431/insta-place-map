import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Modal, Pressable, StyleSheet, View } from 'react-native';
import { AppText as Text } from './AppText';

import {
  answerChoice,
  answerConfirm,
  dismissToast,
  subscribeChoice,
  subscribeConfirm,
  type HostToast,
  type PendingChoice,
  type PendingConfirm,
} from '../services/appFeedback';
import { useHostToast, useOverlayHost } from '../hooks/useOverlayHost';
import { useMotionSettings } from '../hooks/useMotionSettings';
import { Snackbar } from './Snackbar';
import type { SnackbarTone } from './Snackbar';
import { motion, radius, shadow, spacing, typography, fontFamily } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import { PressableScale } from './PressableScale';

import { STANDARD_EASING } from '../theme/easing';

/**
 * 앱 안 확인·선택 카드(#36).
 *
 * iOS·안드로이드 기본 알림창(`Alert.alert`) 대신 앱의 흰 카드·둥근 버튼 톤으로 한 번 묻는다.
 * - 확인 카드: 취소 / 확인 두 갈래. 확인을 눌렀을 때만 되돌릴 수 없는 동작이 실행된다.
 * - 선택 카드: 신고·숨기기처럼 세 갈래 이상일 때. 고른 번호를 돌려준다.
 * 바깥을 누르면 취소로 끝난다.
 *
 * ## 두 가지 호스트 (2026-12-15)
 *
 * 카드를 그리는 자리는 두 곳이고, 화면에 자리한 것 중 **맨 위 하나만** 그린다(`useOverlayHost`).
 *
 * - `AppDialog` — App 루트의 호스트. `<Modal>` 로 띄운다(모달이 없을 때 여기가 맨 위).
 * - `AppDialogLayer` — `<Modal>` 로 열린 화면 **안**에 두는 호스트. 새 Modal 을 겹쳐 present 하지
 *   않고 모달 안 뷰로 그리므로 iOS·안드로이드·웹 어디서나 최상단에 뜨고 터치된다.
 *   모달을 만드는 컴포넌트는 모달의 마지막 자식으로 `<AppDialogLayer />` 를 둔다
 *   (`src/utils/dialogOverModal20261215.test.ts` 가 전수 검사한다).
 *
 * 띄울 요청이 하나도 없으면 둘 다 조용히 아무것도 그리지 않는다.
 */
export function AppDialog() {
  const { request, choice } = usePendingDialog();
  const top = useOverlayHost();
  const motion = useMotionSettings();
  const visible = top && Boolean(request || choice);

  return (
    <Modal
      visible={visible}
      transparent
      animationType={motion.animated ? 'fade' : 'none'}
      statusBarTranslucent
      onRequestClose={() => dismissPending(request, choice)}
    >
      <DialogBody request={request} choice={choice} />
    </Modal>
  );
}

/**
 * 모달 안 오버레이 호스트.
 *
 * `<Modal>` 로 열린 화면의 **마지막 자식**으로 둔다(시트·카드 위에 그려지도록). 이 모달이
 * 떠 있는 동안 확인·선택 카드와 한 줄 안내를 이 자리에서 그린다. 새 Modal 을 만들지 않으므로
 * iOS 에서 '형제 Modal 을 present 할 수 없어 무반응'이 되지 않는다.
 */
export function AppDialogLayer() {
  const { request, choice } = usePendingDialog();
  const top = useOverlayHost();
  const toast = useHostToast();
  const visible = top && Boolean(request || choice);

  if (!top || (!visible && !toast)) return null;

  return (
    <View style={overlayStyles.layer} pointerEvents="box-none">
      {visible ? <DialogBody request={request} choice={choice} /> : null}
      {/* 모달이 화면을 덮고 있는 동안에는 루트 스낵바가 창 뒤로 가려진다. 같은 안내를 여기서 그린다. */}
      {toast ? <LayerSnackbar toast={toast} /> : null}
    </View>
  );
}

/** 모달 안에서 그리는 한 줄 안내 — 시트 위 맨 아래. */
function LayerSnackbar({ toast }: { toast: HostToast }) {
  const action = toast.onAction;
  return (
    <Snackbar
      key={toast.id}
      message={toast.message}
      tone={toast.tone as SnackbarTone}
      actionLabel={toast.actionLabel ?? null}
      onAction={toast.actionLabel && action ? () => {
        dismissToast(toast.id);
        action();
      } : null}
    />
  );
}

function usePendingDialog(): { request: PendingConfirm | null; choice: PendingChoice | null } {
  const [request, setRequest] = useState<PendingConfirm | null>(null);
  const [choice, setChoice] = useState<PendingChoice | null>(null);

  useEffect(() => subscribeConfirm(setRequest), []);
  useEffect(() => subscribeChoice(setChoice), []);

  return { request, choice };
}

/** 바깥을 눌렀거나 뒤로 가기 — 대기 중인 요청을 취소로 끝낸다. */
function dismissPending(request: PendingConfirm | null, choice: PendingChoice | null): void {
  if (choice) answerChoice(-1, choice.id);
  else if (request) answerConfirm(false, request.id);
}

/** 카드 본문(딤 + 흰 카드). 루트 Modal 과 모달 안 레이어가 같은 것을 쓴다. */
function DialogBody({ request, choice }: { request: PendingConfirm | null; choice: PendingChoice | null }) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);

  return (
    <View key={choice?.id ?? request?.id} style={styles.backdrop}>
      <Pressable style={StyleSheet.absoluteFill} accessibilityRole="button" accessibilityLabel="닫기"
        onPress={() => dismissPending(request, choice)} />
      {choice ? (
        <DialogEnter style={styles.card} accessibilityRole="alert" accessibilityViewIsModal accessibilityLiveRegion="polite">
          <Text accessibilityRole="header" style={styles.title}>{choice.title}</Text>
          {choice.message ? <Text style={styles.message}>{choice.message}</Text> : null}
          <View style={styles.choiceList}>
            {choice.options.map((option, index) => (
              <PressableScale
                key={`${option.label}:${index}`}
                accessibilityRole="button"
                accessibilityLabel={option.label}
                onPress={() => answerChoice(index, choice.id)}
                style={[styles.choice, option.destructive ? styles.choiceDestructive : null]}
              >
                <Text style={[styles.choiceText, option.destructive ? styles.destructiveText : null]}>{option.label}</Text>
              </PressableScale>
            ))}
            <PressableScale accessibilityRole="button" accessibilityLabel="취소" onPress={() => answerChoice(-1, choice.id)} style={styles.choice}>
              <Text style={styles.cancelText}>취소</Text>
            </PressableScale>
          </View>
        </DialogEnter>
      ) : request ? (
        <DialogEnter style={styles.card} accessibilityRole="alert" accessibilityViewIsModal accessibilityLiveRegion="polite">
          <Text accessibilityRole="header" style={styles.title}>{request.title}</Text>
          {request.message ? <Text style={styles.message}>{request.message}</Text> : null}
          <View style={styles.actions}>
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel={request.cancelLabel}
              onPress={() => answerConfirm(false, request.id)}
              containerStyle={styles.buttonSlot}
              style={[styles.button, styles.cancel]}
            >
              <Text style={styles.cancelText}>{request.cancelLabel}</Text>
            </PressableScale>
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel={request.confirmLabel}
              onPress={() => answerConfirm(true, request.id)}
              containerStyle={styles.buttonSlot}
              style={[styles.button, request.destructive ? styles.destructive : styles.confirm]}
            >
              <Text style={[styles.confirmText, request.destructive ? styles.destructiveText : null]}>
                {request.confirmLabel}
              </Text>
            </PressableScale>
          </View>
        </DialogEnter>
      ) : null}
    </View>
  );
}

/**
 * 확인 카드가 뜰 때의 짧은 등장(2026-12-17 손맛).
 *
 * 딤 위에서 카드가 0.94 → 1 로 살짝 커지며 나타나 '툭' 하고 튀어나오지 않는다.
 * 모션을 꺼 두면 첫 프레임부터 그대로 보인다(확인·취소 동작은 언제나 그대로).
 */
function DialogEnter({ style, children, ...rest }: React.ComponentProps<typeof Animated.View>) {
  const { animated } = useMotionSettings();
  const progress = useRef(new Animated.Value(animated ? 0 : 1)).current;
  useEffect(() => {
    if (!animated) {
      progress.setValue(1);
      return undefined;
    }
    progress.setValue(0);
    const animation = Animated.timing(progress, { toValue: 1, duration: motion.sheet, easing: STANDARD_EASING, useNativeDriver: true });
    animation.start();
    return () => animation.stop();
  }, [animated, progress]);
  const scale = progress.interpolate({ inputRange: [0, 1], outputRange: [0.94, 1] });
  return (
    <Animated.View {...rest} style={[style, { opacity: progress, transform: [{ scale }] }]}>
      {children}
    </Animated.View>
  );
}

const overlayStyles = StyleSheet.create({
  /** 모달 안 호스트 — 모달 내용 전체를 덮는 투명 레이어(카드·안내만 터치를 받는다). */
  layer: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, zIndex: 10, elevation: 10 },
});

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  backdrop: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.lg,
    backgroundColor: colors.overlay,
  },
  card: {
    width: '100%',
    maxWidth: 360,
    borderRadius: radius.sheet, borderCurve: 'continuous',
    backgroundColor: colors.surface,
    padding: spacing.xl,
    gap: spacing.sm,
    ...shadow.md,
  },
  title: { ...typography.heading, color: colors.ink },
  message: { ...typography.body, color: colors.inkSoft, lineHeight: 21 },
  actions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.md },
  buttonSlot: { flex: 1 },
  button: { flex: 1, minHeight: 48, borderRadius: radius.control, borderCurve: 'continuous', alignItems: 'center', justifyContent: 'center' },
  cancel: { backgroundColor: colors.surfaceMuted },
  cancelText: { ...typography.heading, color: colors.inkSoft },
  confirm: { backgroundColor: colors.primary },
  confirmText: { ...typography.heading, color: colors.onPrimary, fontFamily: fontFamily.bold },
  destructive: { backgroundColor: colors.dangerSoft },
  destructiveText: { color: colors.danger },
  choiceList: { gap: spacing.xs, marginTop: spacing.sm },
  choice: { minHeight: 48, borderRadius: radius.control, borderCurve: 'continuous', alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surfaceMuted },
  choiceDestructive: { backgroundColor: colors.dangerSoft },
  choiceText: { ...typography.heading, color: colors.ink },
});
