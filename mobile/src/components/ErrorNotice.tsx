import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { FadeView } from './FadeView';
import { PressableScale } from './PressableScale';
import { radius, spacing, typography, fontFamily } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import { ERROR_COPY } from '../utils/userCopy';
import { AppText as Text } from './AppText';

/**
 * 화면 안 실패 안내 한 가지 모양(#39).
 *
 * 예전에는 실패가 세 가지로 갈렸다: 상단 배너(홈), 회색/빨간 인라인 글씨(저장·상세),
 * 시스템 알림창(권한). 사용자는 같은 실패를 매번 다른 모양으로 만났다.
 * 이제는 **한 줄 문장 + 그 자리에서 다시 시도**로 통일한다(전체 화면 실패도 이 부품).
 */
export interface ErrorNoticeProps {
  message: string;
  /** 다시 시도 동작. 없으면 문장만(권한 안내 등 사용자가 직접 바꿔야 하는 것). */
  onRetry?: (() => void) | null;
  retryLabel?: string;
  /** 화면 가운데 큰 실패(목록을 아예 못 그릴 때). */
  centered?: boolean;
  /** 오프라인에서도 저장한 곳은 보인다는 안내를 함께. */
  offlineHint?: boolean;
}

export function ErrorNotice({
  message,
  onRetry = null,
  retryLabel = ERROR_COPY.retry,
  centered = false,
  offlineHint = false,
}: ErrorNoticeProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <FadeView style={centered ? styles.centered : styles.inline}>
      <View style={styles.row}>
        <Ionicons name="alert-circle-outline" size={16} color={colors.danger} />
        <Text style={styles.message} accessibilityLiveRegion="polite">
          {message}
        </Text>
      </View>
      {offlineHint ? <Text kind="tight" style={styles.hint}>{ERROR_COPY.offlineHint}</Text> : null}
      {onRetry ? (
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel={retryLabel}
          onPress={onRetry}
          hitSlop={8}
          style={styles.retry}
        >
          <Ionicons name="refresh" size={16} color={colors.accent} />
          <Text kind="tight" style={styles.retryText}>{retryLabel}</Text>
        </PressableScale>
      ) : null}
    </FadeView>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  inline: {
    gap: spacing.xs,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radius.control, borderCurve: 'continuous',
    backgroundColor: colors.dangerSoft,
    marginBottom: spacing.sm,
  },
  centered: {
    alignSelf: 'stretch',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.xl,
    paddingHorizontal: spacing.lg,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  message: { ...typography.small, color: colors.ink, flex: 1 },
  hint: { ...typography.caption, color: colors.inkSoft },
  retry: { flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', minHeight: 44, paddingVertical: 2, justifyContent: 'center' },
  retryText: { ...typography.small, color: colors.accentDark, fontFamily: fontFamily.bold },
});
