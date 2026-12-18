import { useMemo } from 'react';
import { Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useAndroidBack } from '../hooks/useAndroidBack';
import { layout, radius, spacing, touchSize, typography } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import { GUIDE_INTRO, GUIDE_STEPS, guideShareHint, type GuideStepKey } from '../utils/guide';
import { Button } from './Button';
import { PressableScale } from './PressableScale';

interface OnboardingGuideProps {
  visible: boolean;
  firstRun?: boolean;
  onClose: () => void;
  onExit?: (reason: 'try_link' | 'later' | 'close') => void;
  onTryLink: () => void;
}

const STEP_ICONS: Record<GuideStepKey, 'share-outline' | 'search-outline' | 'bookmark-outline'> = {
  share: 'share-outline',
  save: 'search-outline',
  map: 'bookmark-outline',
};

/** 다음 버튼 없이 처음부터 공유·확인·저장 순서를 보여 준다. */
export function OnboardingGuide({ visible, firstRun = false, onClose, onTryLink, onExit }: OnboardingGuideProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const insets = useSafeAreaInsets();

  const closeWith = (reason: 'try_link' | 'later' | 'close') => {
    onExit?.(reason);
    onClose();
  };
  useAndroidBack(() => closeWith('close'), visible);

  if (!visible) return null;

  return (
    <View style={[styles.screen, { paddingTop: insets.top, paddingBottom: insets.bottom }]} accessibilityViewIsModal>
      <ScrollView style={styles.scroller} contentContainerStyle={styles.content}>
        <View style={styles.top}>
          <View style={styles.topCopy}>
            <Text style={styles.kicker}>{firstRun ? GUIDE_INTRO.headline : '사용 방법'}</Text>
            <Text accessibilityRole="header" lineBreakStrategyIOS="hangul-word" style={styles.title}>장소 담는 법</Text>
          </View>
          <PressableScale accessibilityRole="button" accessibilityLabel="사용 방법 닫기"
            onPress={() => closeWith('close')} style={styles.close}>
            <Ionicons name="close" size={22} color={colors.ink} />
          </PressableScale>
        </View>

        <View style={styles.steps}>
          {GUIDE_STEPS.map((step, index) => (
            <View key={step.key} style={[styles.row, index > 0 && styles.rowDivider]}>
              <View style={styles.badge} accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                <Ionicons name={STEP_ICONS[step.key]} size={20} color={colors.accentDark} />
              </View>
              <View style={styles.rowCopy}>
                <Text accessibilityRole="header" lineBreakStrategyIOS="hangul-word" style={styles.rowTitle}>
                  {index + 1}. {step.title}
                </Text>
                <Text lineBreakStrategyIOS="hangul-word" style={styles.rowBody}>{step.body}</Text>
              </View>
            </View>
          ))}
        </View>

        <View style={styles.tip}>
          <Ionicons name="information-circle-outline" size={17} color={colors.inkFaint} />
          <Text lineBreakStrategyIOS="hangul-word" style={styles.tipText}>{guideShareHint(Platform.OS)}</Text>
        </View>

        <View style={styles.footer}>
          <Button label="복사한 링크로 담아보기" icon="add" fullWidth
            onPress={() => { closeWith('try_link'); onTryLink(); }} />
          {firstRun ? (
            <PressableScale accessibilityRole="button" accessibilityLabel="나중에 하기"
              onPress={() => closeWith('later')} style={styles.later}>
              <Text style={styles.laterText}>나중에 할게요</Text>
            </PressableScale>
          ) : null}
        </View>
      </ScrollView>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  screen: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, zIndex: 60, elevation: 60, backgroundColor: colors.surface },
  scroller: { flex: 1 },
  content: {
    width: '100%', maxWidth: layout.contentMaxWidth, alignSelf: 'center',
    paddingHorizontal: spacing.screen, paddingVertical: spacing.lg, gap: spacing.lg,
  },
  top: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  topCopy: { flex: 1, minWidth: 0, gap: spacing.xs },
  kicker: { ...typography.micro, color: colors.inkFaint, fontWeight: '700' },
  title: { ...typography.title, color: colors.ink },
  close: { minWidth: touchSize, minHeight: touchSize, justifyContent: 'center', alignItems: 'center' },
  steps: { borderRadius: radius.xl, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, backgroundColor: colors.card, paddingHorizontal: spacing.md },
  row: { flexDirection: 'row', alignItems: 'flex-start', paddingVertical: spacing.md, gap: spacing.md },
  rowDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  badge: { width: 38, height: 38, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.accentSoft },
  rowCopy: { flex: 1, minWidth: 0, gap: 2 },
  rowTitle: { ...typography.body, fontWeight: '800', color: colors.ink },
  rowBody: { ...typography.small, color: colors.inkSoft },
  tip: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.xs },
  tipText: { ...typography.micro, flex: 1, color: colors.inkFaint },
  footer: { gap: spacing.xs },
  later: { minHeight: touchSize, alignItems: 'center', justifyContent: 'center' },
  laterText: { ...typography.small, color: colors.inkSoft },
});
