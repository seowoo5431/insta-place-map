import { useMemo, type ComponentProps } from 'react';
import { Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useAndroidBack } from '../hooks/useAndroidBack';
import { useThemeColors } from '../hooks/useTheme';
import { layout, radius, spacing, touchSize, typography } from '../theme';
import type { ThemeColors } from '../theme/dark';
import { GUIDE_INTRO, GUIDE_STEPS, guideShareHint, type GuideStepKey } from '../utils/guide';
import { Button } from './Button';
import { GuidePreview } from './GuidePreview';
import { PressableScale } from './PressableScale';

type GuideExit = 'try_link' | 'later' | 'close';

interface OnboardingGuideProps {
  visible: boolean;
  firstRun: boolean;
  onClose: () => void;
  onExit?: (reason: GuideExit) => void;
  onTryLink: () => void;
}

const STEP_ICONS = {
  share: 'share-outline',
  confirm: 'location-outline',
  save: 'bookmark-outline',
} as const satisfies Record<GuideStepKey, ComponentProps<typeof Ionicons>['name']>;

/** 안내는 화면 안 오버레이 하나다. 앱의 첫 진입·설정 경로와 닫기 순서는 유지한다. */
export function OnboardingGuide({ visible, firstRun, onClose, onTryLink, onExit }: OnboardingGuideProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const insets = useSafeAreaInsets();

  const closeWith = (reason: GuideExit) => {
    onExit?.(reason);
    onClose();
  };
  useAndroidBack(() => closeWith('close'), visible);

  if (!visible) return null;

  return (
    <View
      style={[styles.overlay, { paddingTop: insets.top, paddingBottom: insets.bottom }]}
      accessibilityViewIsModal
      onAccessibilityEscape={() => closeWith('close')}
    >
      <View style={styles.header}>
        <Text accessibilityRole="header" lineBreakStrategyIOS="hangul-word" style={styles.heading}>
          {GUIDE_INTRO.headline}
        </Text>
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel="사용 방법 닫기"
          onPress={() => closeWith('close')}
          style={styles.close}
        >
          <Ionicons name="close" size={23} color={colors.ink} />
        </PressableScale>
      </View>

      {/* 기본 글씨에서는 한 화면에 모으고, 큰 글씨에서는 문구를 자르지 않는다. */}
      <ScrollView style={styles.scroll} contentContainerStyle={styles.body}>
        <Text lineBreakStrategyIOS="hangul-word" style={styles.intro}>{GUIDE_INTRO.body}</Text>
        <GuidePreview />

        <View style={styles.steps}>
          {GUIDE_STEPS.map((step, index) => (
            <View
              key={step.key}
              accessible
              accessibilityLabel={`${index + 1}단계. ${step.title}. ${step.body}`}
              style={[styles.row, index > 0 && styles.divider]}
            >
              <View style={styles.icon} accessible={false} importantForAccessibility="no-hide-descendants">
                <Ionicons name={STEP_ICONS[step.key]} size={23} color={colors.accentIcon} />
              </View>
              <View style={styles.rowCopy}>
                <Text lineBreakStrategyIOS="hangul-word" style={styles.stepTitle}>{index + 1}. {step.title}</Text>
                <Text lineBreakStrategyIOS="hangul-word" style={styles.stepBody}>{step.body}</Text>
              </View>
            </View>
          ))}
        </View>

        <View style={styles.tip}>
          <Ionicons name="information-circle-outline" size={17} color={colors.inkSoft}
            accessible={false} importantForAccessibility="no-hide-descendants" />
          <Text lineBreakStrategyIOS="hangul-word" style={styles.tipText}>{guideShareHint(Platform.OS)}</Text>
        </View>
      </ScrollView>

      <View style={styles.footer}>
        <Button label="링크 붙여넣기" icon="link-outline" fullWidth onPress={() => {
          closeWith('try_link');
          onTryLink();
        }} />
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel={firstRun ? '나중에 하기' : '닫기'}
          onPress={() => closeWith(firstRun ? 'later' : 'close')}
          style={styles.later}
        >
          <Text style={styles.laterText}>{firstRun ? '나중에 하기' : '닫기'}</Text>
        </PressableScale>
      </View>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  overlay: {
    position: 'absolute', top: 0, right: 0, bottom: 0, left: 0,
    zIndex: 60, elevation: 60, backgroundColor: colors.surface,
  },
  header: {
    width: '100%', maxWidth: layout.contentMaxWidth, alignSelf: 'center',
    paddingHorizontal: spacing.screen, paddingTop: spacing.sm,
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
  },
  heading: { ...typography.title, flex: 1, minWidth: 0, color: colors.ink },
  close: { minHeight: touchSize, minWidth: touchSize, alignItems: 'center', justifyContent: 'center' },
  scroll: { flex: 1 },
  body: {
    width: '100%', maxWidth: layout.contentMaxWidth, alignSelf: 'center',
    paddingHorizontal: spacing.screen, paddingTop: spacing.xs, paddingBottom: spacing.md, gap: spacing.md,
  },
  intro: { ...typography.body, color: colors.inkSoft },
  steps: { backgroundColor: colors.card, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, borderRadius: radius.lg },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md, padding: spacing.md },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  icon: {
    flexShrink: 0, width: 42, height: 42, borderRadius: radius.md, backgroundColor: colors.accentSoft,
    alignItems: 'center', justifyContent: 'center',
  },
  rowCopy: { flex: 1, minWidth: 0, gap: spacing.xs },
  stepTitle: { ...typography.body, fontWeight: '700', color: colors.ink },
  stepBody: { ...typography.small, color: colors.inkSoft },
  tip: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  tipText: { ...typography.small, flex: 1, minWidth: 0, color: colors.inkSoft },
  footer: {
    width: '100%', maxWidth: layout.contentMaxWidth, alignSelf: 'center',
    paddingHorizontal: spacing.screen, paddingTop: spacing.sm, paddingBottom: spacing.xs,
    backgroundColor: colors.surface,
  },
  later: { minHeight: touchSize, alignItems: 'center', justifyContent: 'center', paddingVertical: spacing.sm },
  laterText: { ...typography.small, color: colors.inkSoft, textAlign: 'center' },
});
