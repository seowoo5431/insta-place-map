import { useEffect, useMemo, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import {
  Animated,
  Easing,
  Image,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useAndroidBack } from '../hooks/useAndroidBack';
import { useMotionSettings } from '../hooks/useMotionSettings';
import { layout, radius, shadow, spacing, touchSize, typography } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import { GUIDE_INTRO, GUIDE_STEPS, guideShareHint, type GuideStepKey } from '../utils/guide';
import { SAVE_LABELS } from '../utils/savePath';
import { Button } from './Button';
import { FadeView } from './FadeView';
import { PressableScale } from './PressableScale';

interface OnboardingGuideProps {
  visible: boolean;
  onClose: () => void;
  /**
   * 닫히는 이유. `try_link`(마지막 장에서 '복사한 링크로 담아보기'), `later`(나중에 할게요),
   * `close`(X·안드로이드 뒤로가기). 처음 한 번 뜬 안내일 때만 앱이 온보딩 퍼널로 센다.
   */
  onExit?: (reason: 'try_link' | 'later' | 'close') => void;
  onTryLink: () => void;
}

interface ArtProps {
  /** 지금 화면에 보이는 단계인지. 보이기 시작할 때 데모 모션을 한 번 재생한다. */
  active: boolean;
  /** 화면 모션 설정. false 면 애니메이션 없이 최종 상태로 둔다. */
  animated: boolean;
  /** 짧은 화면(높이 720 미만)에서는 목업을 조금 줄인다. */
  tight: boolean;
}

/**
 * 단계가 화면에 들어올 때 0 → 1 로 진행하는 데모 모션 값.
 * 모션을 꺼 두면(animated=false) 곧바로 최종 상태(1)로 둔다.
 */
function useDemoProgress(active: boolean, animated: boolean, delay: number, duration: number) {
  const progress = useRef(new Animated.Value(active && animated ? 0 : 1)).current;

  useEffect(() => {
    if (!animated) {
      progress.setValue(1);
      return;
    }
    if (!active) return;
    progress.setValue(0);
    const animation = Animated.timing(progress, {
      toValue: 1,
      delay,
      duration,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [active, animated, delay, duration, progress]);

  return progress;
}

/** 시연용 아이폰 상태바 — 9:41, 다이나믹 아일랜드, 신호·와이파이·배터리. */
function PhoneStatusBar() {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <View style={styles.statusBar} accessible={false} importantForAccessibility="no-hide-descendants">
      <Text allowFontScaling={false} style={styles.statusTime}>9:41</Text>
      <View style={styles.statusIsland} />
      <View style={styles.statusIcons}>
        <Ionicons name="cellular" size={9} color={colors.ink} />
        <Ionicons name="wifi" size={9} color={colors.ink} />
        <Ionicons name="battery-full" size={11} color={colors.ink} />
      </View>
    </View>
  );
}

/**
 * 쏙핀 사용 흐름 데모처럼, 단계마다 작은 아이폰 목업 안에 실제 화면을 그린다.
 * 2026-12-20 서우 님: "사용방법쪽 맘에안들어 쏙핀처럼만들어".
 * 회색 카드·스켈레톤 대신 실제 게시물 사진·지도 배경과 iOS 공유 시트를 보여 준다.
 * 캐릭터(앱 아이콘) 그림은 쓰지 않는다(스플래시 전용 규칙).
 */
function PhoneFrame({ tight, children }: { tight: boolean; children: ReactNode }) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <View style={[styles.phoneBox, tight ? styles.phoneBoxTight : null]} accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <View style={[styles.phoneScaler, tight ? styles.phoneScalerTight : null]}>
        <View style={styles.phoneFrame}>
          <View style={styles.phoneScreen}>
            <PhoneStatusBar />
            {children}
          </View>
        </View>
      </View>
    </View>
  );
}

/**
 * 1단계: 인스타 게시물 위로 iOS 공유 시트가 올라온다.
 *
 * 실제 카페 사진 + 공유 시트(앱 아이콘 줄에서 땅콩만 강조 + `땅콩으로 공유했어요` 배지).
 * 시트가 살짝 올라오고 땅콩 아이콘·배지가 부드럽게 강조되는 데모 모션을 넣는다.
 */
function ShareArt({ active, animated, tight }: ArtProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const sheet = useDemoProgress(active, animated, 140, 460);
  const spot = useDemoProgress(active, animated, 660, 560);
  const sheetY = sheet.interpolate({ inputRange: [0, 1], outputRange: [40, 0] });
  const sheetOpacity = sheet.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0, 1, 1] });
  const peanutScale = spot.interpolate({ inputRange: [0, 0.5, 1], outputRange: [1, 1.16, 1] });
  const badgeOpacity = spot.interpolate({ inputRange: [0, 0.25, 1], outputRange: [0, 1, 1] });
  const badgeY = spot.interpolate({ inputRange: [0, 1], outputRange: [4, 0] });
  const badgeScale = spot.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0.88, 1.05, 1] });

  return (
    <PhoneFrame tight={tight}>
      <View style={styles.igHead}>
        <View style={styles.igAvatar}>
          <Ionicons name="person" size={9} color={colors.inkFaint} />
        </View>
        <View style={styles.igWho}>
          <Text allowFontScaling={false} style={styles.igUser}>seongsu_cafe</Text>
          <Text allowFontScaling={false} style={styles.igPlace}>서울 성동구</Text>
        </View>
        <Ionicons name="ellipsis-horizontal" size={11} color={colors.inkFaint} />
      </View>
      <Image source={require('../../assets/onboarding-cafe.jpg')} style={styles.igPhoto} resizeMode="cover" />

      <Animated.View style={[styles.shareSheet, { opacity: sheetOpacity, transform: [{ translateY: sheetY }] }]}>
        <View style={styles.sheetGrip} />
        <View style={styles.sheetHead}>
          <View style={styles.sheetAppIcon}>
            <Ionicons name="bookmark" size={9} color={colors.accentIcon} />
          </View>
          <Text allowFontScaling={false} style={styles.sheetHeadTitle}>땅콩 시작하기</Text>
          <View style={styles.flexFill} />
          <View style={styles.sheetClose}>
            <Ionicons name="close" size={9} color={colors.inkFaint} />
          </View>
        </View>

        <View style={styles.shareIcons}>
          <View style={styles.shareIconItem}>
            <View style={styles.shareIconBox}>
              <Ionicons name="notifications-outline" size={12} color={colors.inkSoft} />
            </View>
            <Text allowFontScaling={false} style={styles.shareIconLabel}>미리 알림</Text>
          </View>
          <Animated.View style={[styles.shareIconItem, { transform: [{ scale: peanutScale }] }]}>
            <View style={[styles.shareIconBox, styles.shareIconBoxOn]}>
              <Ionicons name="bookmark" size={12} color={colors.accentIcon} />
            </View>
            <Text allowFontScaling={false} style={[styles.shareIconLabel, styles.shareIconLabelOn]}>땅콩</Text>
          </Animated.View>
          <View style={styles.shareIconItem}>
            <View style={styles.shareIconBox}>
              <Ionicons name="ellipsis-horizontal" size={12} color={colors.inkSoft} />
            </View>
            <Text allowFontScaling={false} style={styles.shareIconLabel}>더 보기</Text>
          </View>
        </View>

        <View style={styles.shareActionRow}>
          <Text allowFontScaling={false} style={styles.shareActionText}>Copy</Text>
          <Ionicons name="copy-outline" size={10} color={colors.inkSoft} />
        </View>
        <View style={styles.shareActionRow}>
          <Text allowFontScaling={false} style={styles.shareActionText}>파일에 저장</Text>
          <Ionicons name="folder-outline" size={10} color={colors.inkSoft} />
        </View>

        <Animated.View style={[styles.shareDone, { opacity: badgeOpacity, transform: [{ translateY: badgeY }, { scale: badgeScale }] }]}>
          <Ionicons name="checkmark" size={10} color={colors.accentDark} />
          <Text allowFontScaling={false} style={styles.shareDoneText}>땅콩으로 공유했어요</Text>
        </Animated.View>
        <View style={styles.homeBar} />
      </Animated.View>
    </PhoneFrame>
  );
}

