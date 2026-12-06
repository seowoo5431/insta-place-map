import { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { radius, shadow, spacing, typography } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import { PressableScale } from './PressableScale';

export interface InviteCardProps {
  code: string;
  invitedCount: number;
  /** 친구에게 초대 문구를 보낸다(추천코드 포함). */
  onShare: () => void;
  /** 코드를 복사한다. */
  onCopy: () => void;
  onDismiss: () => void;
}

/**
 * 추천코드·초대 카드(#27).
 *
 * 설정 속에만 있던 추천코드를 저장 탭 맨 위로 올린다. 닫으면 30일 동안 다시 뜨지 않는다.
 * 친구 1명이 내 코드로 시작하면 둘 다 7일 패스(서버 `referral` 규칙과 같은 문구).
 */
export function InviteCard({ code, invitedCount, onShare, onCopy, onDismiss }: InviteCardProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <View style={styles.card} accessibilityLabel="친구 초대">
      <View style={styles.head}>
        <View style={styles.badge}>
          <Ionicons name="gift-outline" size={16} color={colors.onPrimary} />
        </View>
        <View style={styles.headText}>
          <Text style={styles.title}>친구 1명 초대하면 둘 다 7일 패스</Text>
          <Text style={styles.body}>
            {invitedCount > 0 ? `지금까지 ${invitedCount}명이 내 코드로 시작했어요.` : '내 코드를 보내고 함께 지도를 채워 보세요.'}
          </Text>
        </View>
        <PressableScale accessibilityRole="button" accessibilityLabel="초대 카드 닫기" onPress={onDismiss} style={styles.close}>
          <Ionicons name="close" size={16} color={colors.inkFaint} />
        </PressableScale>
      </View>
      <View style={styles.row}>
        <PressableScale accessibilityRole="button" accessibilityLabel={`내 추천코드 ${code}, 복사`} onPress={onCopy} style={styles.code}>
          <Text style={styles.codeText}>{code}</Text>
          <Ionicons name="copy-outline" size={14} color={colors.accentDark} />
        </PressableScale>
        <PressableScale accessibilityRole="button" accessibilityLabel="친구에게 초대 보내기" onPress={onShare} style={styles.share}>
          <Ionicons name="paper-plane" size={14} color={colors.onPrimary} />
          <Text style={styles.shareText}>초대 보내기</Text>
        </PressableScale>
      </View>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  card: {
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: colors.accentSoft,
    ...shadow.card,
  },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  badge: {
    width: 30, height: 30, borderRadius: 15, backgroundColor: colors.primary,
    alignItems: 'center', justifyContent: 'center',
  },
  headText: { flex: 1, minWidth: 0, gap: 2 },
  title: { ...typography.subtitle, color: colors.ink, fontWeight: '700' },
  body: { ...typography.micro, color: colors.inkSoft, fontWeight: '400' },
  close: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  code: {
    flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 40,
    paddingHorizontal: spacing.md, borderRadius: radius.pill, backgroundColor: colors.surface,
  },
  codeText: { ...typography.subtitle, color: colors.accentDark, fontWeight: '800', letterSpacing: 0.5 },
  share: {
    flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 40,
    paddingHorizontal: spacing.md, borderRadius: radius.pill, backgroundColor: colors.primary,
  },
  shareText: { ...typography.small, color: colors.onPrimary, fontWeight: '700' },
});
