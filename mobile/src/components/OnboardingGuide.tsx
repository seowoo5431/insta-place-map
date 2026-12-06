import { useMemo } from 'react';
import { Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useAndroidBack } from '../hooks/useAndroidBack';
import { useMotionSettings } from '../hooks/useMotionSettings';
import { layout, radius, spacing, touchSize, typography } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import { GUIDE_STEPS, guideShareHint, type GuideStepKey } from '../utils/guide';
import { Button } from './Button';
import { FadeView } from './FadeView';
import { PressableScale } from './PressableScale';

interface OnboardingGuideProps {
  visible: boolean;
  onClose: () => void;
  onTryLink: () => void;
}

/** 1단계: 게시물 → 공유 → 땅콩. 한 줄로 이어지는 흐름을 그림으로 보여 준다. */
function ShareArt() {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <View style={styles.artRow} accessible={false} importantForAccessibility="no-hide-descendants">
      <View style={styles.artChip}>
        <Ionicons name="logo-instagram" size={18} color={colors.inkSoft} />
        <Text style={styles.artChipText}>게시물</Text>
      </View>
      <Ionicons name="arrow-forward" size={15} color={colors.inkFaint} />
      <View style={styles.artChip}>
        <Ionicons name="share-outline" size={18} color={colors.inkSoft} />
        <Text style={styles.artChipText}>공유</Text>
      </View>
      <Ionicons name="arrow-forward" size={15} color={colors.inkFaint} />
      <View style={[styles.artChip, styles.artChipOn]}>
        <Ionicons name="bookmark" size={18} color={colors.accentDark} />
        <Text style={[styles.artChipText, styles.artChipTextOn]}>땅콩</Text>
      </View>
    </View>
  );
}

/** 2단계: 찾은 장소가 카드로 도착해 지도에 담긴다. */
function SaveArt() {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <View style={styles.saveArt} accessible={false} importantForAccessibility="no-hide-descendants">
      <View style={styles.saveThumb}>
        <Ionicons name="storefront-outline" size={20} color={colors.inkSoft} />
        <View style={styles.saveCheck}>
          <Ionicons name="checkmark" size={11} color={colors.onPrimary} />
        </View>
      </View>
      <View style={styles.saveBars}>
        <View style={[styles.saveBar, styles.saveBarWide]} />
        <View style={[styles.saveBar, styles.saveBarNarrow]} />
      </View>
      <View style={[styles.artChip, styles.artChipOn]}>
        <Ionicons name="pin" size={15} color={colors.accentDark} />
        <Text style={[styles.artChipText, styles.artChipTextOn]}>지도에 저장</Text>
      </View>
    </View>
  );
}

/** 3단계: 지도 위 핀 + 폴더 칩. */
function MapArt() {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <View style={styles.mapArt} accessible={false} importantForAccessibility="no-hide-descendants">
      <View style={styles.mapGrid}>
        <Ionicons name="location" size={20} color={colors.accentDark} style={styles.mapPinA} />
        <Ionicons name="location" size={16} color={colors.inkFaint} style={styles.mapPinB} />
        <Ionicons name="location" size={16} color={colors.inkFaint} style={styles.mapPinC} />
      </View>
      <View style={styles.folderChips}>
        <View style={[styles.artChip, styles.artChipOn]}>
          <Ionicons name="folder" size={14} color={colors.accentDark} />
          <Text style={[styles.artChipText, styles.artChipTextOn]}>데이트</Text>
        </View>
        <View style={styles.artChip}>
          <Ionicons name="folder-outline" size={14} color={colors.inkSoft} />
          <Text style={styles.artChipText}>카페</Text>
        </View>
      </View>
    </View>
  );
}

function StepArt({ kind }: { kind: GuideStepKey }) {
  if (kind === 'share') return <ShareArt />;
  if (kind === 'save') return <SaveArt />;
  return <MapArt />;
}

/**
 * 사용 방법 안내(첫 사용·설정 → 사용법).
 *
 * 쏙핀처럼 한 화면에서 ① 공유 ② 저장 ③ 보기 세 장을 위에서 아래로 읽으면 끝난다.
 * 한 장씩 넘기는 대신 세 단계를 한눈에 보여 주고, 아래 버튼으로 바로 링크 담기를 연다.
 * 캐릭터는 쓰지 않고 카드·아이콘만 쓴다(스플래시 전용 규칙).
 */
