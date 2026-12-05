import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Image, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useAndroidBack } from '../hooks/useAndroidBack';
import { useMotionSettings } from '../hooks/useMotionSettings';
import { colors, layout, radius, spacing, touchSize, typography } from '../theme';
import { FadeView } from './FadeView';
import { PressableScale } from './PressableScale';

interface OnboardingGuideProps {
  visible: boolean;
  onClose: () => void;
  onTryLink: () => void;
}

const STEPS = [
  {
    title: '가고 싶은 곳을\n한 지도에 담아요',
    body: '다시 가고 싶은 곳을 땅콩에 모아 두세요.',
  },
  {
    title: '저장한 곳을\n지도에서 다시 찾아요',
    body: '지도에서 핀을 누르면 장소 정보와 길찾기를 바로 볼 수 있어요.',
  },
  {
    title: '링크를 공유하면\n장소가 지도에 남아요',
    body: '게시물에서 공유하기를 누르고 땅콩을 고르세요. 위치가 확인된 장소는 자동으로 담겨요.',
  },
] as const;

const APP_ICON = require('../../assets/icon.png');
const MAP_ILLUSTRATION = require('../../assets/onboarding-map.png');

function MapPreview({ animated }: { animated: boolean }) {
  const progress = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!animated) return;
    progress.setValue(0);
    const drop = Animated.timing(progress, {
      toValue: 1,
      duration: 660,
      easing: Easing.linear,
      useNativeDriver: true,
    });
    drop.start();
    return () => drop.stop();
  }, [animated, progress]);

  const pinOffset = progress.interpolate({ inputRange: [0, 0.42, 0.56, 1], outputRange: [-18, 1, 0, 0] });
  const pinOpacity = progress.interpolate({ inputRange: [0, 0.35, 1], outputRange: [0.35, 1, 1] });
  const ringOpacity = progress.interpolate({ inputRange: [0, 0.4, 0.55, 1], outputRange: [0, 0, 0.42, 0] });
  const ringScale = progress.interpolate({ inputRange: [0, 0.4, 1], outputRange: [0.84, 0.84, 1.3] });

  return (
    <View style={[styles.artwork, styles.mapArtwork]} accessible={false} importantForAccessibility="no-hide-descendants">
      <Image source={MAP_ILLUSTRATION} style={styles.mapImage} resizeMode="cover" />
      <View style={styles.pinAnchor}>
        {animated ? <Animated.View style={[styles.pinRing, { opacity: ringOpacity, transform: [{ scale: ringScale }] }]} /> : null}
        <Animated.View
          style={[
            styles.mapPinBubble,
            animated ? { opacity: pinOpacity, transform: [{ translateY: pinOffset }] } : null,
          ]}
        >
          <Ionicons name="location" size={30} color={colors.onPrimary} accessible={false} />
        </Animated.View>
      </View>
      <View style={styles.mapCaption}><Text style={styles.mapCaptionText}>내가 담은 장소</Text></View>
    </View>
  );
}

function SharePreview({ animated, showReview, onToggleReview }: {
  animated: boolean;
  showReview: boolean;
  onToggleReview: () => void;
}) {
  return (
    <View style={styles.shareDemo}>
      <View style={styles.shareRow}>
        <View style={styles.linkBadge}><Ionicons name="link-outline" size={19} color={colors.accentDark} /></View>
        <View style={styles.rowText}>
          <Text style={styles.rowHint}>공유한 링크</Text>
          <Text style={styles.rowTitle}>골목 카페 산책</Text>
        </View>
      </View>
      <View style={styles.connector} />
      <FadeView animated={animated} delay={showReview ? 0 : 140} rise={8} replayKey={String(showReview)} style={styles.shareRow}>
        <View style={[styles.linkBadge, showReview ? null : styles.savedBadge]}>
          <Ionicons
            name={showReview ? 'search-outline' : 'checkmark'}
            size={19}
            color={showReview ? colors.accentDark : colors.mintDeep}
          />
        </View>
        <View style={styles.rowText} accessibilityLiveRegion="polite">
          <Text style={styles.rowTitle}>{showReview ? '장소를 저장하지 못했어요' : '내 지도에 저장'}</Text>
          <Text style={styles.rowHint}>{showReview ? '분석 결과에서 이유를 확인해요.' : '저장 탭에서 다시 찾을 수 있어요.'}</Text>
        </View>
      </FadeView>
      <PressableScale accessibilityRole="button" onPress={onToggleReview} style={styles.reviewToggle}>
        <Text style={styles.secondaryText}>{showReview ? '저장된 예시 보기' : '장소를 못 찾았을 때'}</Text>
      </PressableScale>
    </View>
  );
}

