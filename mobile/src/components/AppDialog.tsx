import { useEffect, useMemo, useState } from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';
import { AppText as Text } from './AppText';

import {
  answerChoice,
  answerConfirm,
  subscribeChoice,
  subscribeConfirm,
  type PendingChoice,
  type PendingConfirm,
} from '../services/appFeedback';
import { useMotionSettings } from '../hooks/useMotionSettings';
import { radius, shadow, spacing, typography } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import { PressableScale } from './PressableScale';

/**
 * 앱 안 확인·선택 카드(#36).
 *
 * iOS·안드로이드 기본 알림창(`Alert.alert`) 대신 앱의 흰 카드·둥근 버튼 톤으로 한 번 묻는다.
 * - 확인 카드: 취소 / 확인 두 갈래. 확인을 눌렀을 때만 되돌릴 수 없는 동작이 실행된다.
 * - 선택 카드: 신고·숨기기처럼 세 갈래 이상일 때. 고른 번호를 돌려준다.
 * 바깥을 누르면 취소로 끝난다.
 */
export function AppDialog() {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [request, setRequest] = useState<PendingConfirm | null>(null);
  const [choice, setChoice] = useState<PendingChoice | null>(null);
  const motion = useMotionSettings();

  useEffect(() => subscribeConfirm(setRequest), []);
  useEffect(() => subscribeChoice(setChoice), []);
  const visible = Boolean(request || choice);

  return (
    <Modal
      visible={visible}
      transparent
      animationType={motion.animated ? 'fade' : 'none'}
      statusBarTranslucent
      onRequestClose={() => {
        if (choice) answerChoice(-1); else answerConfirm(false);
      }}
    >
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} accessibilityRole="button" accessibilityLabel="닫기"
          onPress={() => { if (choice) answerChoice(-1); else answerConfirm(false); }} />
        {choice ? (
          <View style={styles.card} accessibilityRole="alert" accessibilityViewIsModal accessibilityLiveRegion="polite">
            <Text accessibilityRole="header" style={styles.title}>{choice.title}</Text>
            {choice.message ? <Text style={styles.message}>{choice.message}</Text> : null}
            <View style={styles.choiceList}>
              {choice.options.map((option, index) => (
                <PressableScale
                  key={`${option.label}:${index}`}
                  accessibilityRole="button"
                  accessibilityLabel={option.label}
                  onPress={() => answerChoice(index)}
                  style={[styles.choice, option.destructive ? styles.choiceDestructive : null]}
                >
                  <Text style={[styles.choiceText, option.destructive ? styles.destructiveText : null]}>{option.label}</Text>
                </PressableScale>
              ))}
              <PressableScale accessibilityRole="button" accessibilityLabel="취소" onPress={() => answerChoice(-1)} style={styles.choice}>
                <Text style={styles.cancelText}>취소</Text>
              </PressableScale>
            </View>
          </View>
        ) : request ? (
          <View style={styles.card} accessibilityRole="alert" accessibilityViewIsModal accessibilityLiveRegion="polite">
            <Text accessibilityRole="header" style={styles.title}>{request.title}</Text>
            {request.message ? <Text style={styles.message}>{request.message}</Text> : null}
            <View style={styles.actions}>
              <PressableScale
                accessibilityRole="button"
                accessibilityLabel={request.cancelLabel}
                onPress={() => answerConfirm(false)}
                containerStyle={styles.buttonSlot}
                style={[styles.button, styles.cancel]}
              >
                <Text style={styles.cancelText}>{request.cancelLabel}</Text>
              </PressableScale>
              <PressableScale
                accessibilityRole="button"
                accessibilityLabel={request.confirmLabel}
                onPress={() => answerConfirm(true)}
                containerStyle={styles.buttonSlot}
                style={[styles.button, request.destructive ? styles.destructive : styles.confirm]}
              >
                <Text style={[styles.confirmText, request.destructive ? styles.destructiveText : null]}>
                  {request.confirmLabel}
                </Text>
              </PressableScale>
            </View>
          </View>
        ) : null}
      </View>
    </Modal>
  );
}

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
    borderRadius: radius.xl,
    backgroundColor: colors.surface,
    padding: spacing.xl,
    gap: spacing.sm,
    ...shadow.floating,
  },
  title: { ...typography.heading, color: colors.ink },
  message: { ...typography.body, color: colors.inkSoft, lineHeight: 21 },
  actions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.md },
  buttonSlot: { flex: 1 },
  button: { flex: 1, minHeight: 48, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  cancel: { backgroundColor: colors.surfaceMuted },
  cancelText: { ...typography.subtitle, color: colors.inkSoft },
  confirm: { backgroundColor: colors.primary },
  confirmText: { ...typography.subtitle, color: colors.onPrimary, fontWeight: '700' },
  destructive: { backgroundColor: colors.dangerSoft },
  destructiveText: { color: colors.danger },
  choiceList: { gap: spacing.xs, marginTop: spacing.sm },
  choice: { minHeight: 48, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surfaceMuted },
  choiceDestructive: { backgroundColor: colors.dangerSoft },
  choiceText: { ...typography.subtitle, color: colors.ink },
});