/**
 * 2단계: 공유된 링크가 `장소 저장하기` 화면에서 장소 카드로 바뀐다.
 * 실제 카페 사진 썸네일 + `어니언 성수` · 주소 + `이름·주소 자동으로 채움` 배지.
 */
function SaveArt({ active, animated, tight }: ArtProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const card = useDemoProgress(active, animated, 160, 440);
  const badge = useDemoProgress(active, animated, 560, 420);
  const cardY = card.interpolate({ inputRange: [0, 1], outputRange: [16, 0] });
  const cardOpacity = card.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0, 1, 1] });
  const badgeOpacity = badge.interpolate({ inputRange: [0, 0.3, 1], outputRange: [0, 1, 1] });
  const badgeScale = badge.interpolate({ inputRange: [0, 0.55, 1], outputRange: [0.86, 1.05, 1] });

  return (
    <PhoneFrame tight={tight}>
      <View style={styles.saveHead}>
        <Ionicons name="close" size={11} color={colors.inkSoft} />
        <Text allowFontScaling={false} style={styles.saveHeadTitle}>장소 저장하기</Text>
        <View style={styles.saveHeadSpacer} />
      </View>
      <View style={styles.saveBody}>
        <View style={styles.findLink}>
          <Ionicons name="link-outline" size={10} color={colors.inkSoft} />
          <Text allowFontScaling={false} style={styles.findLinkText} numberOfLines={1}>instagram.com/reel/…</Text>
        </View>

        <Animated.View style={[styles.findCard, { opacity: cardOpacity, transform: [{ translateY: cardY }] }]}>
          <View style={styles.saveCardTop}>
            <Image source={require('../../assets/onboarding-cafe.jpg')} style={styles.saveThumb} resizeMode="cover" />
            <View style={styles.saveCardInfo}>
              <Text allowFontScaling={false} style={styles.saveName} numberOfLines={1}>어니언 성수</Text>
              <View style={styles.saveSourceRow}>
                <Ionicons name="logo-instagram" size={8} color={colors.inkFaint} />
                <Text allowFontScaling={false} style={styles.saveSource}>인스타 릴스</Text>
              </View>
            </View>
          </View>
          <View style={styles.saveAddressRow}>
            <Ionicons name="location" size={9} color={colors.accentIcon} />
            <Text allowFontScaling={false} style={styles.saveExampleAddress} numberOfLines={1}>서울 성동구 아차산로9길 8</Text>
          </View>
          <Animated.View style={[styles.saveBadge, { opacity: badgeOpacity, transform: [{ scale: badgeScale }] }]}>
            <Ionicons name="sparkles" size={9} color={colors.accentDark} />
            <Text allowFontScaling={false} style={styles.saveBadgeText}>이름·주소 자동으로 채움</Text>
          </Animated.View>
        </Animated.View>

        <View style={styles.saveSpacer} />
        <View style={styles.saveCta}>
          <Ionicons name="pin" size={10} color={colors.onPrimary} />
          <Text allowFontScaling={false} style={styles.saveCtaText}>{SAVE_LABELS.save}</Text>
        </View>
        <View style={styles.homeBar} />
      </View>
    </PhoneFrame>
  );
}

