import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { PeanutMark } from './PeanutMark';
import { PressableScale } from './PressableScale';
import type { AISummary } from '../api/types';
import { radius, spacing, typography, fontFamily } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import { AI_SUMMARY_LABEL, bulletIcon, hasSummary, summaryBullets, summaryToNote } from '../utils/aiSummary';
import { AppText as Text } from './AppText';

export interface AISummaryCardProps {
  summary: AISummary | null | undefined;
  /** 있으면 "메모로 저장" 버튼을 보여 준다(한줄 메모로 옮긴다). */
  onSaveAsNote?: () => void;
  /** 이미 메모에 옮겼을 때의 표시. */
  noteSaved?: boolean;
  style?: object;
}

/**
 * AI 핵심 요약 카드(Central Save).
 *
 * 한 줄 제목(왜 저장할 만한지)과 불릿(추천 메뉴·분위기·방문 팁)을 보여 주고,
 * 원하면 그대로 한줄 메모로 옮긴다(메모는 저장 뒤에도 고칠 수 있다).
 */
export function AISummaryCard({ summary, onSaveAsNote, noteSaved = false, style }: AISummaryCardProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  if (!hasSummary(summary)) return null;
  const bullets = summaryBullets(summary);

  return (
    <View style={[styles.card, style]}>
      <View style={styles.head}>
        <View style={styles.badge}>
          <PeanutMark />
          <Text kind="tight" style={styles.badgeText}>{AI_SUMMARY_LABEL}</Text>
        </View>
        {onSaveAsNote ? (
          <PressableScale hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={noteSaved ? '메모에 저장됨' : '요약을 한줄 메모로 저장'}
            onPress={onSaveAsNote}
            hapticKind={noteSaved ? 'select' : 'tap'}
            intensity="chip"
            style={[styles.noteButton, noteSaved ? styles.noteButtonOn : null]}
          >
            <Ionicons
              name={noteSaved ? 'checkmark' : 'create-outline'}
              size={16}
              color={noteSaved ? colors.mintDeep : colors.inkSoft}
            />
            <Text kind="tight" style={[styles.noteButtonText, noteSaved ? styles.noteButtonTextOn : null]}>
              {noteSaved ? '메모에 넣었어요' : '메모로 저장'}
            </Text>
          </PressableScale>
        ) : null}
      </View>

      <Text kind="display" style={styles.headline} numberOfLines={3}>
        {summary?.headline}
      </Text>

      {bullets.map((bullet, index) => (
        <View key={`${bullet.key}-${index}`} style={styles.bulletRow}>
          <Ionicons name={bulletIcon(bullet.key)} size={16} color={colors.inkSoft} style={styles.bulletIcon} />
          <Text kind="tight" style={styles.bulletLabel}>{bullet.label}</Text>
          <Text style={styles.bulletText} numberOfLines={2}>
            {bullet.text}
          </Text>
        </View>
      ))}

      {onSaveAsNote && !noteSaved && bullets.length === 0 ? (
        <Text kind="tight" style={styles.hint}>제목만으로도 메모가 될 수 있어요.</Text>
      ) : null}
    </View>
  );
}

/** 메모로 옮길 문장(화면·테스트가 같은 함수를 쓴다). */
export { summaryToNote };

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  card: {
    backgroundColor: colors.card,
    borderRadius: radius.card, borderCurve: 'continuous',
    padding: spacing.screen,
    gap: spacing.sm,
  },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: radius.chip, borderCurve: 'continuous',
    backgroundColor: colors.peanutSoft,
  },
  badgeText: { ...typography.caption, color: colors.accent, fontFamily: fontFamily.bold },
  noteButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 8,
    borderRadius: radius.chip, borderCurve: 'continuous',
    backgroundColor: colors.surface,
    minHeight: 44,
    justifyContent: 'center',
  },
  noteButtonOn: { backgroundColor: colors.mintSoft },
  noteButtonText: { ...typography.caption, color: colors.inkSoft, fontFamily: fontFamily.bold },
  noteButtonTextOn: { color: colors.mintDeep },
  headline: { ...typography.heading, color: colors.ink, lineHeight: 22 },
  bulletRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  bulletIcon: { marginTop: 4 },
  bulletLabel: { ...typography.caption, color: colors.inkSoft, fontFamily: fontFamily.bold, marginTop: 2 },
  bulletText: { ...typography.small, color: colors.ink, flex: 1, lineHeight: 19 },
  hint: { ...typography.caption, color: colors.inkFaint, fontFamily: fontFamily.regular },
});