/** 가입이나 로그인으로 앱에 들어간 뒤 보여 주는 첫 사용 안내. */
export function OnboardingGuide({ visible, onClose, onTryLink }: OnboardingGuideProps) {
  const insets = useSafeAreaInsets();
  const { animated } = useMotionSettings();
  const [step, setStep] = useState(0);
  const [showReview, setShowReview] = useState(false);
  const current = STEPS[step] ?? STEPS[0];
  const last = step === STEPS.length - 1;

  const close = () => {
    setStep(0);
    setShowReview(false);
    onClose();
  };
  const previous = () => {
    setShowReview(false);
    setStep((value) => Math.max(0, value - 1));
  };
  // 안드로이드 뒤로가기: 앞 단계로, 첫 단계에서는 닫기.
  useAndroidBack(() => (step > 0 ? previous() : close()), visible);
  /** 안내를 닫고 바로 링크 담기를 연다. 안내는 네이티브 Modal 이 아니라 화면 안 오버레이라
   *  모달이 겹쳐 멈추는 일이 없다(App 의 설정 → 사용법 경로 포함). */
  const closeAndTryLink = () => {
    close();
    onTryLink();
  };

  if (!visible) return null;

  return (
    <View
      style={[styles.screen, styles.overlay, { paddingTop: insets.top, paddingBottom: insets.bottom }]}
      accessibilityViewIsModal
    >
          <View style={styles.top}>
            <Text style={styles.brand}>땅콩</Text>
            <PressableScale accessibilityRole="button" onPress={close} style={styles.skip}>
              <Text style={styles.secondaryText}>건너뛰기</Text>
            </PressableScale>
          </View>
          <ScrollView key={step} style={styles.scroll} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
            {step === 0 ? (
              <View style={[styles.artwork, styles.welcomeArtwork]}>
                <View style={styles.iconGlow} />
                <FadeView animated={animated} rise={8}>
                  <Image source={APP_ICON} style={styles.appIcon} resizeMode="contain" accessible={false} />
                </FadeView>
              </View>
            ) : step === 1 ? <MapPreview animated={animated} /> : (
              <SharePreview animated={animated} showReview={showReview} onToggleReview={() => setShowReview((value) => !value)} />
            )}
            <Text key={current.title} accessibilityRole="header" accessibilityLiveRegion="polite" style={styles.title}>{current.title}</Text>
            <Text style={styles.body}>{current.body}</Text>
            {last ? <Text style={styles.hint}>
              {Platform.OS === 'ios'
                ? '공유 메뉴에 땅콩이 없으면 더 보기를 열어 주세요.'
                : '공유 메뉴에 땅콩이 없으면 전체 앱을 열어 주세요.'}
            </Text> : null}
          </ScrollView>

          <View style={styles.footer}>
            <View style={styles.dots} accessible accessibilityLabel={`총 ${STEPS.length}단계 중 ${step + 1}단계`}>
              {STEPS.map((item, index) => <View key={item.title} style={[styles.dot, index === step && styles.dotOn]} />)}
            </View>
            <View style={styles.actions}>
              {step > 0 ? (
                <PressableScale accessibilityRole="button" accessibilityLabel="이전 단계" onPress={previous} style={styles.previous}>
                  <Ionicons name="chevron-back" size={19} color={colors.inkSoft} />
                </PressableScale>
              ) : null}
              <PressableScale accessibilityRole="button" accessibilityLabel={last ? '지도 시작하기' : '다음 단계'}
                onPress={last ? close : () => setStep(step + 1)} containerStyle={styles.nextSlot} style={styles.next}>
                <Text style={styles.nextText}>{last ? '지도 시작하기' : '다음'}</Text>
                <Ionicons name="arrow-forward" size={17} color={colors.onPrimary} />
              </PressableScale>
            </View>
            {last ? (
              <PressableScale accessibilityRole="button" onPress={closeAndTryLink} style={styles.tryLink}>
                <Text style={styles.secondaryText}>복사한 링크로 시작하기</Text>
              </PressableScale>
            ) : null}
          </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.surface },
  overlay: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, zIndex: 60, elevation: 60 },
  top: {
    width: '100%', maxWidth: layout.contentMaxWidth, alignSelf: 'center', paddingHorizontal: spacing.screen,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 54,
  },
  brand: { ...typography.heading, color: colors.ink },
  skip: { minHeight: touchSize, minWidth: touchSize, justifyContent: 'center', alignItems: 'flex-end' },
  secondaryText: { ...typography.small, color: colors.inkSoft },
  scroll: { flex: 1 },
  content: {
    flexGrow: 1, justifyContent: 'center', width: '100%', maxWidth: layout.contentMaxWidth,
    alignSelf: 'center', paddingHorizontal: spacing.screen, paddingVertical: spacing.lg,
  },
  artwork: { height: 192, borderRadius: radius.lg, alignItems: 'center', justifyContent: 'center' },
  welcomeArtwork: { height: 178 },
  iconGlow: { position: 'absolute', width: 132, height: 132, borderRadius: 66, backgroundColor: colors.accentSoft },
  appIcon: { width: 86, height: 86, borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  mapArtwork: { overflow: 'hidden', backgroundColor: colors.surfaceWarm },
  mapImage: { ...StyleSheet.absoluteFill, width: '100%', height: '100%' },
  pinAnchor: { width: 94, height: 94, alignItems: 'center', justifyContent: 'center', marginTop: -8 },
  mapPinBubble: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.accentDark,
  },
  pinRing: { position: 'absolute', width: 75, height: 75, borderRadius: 38, borderColor: colors.peanut, borderWidth: 1.5 },
  mapCaption: { position: 'absolute', bottom: spacing.md, borderRadius: radius.pill, paddingHorizontal: spacing.sm, paddingVertical: 5, backgroundColor: colors.surface },
  mapCaptionText: { ...typography.micro, color: colors.accentDark },
  shareDemo: { padding: spacing.md, borderRadius: radius.lg, backgroundColor: colors.accentSoft },
  shareRow: { minHeight: 55, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, backgroundColor: colors.surface, borderRadius: radius.md, padding: spacing.sm },
  rowText: { flex: 1, minWidth: 0, gap: 2 },
  rowTitle: { ...typography.subtitle, color: colors.ink },
  rowHint: { ...typography.micro, color: colors.inkSoft, fontWeight: '400' },
  linkBadge: { width: 34, height: 34, borderRadius: radius.sm, backgroundColor: colors.accentSoft, alignItems: 'center', justifyContent: 'center' },
  savedBadge: { backgroundColor: colors.mintSoft },
  connector: { height: 11, width: 1, backgroundColor: colors.peanut, opacity: 0.55, alignSelf: 'center' },
  reviewToggle: { minHeight: touchSize, justifyContent: 'center', alignItems: 'center' },
  title: { ...typography.display, color: colors.ink, marginTop: spacing.lg },
  body: { ...typography.body, color: colors.inkSoft, marginTop: spacing.sm },
  hint: { ...typography.small, color: colors.inkSoft, marginTop: spacing.sm },
  footer: {
    width: '100%', maxWidth: layout.contentMaxWidth, alignSelf: 'center',
    gap: spacing.sm, paddingHorizontal: spacing.screen, paddingTop: spacing.sm, paddingBottom: spacing.sm,
  },
  dots: { flexDirection: 'row', justifyContent: 'center', gap: 6, paddingVertical: 6 },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.lineStrong },
  dotOn: { width: 18, backgroundColor: colors.accentDark },
  actions: { flexDirection: 'row', gap: spacing.sm },
  previous: { width: 50, alignItems: 'center', justifyContent: 'center', borderRadius: radius.lg, backgroundColor: colors.card },
  nextSlot: { flex: 1 },
  next: { minHeight: 52, borderRadius: radius.lg, backgroundColor: colors.primary, flexDirection: 'row', gap: spacing.xs, alignItems: 'center', justifyContent: 'center' },
  nextText: { ...typography.subtitle, color: colors.onPrimary, fontWeight: '700' },
  tryLink: { minHeight: touchSize, alignItems: 'center', justifyContent: 'center' },
});