/**
 * 3단계: 실제 지도 배경 위에 번호 핀 셋, 아래 시트에 `성수 데이트` 폴더와
 * 번호가 붙은 장소 목록(성수다락 / 난포 성수 / 어니언 성수), 동선·같이 가자 칩.
 */
function MapArt({ active, animated, tight }: ArtProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const sheet = useDemoProgress(active, animated, 60, 440);
  const pin1 = useDemoProgress(active, animated, 220, 420);
  const pin2 = useDemoProgress(active, animated, 320, 420);
  const pin3 = useDemoProgress(active, animated, 420, 420);
  const sheetY = sheet.interpolate({ inputRange: [0, 1], outputRange: [28, 0] });
  const sheetOpacity = sheet.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0, 1, 1] });

  return (
    <PhoneFrame tight={tight}>
      <View style={styles.mapArea}>
        <Image source={require('../../assets/onboarding-map.png')} style={styles.mapBg} resizeMode="cover" />
        <Animated.View
          style={[
            styles.mapPin,
            styles.mapPin1,
            {
              opacity: pin1.interpolate({ inputRange: [0, 0.4, 1], outputRange: [0, 1, 1] }),
              transform: [
                { translateY: pin1.interpolate({ inputRange: [0, 1], outputRange: [-10, 0] }) },
                { scale: pin1.interpolate({ inputRange: [0, 0.6, 1], outputRange: [0.5, 1.12, 1] }) },
              ],
            },
          ]}
        >
          <View style={styles.mapPinHead}>
            <Text allowFontScaling={false} style={styles.mapPinNo}>1</Text>
          </View>
          <View style={styles.mapPinTail} />
        </Animated.View>
        <Animated.View
          style={[
            styles.mapPin,
            styles.mapPin2,
            {
              opacity: pin2.interpolate({ inputRange: [0, 0.4, 1], outputRange: [0, 1, 1] }),
              transform: [
                { translateY: pin2.interpolate({ inputRange: [0, 1], outputRange: [-10, 0] }) },
                { scale: pin2.interpolate({ inputRange: [0, 0.6, 1], outputRange: [0.5, 1.12, 1] }) },
              ],
            },
          ]}
        >
          <View style={styles.mapPinHead}>
            <Text allowFontScaling={false} style={styles.mapPinNo}>2</Text>
          </View>
          <View style={styles.mapPinTail} />
        </Animated.View>
        <Animated.View
          style={[
            styles.mapPin,
            styles.mapPin3,
            {
              opacity: pin3.interpolate({ inputRange: [0, 0.4, 1], outputRange: [0, 1, 1] }),
              transform: [
                { translateY: pin3.interpolate({ inputRange: [0, 1], outputRange: [-10, 0] }) },
                { scale: pin3.interpolate({ inputRange: [0, 0.6, 1], outputRange: [0.5, 1.12, 1] }) },
              ],
            },
          ]}
        >
          <View style={styles.mapPinHead}>
            <Text allowFontScaling={false} style={styles.mapPinNo}>3</Text>
          </View>
          <View style={styles.mapPinTail} />
        </Animated.View>
      </View>

      <Animated.View style={[styles.mapSheet, { opacity: sheetOpacity, transform: [{ translateY: sheetY }] }]}>
        <View style={styles.sheetGrip} />
        <View style={styles.folderHead}>
          <View style={styles.folderIcon}>
            <Ionicons name="folder" size={10} color={colors.accentIcon} />
          </View>
          <Text allowFontScaling={false} style={styles.folderName}>성수 데이트</Text>
          <Text allowFontScaling={false} style={styles.folderCount}>3곳</Text>
          <View style={styles.flexFill} />
          <Ionicons name="ellipsis-horizontal" size={10} color={colors.inkFaint} />
        </View>
        <View style={styles.placeList}>
          <View style={styles.placeRow}>
            <View style={styles.placeNo}>
              <Text allowFontScaling={false} style={styles.placeNoText}>1</Text>
            </View>
            <Text allowFontScaling={false} style={styles.placeName}>성수다락</Text>
          </View>
          <View style={styles.placeRow}>
            <View style={styles.placeNo}>
              <Text allowFontScaling={false} style={styles.placeNoText}>2</Text>
            </View>
            <Text allowFontScaling={false} style={styles.placeName}>난포 성수</Text>
          </View>
          <View style={styles.placeRow}>
            <View style={styles.placeNo}>
              <Text allowFontScaling={false} style={styles.placeNoText}>3</Text>
            </View>
            <Text allowFontScaling={false} style={styles.placeName}>어니언 성수</Text>
          </View>
        </View>
        <View style={styles.mapChips}>
          <View style={styles.mapChip}>
            <Ionicons name="git-branch-outline" size={9} color={colors.inkSoft} />
            <Text allowFontScaling={false} style={styles.mapChipText}>동선</Text>
          </View>
          <View style={styles.mapChip}>
            <Ionicons name="paper-plane-outline" size={9} color={colors.inkSoft} />
            <Text allowFontScaling={false} style={styles.mapChipText}>같이 가자</Text>
          </View>
        </View>
        <View style={styles.homeBar} />
      </Animated.View>
    </PhoneFrame>
  );
}