export function OnboardingGuide({ visible, onClose, onTryLink }: OnboardingGuideProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const { animated } = useMotionSettings();

  // 안드로이드 뒤로가기: 안내를 닫는다.
  useAndroidBack(onClose, visible);
  /** 안내를 닫고 바로 링크 담기를 연다. 안내는 네이티브 Modal 이 아니라 화면 안 오버레이라
   *  모달이 겹쳐 멈추는 일이 없다(App 의 설정 → 사용법 경로 포함). */
  const closeAndTryLink = () => {
    onClose();
    onTryLink();
  };

  if (!visible) return null;

  return (
    <View
      style={[styles.screen, styles.overlay, { paddingTop: insets.top, paddingBottom: insets.bottom }]}
      accessibilityViewIsModal
    >
      <View style={styles.top}>
        <Text accessibilityRole="header" style={styles.brand}>사용 방법</Text>
        <PressableScale accessibilityRole="button" accessibilityLabel="사용 방법 닫기" onPress={onClose} style={styles.close}>
          <Ionicons name="close" size={22} color={colors.ink} />
        </PressableScale>
      </View>

      <ScrollView style={styles.scroll} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <FadeView animated={animated} rise={8}>
          <Text style={styles.hero}>공유만 하면,{'\n'}내 지도에 쏙.</Text>
          <Text style={styles.heroBody}>인스타·블로그에서 찾은 곳을 세 단계로 담아요.</Text>
        </FadeView>

        {GUIDE_STEPS.map((step, index) => (
          <FadeView key={step.key} animated={animated} delay={60 + index * 40} rise={8} style={styles.card}>
            <View style={styles.cardHead}>
              <View style={styles.stepBadge}>
                <Text style={styles.stepBadgeText}>{index + 1}</Text>
              </View>
              <View style={styles.cardText}>
                <Text accessibilityRole="header" style={styles.cardTitle}>{step.title}</Text>
                <Text style={styles.cardBody}>{step.body}</Text>
              </View>
            </View>
            <StepArt kind={step.key} />
          </FadeView>
        ))}

        <View style={styles.tip}>
          <Ionicons name="information-circle-outline" size={16} color={colors.inkFaint} />
          <Text style={styles.tipText}>{guideShareHint(Platform.OS)}</Text>
        </View>
      </ScrollView>

      <View style={styles.footer}>
        <Button label="복사한 링크로 담아보기" icon="add" fullWidth onPress={closeAndTryLink} />
        <PressableScale accessibilityRole="button" accessibilityLabel="나중에 하기" onPress={onClose} style={styles.later}>
          <Text style={styles.laterText}>나중에 할게요</Text>
        </PressableScale>
      </View>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.surface },
  overlay: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, zIndex: 60, elevation: 60 },
  top: {
    width: '100%', maxWidth: layout.contentMaxWidth, alignSelf: 'center', paddingHorizontal: spacing.screen,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 54,
  },
  brand: { ...typography.heading, color: colors.ink },
  close: { minHeight: touchSize, minWidth: touchSize, alignItems: 'flex-end', justifyContent: 'center' },
  scroll: { flex: 1 },
  content: {
    width: '100%', maxWidth: layout.contentMaxWidth, alignSelf: 'center',
    paddingHorizontal: spacing.screen, paddingTop: spacing.sm, paddingBottom: spacing.lg, gap: spacing.md,
  },
  hero: { ...typography.display, color: colors.ink },
  heroBody: { ...typography.body, color: colors.inkSoft, marginTop: spacing.sm },
  card: {
    gap: spacing.md,
    padding: spacing.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.card,
  },
  cardHead: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md },
  stepBadge: {
    width: 26, height: 26, borderRadius: 13,
    alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primary,
  },
  stepBadgeText: { ...typography.small, color: colors.onPrimary, fontWeight: '700' },
  cardText: { flex: 1, minWidth: 0, gap: 3 },
  cardTitle: { ...typography.subtitle, color: colors.ink },
  cardBody: { ...typography.small, color: colors.inkSoft, fontWeight: '400', lineHeight: 19 },
  artRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.xs },
  artChip: {
    minHeight: 34,
    flexDirection: 'row', alignItems: 'center', gap: 5,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
  },
  artChipOn: { backgroundColor: colors.accentSoft },
  artChipText: { ...typography.micro, color: colors.inkSoft, fontWeight: '600' },
  artChipTextOn: { color: colors.accentDark },
  saveArt: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  saveThumb: {
    width: 42, height: 42, borderRadius: radius.sm,
    alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface,
  },
  saveCheck: {
    position: 'absolute', right: -4, bottom: -4,
    width: 18, height: 18, borderRadius: 9,
    alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primary,
  },
  saveBars: { flex: 1, minWidth: 0, gap: 6 },
  saveBar: { height: 7, borderRadius: 4, backgroundColor: colors.lineStrong },
  saveBarWide: { width: '78%' },
  saveBarNarrow: { width: '48%' },
  mapArt: { gap: spacing.sm },
  mapGrid: {
    height: 54,
    borderRadius: radius.sm,
    backgroundColor: colors.surface,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
  },
  mapPinA: { marginRight: spacing.xl },
  mapPinB: { marginRight: spacing.lg, marginTop: -10 },
  mapPinC: { marginTop: 12 },
  folderChips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  tip: { flexDirection: 'row', alignItems: 'flex-start', gap: 6, paddingHorizontal: spacing.xs, paddingVertical: spacing.xs },
  tipText: { ...typography.micro, color: colors.inkFaint, fontWeight: '400', flex: 1, lineHeight: 16 },
  footer: {
    width: '100%', maxWidth: layout.contentMaxWidth, alignSelf: 'center',
    gap: spacing.xs, paddingHorizontal: spacing.screen, paddingTop: spacing.sm, paddingBottom: spacing.sm,
  },
  later: { minHeight: touchSize, alignItems: 'center', justifyContent: 'center' },
  laterText: { ...typography.small, color: colors.inkSoft },
});