function StepArt({ kind, active, animated, tight }: { kind: GuideStepKey } & ArtProps) {
  if (kind === 'share') return <ShareArt active={active} animated={animated} tight={tight} />;
  if (kind === 'save') return <SaveArt active={active} animated={animated} tight={tight} />;
  return <MapArt active={active} animated={animated} tight={tight} />;
}

/**
 * 사용 방법 안내(첫 사용·설정 → 사용법).
 *
 * 2026-12-17 서우 님: "사용방법도 쏙핀처럼 바꾸고 싶음" → 가로로 한 장씩 넘기는 3단계.
 * 2026-12-20 서우 님: "사용방법쪽 맘에안들어 쏙핀처럼만들어" → 회색 와이어프레임을 버리고,
 * 쏙핀 사용 흐름 데모처럼 **아이폰 목업 안의 살아있는 화면**으로 바꿨다
 * (1단계 실제 게시물 사진 + iOS 공유 시트, 2단계 장소 저장하기 카드, 3단계 지도 + 폴더 시트).
 * 아래에는 점 인디케이터와 `다음` 버튼 하나만 둔다. 마지막 장에서 `복사한 링크로 담아보기`
 * 로 바로 이어지고, `나중에 할게요` 는 처음부터 끝까지 그 자리에 있다.
 *
 * 캐릭터는 쓰지 않는다(스플래시 전용 규칙). 넘김은 스와이프와 `다음` 둘 다 된다.
 */
export function OnboardingGuide({ visible, onClose, onTryLink, onExit }: OnboardingGuideProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const { animated } = useMotionSettings();
  const { width, height } = useWindowDimensions();
  const tight = height < layout.shortHeight;
  const pager = useRef<ComponentRef<typeof ScrollView> | null>(null);
  const [index, setIndex] = useState(0);
  const last = GUIDE_STEPS.length - 1;
  const onLast = index >= last;

  const closeWith = (reason: 'try_link' | 'later' | 'close') => {
    onExit?.(reason);
    onClose();
  };

  // 안드로이드 뒤로가기: 안내를 닫는다.
  useAndroidBack(() => closeWith('close'), visible);

  // 다시 열면 늘 1단계부터 — 지난번에 보던 장이 남아 있으면 처음 보는 사람이 헷갈린다.
  useEffect(() => {
    if (!visible) return;
    setIndex(0);
    pager.current?.scrollTo({ x: 0, animated: false });
  }, [visible]);

  /** 안내를 닫고 바로 링크 담기를 연다. 안내는 네이티브 Modal 이 아니라 화면 안 오버레이라
   *  모달이 겹쳐 멈추는 일이 없다(App 의 설정 → 사용법 경로 포함). */
  const closeAndTryLink = () => {
    closeWith('try_link');
    onTryLink();
  };

  const goTo = (next: number) => {
    const target = Math.max(0, Math.min(last, next));
    setIndex(target);
    pager.current?.scrollTo({ x: target * width, animated: true });
  };

  /** 스와이프가 멈춘 자리로 지금 장을 맞춘다(점 표시·CTA 라벨이 따라온다). */
  const onSwipeEnd = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (width <= 0) return;
    const page = Math.round(event.nativeEvent.contentOffset.x / width);
    setIndex(Math.max(0, Math.min(last, page)));
  };

  if (!visible) return null;

  return (
    <View
      style={[styles.screen, styles.overlay, { paddingTop: insets.top, paddingBottom: insets.bottom }]}
      accessibilityViewIsModal
    >
      <View style={styles.top}>
        {/* 2026-12-18 구름이 4차 E 확정 문구(안 1). 예전 머리말 `사용 방법` 은 위 micro 라벨로 남긴다. */}
        <View style={styles.topCopy}>
          <Text style={styles.kicker}>사용 방법</Text>
          <Text accessibilityRole="header" lineBreakStrategyIOS="hangul-word" style={styles.brand}>{GUIDE_INTRO.headline}</Text>
          <Text lineBreakStrategyIOS="hangul-word" style={styles.intro}>{GUIDE_INTRO.body}</Text>
        </View>
        <PressableScale accessibilityRole="button" accessibilityLabel="사용 방법 닫기" onPress={() => closeWith('close')} style={styles.close}>
          <Ionicons name="close" size={22} color={colors.ink} />
        </PressableScale>
      </View>

      <ScrollView
        ref={pager}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onMomentumScrollEnd={onSwipeEnd}
        style={styles.pager}
        contentContainerStyle={styles.pagerContent}
      >
        {GUIDE_STEPS.map((step, stepIndex) => {
          const active = index === stepIndex;
          return (
            <View key={step.key} style={[styles.page, { width }]}>
              {/* 9차 B: 기기 글씨를 최대로 키우면 시각 영역과 팁 줄이 아래 버튼 뒤로 잘려
                  끝까지 볼 수 없었다. 페이지 안을 세로 스크롤로 두어 큰 글씨에서도 다 읽힌다
                  (보통 글씨에서는 내용이 짧아 스크롤이 생기지 않는다). */}
              <ScrollView
                style={styles.pageScroll}
                contentContainerStyle={styles.pageScrollContent}
                showsVerticalScrollIndicator={false}
              >
                <View style={[styles.pageInner, tight ? styles.pageInnerTight : null]}>
                  <FadeView animated={animated} rise={8} replayKey={`${step.key}-${active}`}>
                    <Text style={styles.stepNo}>{stepIndex + 1} / {GUIDE_STEPS.length}</Text>
                    {/* 2026-12-17 AI 테스터(현식·지은): 제목이 `찾/아요`, 본문이 `져요.` 처럼 어절 중간에서
                        끊겼다. iOS 한국어 줄바꿈은 hangul-word(어절 단위)로 두어 낱말을 쪼개지 않는다. */}
                    {/* 8차 B: 제목·설명 칸의 최소 높이를 세 단계 모두 같게 잡아, 제목이 한 줄인 2·3단계에서도
                        1단계와 같은 자리에서 시작한다(단계를 넘길 때 제목이 위아래로 뛰지 않는다). */}
                    <View style={styles.titleSlot}>
                      <Text accessibilityRole="header" lineBreakStrategyIOS="hangul-word" style={styles.title}>{step.title}</Text>
                    </View>
                    <View style={styles.bodySlot}>
                      <Text lineBreakStrategyIOS="hangul-word" style={styles.body}>{step.body}</Text>
                    </View>
                  </FadeView>
                  <FadeView
                    animated={animated}
                    delay={60}
                    rise={8}
                    style={[styles.stage, tight ? styles.stageTight : null]}
                    replayKey={`${step.key}-art-${active}`}
                  >
                    <StepArt kind={step.key} active={active} animated={animated} tight={tight} />
                  </FadeView>
                  {step.key === 'share' ? (
                    <View style={styles.tip}>
                      <Ionicons name="information-circle-outline" size={15} color={colors.inkFaint} />
                      <Text style={styles.tipText}>{guideShareHint(Platform.OS)}</Text>
                    </View>
                  ) : <View style={styles.tipSlot} />}
                </View>
              </ScrollView>
            </View>
          );
        })}
      </ScrollView>

      <View style={styles.dots} accessibilityLabel={`${index + 1} / ${GUIDE_STEPS.length} 단계`}>
        {GUIDE_STEPS.map((step, stepIndex) => (
          <View key={`dot-${step.key}`}
            style={[styles.dot, stepIndex === index ? styles.dotOn : null]} />
        ))}
      </View>

      <View style={styles.footer}>
        {onLast ? (
          <>
            <Button label="복사한 링크로 담아보기" icon="add" fullWidth onPress={closeAndTryLink} />
            <PressableScale accessibilityRole="button" accessibilityLabel="나중에 하기" onPress={() => closeWith('later')} style={styles.later}>
              <Text style={styles.laterText}>나중에 할게요</Text>
            </PressableScale>
          </>
        ) : (
          <>
            <Button label="다음" fullWidth onPress={() => goTo(index + 1)} />
            <PressableScale accessibilityRole="button" accessibilityLabel="나중에 하기" onPress={() => closeWith('later')} style={styles.later}>
              <Text style={styles.laterText}>나중에 할게요</Text>
            </PressableScale>
          </>
        )}
      </View>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.surface },
  overlay: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, zIndex: 60, elevation: 60 },
  top: {
    width: '100%', maxWidth: layout.contentMaxWidth, alignSelf: 'center', paddingHorizontal: spacing.screen,
    flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', minHeight: 54,
    paddingTop: spacing.sm, gap: spacing.sm,
  },
  topCopy: { flex: 1, minWidth: 0, gap: 2 },
  kicker: { ...typography.micro, color: colors.inkFaint, fontWeight: '700', letterSpacing: 0.4 },
  brand: { ...typography.title, color: colors.ink },
  intro: { ...typography.small, color: colors.inkSoft },
  close: { minHeight: touchSize, minWidth: touchSize, alignItems: 'flex-end', justifyContent: 'center' },
  pager: { flex: 1 },
  pagerContent: { alignItems: 'stretch' },
  // 8차 B: 페이지가 페이저 높이를 그대로 채우고, 제목·설명·시각 영역 그룹을
  // 헤더와 하단(점 표시·버튼) 사이 공간의 세로 가운데에 둔다.
  page: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: spacing.screen, paddingVertical: spacing.md },
  // 9차 B: 큰 글씨에서 내용이 잘리지 않게 페이지 안을 세로로 스크롤한다.
  pageScroll: { flexGrow: 1, flexShrink: 1 },
  pageScrollContent: { flexGrow: 1, justifyContent: 'center' },
  pageInner: { width: '100%', maxWidth: layout.contentMaxWidth, alignSelf: 'center', gap: spacing.md },
  pageInnerTight: { gap: spacing.sm },
  stepNo: { ...typography.micro, color: colors.accentDark, fontWeight: '800', letterSpacing: 0.4 },
  // 세 단계 모두 같은 최소 높이 — 1단계 제목(두 줄)과 같은 자리에서 제목이 시작한다.
  // paddingTop(8)을 포함한 높이: 제목 두 줄 68 + 8 = 76, 설명 두 줄 44 + 8 = 52.
  titleSlot: { minHeight: 76, paddingTop: spacing.sm },
  title: { ...typography.display, color: colors.ink },
  bodySlot: { minHeight: 52, paddingTop: spacing.sm },
  body: { ...typography.body, color: colors.inkSoft, lineHeight: 22 },
  // 2026-12-20: 회색 카드 대신 아이폰 목업이 설 자리. 세 단계 높이를 같게 둬 넘길 때 흔들리지 않는다.
  stage: { height: 304, alignItems: 'center', justifyContent: 'center' },
  stageTight: { height: 248 },

  // ── 시연용 아이폰 목업 ──────────────────────────────────────────────
  phoneBox: { width: 166, height: 300, alignItems: 'center', justifyContent: 'center' },
  phoneBoxTight: { width: 133, height: 240 },
  phoneScaler: { width: 166, height: 300 },
  phoneScalerTight: { transform: [{ scale: 0.8 }] },
  phoneFrame: {
    flex: 1,
    padding: 5,
    borderRadius: 32,
    backgroundColor: '#1B1E24',
    borderWidth: 1,
    borderColor: colors.lineStrong,
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.16,
    shadowRadius: 20,
    elevation: 8,
  },
  phoneScreen: { flex: 1, borderRadius: 26, overflow: 'hidden', backgroundColor: colors.surface },
  statusBar: {
    height: 22, marginTop: 3, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 12,
  },
  statusTime: { width: 30, fontSize: 8.5, fontWeight: '700', color: colors.ink, letterSpacing: 0.1 },
  statusIsland: {
    position: 'absolute', left: '50%', top: 1, marginLeft: -19,
    width: 38, height: 11, borderRadius: 6, backgroundColor: '#0B0D10',
  },
  statusIcons: { flexDirection: 'row', alignItems: 'center', gap: 2 },

  // ── 1단계: 인스타 게시물 + 공유 시트 ────────────────────────────────
  igHead: { minHeight: 24, flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 9, paddingBottom: 4 },
  igAvatar: {
    width: 16, height: 16, borderRadius: 8, backgroundColor: colors.surfaceMuted,
    alignItems: 'center', justifyContent: 'center',
  },
  igWho: { flex: 1, minWidth: 0 },
  igUser: { fontSize: 8.5, fontWeight: '700', color: colors.ink, lineHeight: 10 },
  igPlace: { fontSize: 7, color: colors.inkFaint, lineHeight: 9 },
  igPhoto: { flex: 1, width: '100%', minHeight: 0, backgroundColor: colors.surfaceMuted },
  shareSheet: {
    marginTop: -8,
    borderTopLeftRadius: 14,
    borderTopRightRadius: 14,
    backgroundColor: colors.surface,
    paddingTop: 5,
    paddingHorizontal: 9,
    paddingBottom: 6,
    ...shadow.floatSoft,
  },
  sheetGrip: { alignSelf: 'center', width: 26, height: 3, borderRadius: 2, backgroundColor: colors.lineStrong, marginBottom: 5 },
  sheetHead: { height: 18, flexDirection: 'row', alignItems: 'center', gap: 5, marginBottom: 5 },
  sheetAppIcon: {
    width: 16, height: 16, borderRadius: 5, backgroundColor: colors.accentSoft,
    alignItems: 'center', justifyContent: 'center',
  },
  sheetHeadTitle: { fontSize: 8.5, fontWeight: '700', color: colors.ink },
  sheetClose: {
    width: 16, height: 16, borderRadius: 8, backgroundColor: colors.card,
    alignItems: 'center', justifyContent: 'center',
  },
  shareIcons: { flexDirection: 'row', justifyContent: 'space-around', alignItems: 'flex-start', marginBottom: 5 },
  shareIconItem: { width: 38, alignItems: 'center', gap: 2 },
  shareIconBox: {
    width: 27, height: 27, borderRadius: 8, backgroundColor: colors.card,
    alignItems: 'center', justifyContent: 'center',
  },
  shareIconBoxOn: { backgroundColor: colors.accentSoft, borderWidth: 1, borderColor: colors.accentIcon },
  shareIconLabel: { fontSize: 6.5, fontWeight: '500', color: colors.inkFaint },
  shareIconLabelOn: { color: colors.accentDark, fontWeight: '700' },
  shareActionRow: {
    height: 20, borderRadius: 7, backgroundColor: colors.card, flexDirection: 'row', alignItems: 'center',
    justifyContent: 'space-between', paddingHorizontal: 7, marginBottom: 4,
  },
  shareActionText: { fontSize: 7.5, fontWeight: '500', color: colors.ink },
  shareDone: {
    minHeight: 22, borderRadius: 8, backgroundColor: colors.accentSoft, flexDirection: 'row', alignItems: 'center',
    justifyContent: 'center', gap: 3, paddingHorizontal: 6, marginTop: 1,
  },
  shareDoneText: { fontSize: 7.5, fontWeight: '700', color: colors.accentDark },
  homeBar: { alignSelf: 'center', width: 34, height: 3, borderRadius: 2, backgroundColor: colors.lineStrong, marginTop: 4 },
  flexFill: { flex: 1 },

  // ── 2단계: 장소 저장하기 카드 ────────────────────────────────────────
  saveHead: {
    height: 26, marginTop: 3, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 11,
  },
  saveHeadTitle: { fontSize: 9.5, fontWeight: '700', color: colors.ink },
  saveHeadSpacer: { width: 12 },
  saveBody: { flex: 1, paddingHorizontal: 11, paddingTop: 7, paddingBottom: 4, gap: 6 },
  findLink: {
    height: 21, borderRadius: 7, backgroundColor: colors.card, flexDirection: 'row', alignItems: 'center',
    gap: 4, paddingHorizontal: 7,
  },
  findLinkText: { flex: 1, fontSize: 7.5, color: colors.inkSoft },
  findCard: { borderRadius: 11, backgroundColor: colors.card, padding: 7, gap: 5 },
  saveCardTop: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  saveThumb: { width: 44, height: 44, borderRadius: 8, backgroundColor: colors.surfaceMuted },
  saveCardInfo: { flex: 1, minWidth: 0, gap: 3 },
  saveName: { fontSize: 10.5, fontWeight: '700', color: colors.ink },
  saveSourceRow: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  saveSource: { fontSize: 7, color: colors.inkFaint },
  saveAddressRow: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  saveExampleAddress: { flex: 1, fontSize: 7.5, color: colors.inkSoft },
  saveBadge: {
    alignSelf: 'flex-start', minHeight: 21, borderRadius: radius.pill, backgroundColor: colors.accentSoft,
    flexDirection: 'row', alignItems: 'center', gap: 3, paddingHorizontal: 7,
  },
  saveBadgeText: { fontSize: 7.5, fontWeight: '700', color: colors.accentDark },
  saveSpacer: { flex: 1 },
  saveCta: {
    height: 24, borderRadius: radius.pill, backgroundColor: colors.primary, flexDirection: 'row', alignItems: 'center',
    justifyContent: 'center', gap: 4,
  },
  saveCtaText: { fontSize: 8.5, fontWeight: '700', color: colors.onPrimary },

  // ── 3단계: 지도 + 폴더 시트 ──────────────────────────────────────────
  mapArea: { flex: 1, minHeight: 0, backgroundColor: colors.surfaceMuted, overflow: 'hidden' },
  mapBg: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, width: '100%', height: '100%' },
  mapPin: { position: 'absolute', width: 18, height: 24, alignItems: 'center' },
  mapPin1: { left: '16%', top: 14 },
  mapPin2: { left: '45%', top: 42 },
  mapPin3: { left: '72%', top: 20 },
  mapPinHead: {
    width: 17, height: 17, borderRadius: 9, backgroundColor: colors.accentIcon, borderWidth: 1.5,
    borderColor: colors.surface, alignItems: 'center', justifyContent: 'center', zIndex: 2,
  },
  mapPinNo: { fontSize: 7.5, fontWeight: '800', color: colors.onPeanut, lineHeight: 9 },
  mapPinTail: {
    position: 'absolute', bottom: 2, width: 6, height: 6, borderRadius: 1.5,
    backgroundColor: colors.accentIcon, transform: [{ rotate: '45deg' }],
  },
  mapSheet: {
    borderTopLeftRadius: 14,
    borderTopRightRadius: 14,
    backgroundColor: colors.surface,
    paddingTop: 5,
    paddingHorizontal: 9,
    paddingBottom: 6,
    ...shadow.floatSoft,
  },
  folderHead: { height: 20, flexDirection: 'row', alignItems: 'center', gap: 5, marginBottom: 5 },
  folderIcon: {
    width: 18, height: 18, borderRadius: 6, backgroundColor: colors.accentSoft,
    alignItems: 'center', justifyContent: 'center',
  },
  folderName: { fontSize: 9, fontWeight: '700', color: colors.ink },
  folderCount: { fontSize: 7.5, fontWeight: '600', color: colors.inkFaint },
  placeList: { gap: 3, marginBottom: 5 },
  placeRow: { height: 17, flexDirection: 'row', alignItems: 'center', gap: 5 },
  placeNo: {
    width: 14, height: 14, borderRadius: 7, backgroundColor: colors.accentSoft,
    alignItems: 'center', justifyContent: 'center',
  },
  placeNoText: { fontSize: 7, fontWeight: '800', color: colors.accentDark },
  placeName: { fontSize: 8.5, fontWeight: '600', color: colors.ink },
  mapChips: { flexDirection: 'row', gap: 5 },
  mapChip: {
    minHeight: 21, borderRadius: radius.pill, backgroundColor: colors.card, flexDirection: 'row', alignItems: 'center',
    gap: 3, paddingHorizontal: 8,
  },
  mapChipText: { fontSize: 7.5, fontWeight: '600', color: colors.inkSoft },

  tip: { flexDirection: 'row', alignItems: 'flex-start', gap: 6, paddingHorizontal: spacing.xs },
  // 1단계에만 있는 팁 한 줄의 자리를 2·3단계에도 빈 칸으로 잡아 세 단계의 그룹 높이를 맞춘다.
  tipSlot: { minHeight: 16 },
  tipText: { ...typography.micro, color: colors.inkFaint, fontWeight: '400', flex: 1, lineHeight: 16 },
  dots: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: spacing.md },
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.lineStrong },
  /** 지금 장 표시는 앰버 알약(길게) — 어느 장에 있는지 한눈에. */
  dotOn: { width: 18, backgroundColor: colors.accentIcon },
  footer: {
    width: '100%', maxWidth: layout.contentMaxWidth, alignSelf: 'center',
    gap: spacing.xs, paddingHorizontal: spacing.screen, paddingTop: spacing.xs, paddingBottom: spacing.sm,
  },
  later: { minHeight: touchSize, alignItems: 'center', justifyContent: 'center' },
  laterText: { ...typography.small, color: colors.inkSoft },
});
