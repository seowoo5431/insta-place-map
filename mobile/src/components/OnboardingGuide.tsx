import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { Platform, ScrollView, StyleSheet, Text, View, useWindowDimensions, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useAndroidBack } from '../hooks/useAndroidBack';
import { useMotionSettings } from '../hooks/useMotionSettings';
import { layout, radius, spacing, touchSize, typography } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import { GUIDE_INTRO, GUIDE_STEPS, guideShareHint, type GuideStepKey } from '../utils/guide';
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

/**
 * 1단계: 게시물 → 공유 → 땅콩.
 *
 * 9차 D(구름이): 칩 한 줄만 있어 카드 안이 비어 보였다. 실제 화면 조각처럼 **공유 시트 모양**을
 * 그린다 — 위에는 게시물 카드 조각, 아래는 아래에서 올라온 공유 시트(앱 아이콘 줄, 땅콩만 강조).
 * 새 기능을 약속하지 않고 지금 흐름(다른 앱에서 공유 → 땅콩)만 그대로 보여 준다.
 */
function ShareArt() {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <View style={styles.shareArt} accessible={false} importantForAccessibility="no-hide-descendants">
      <View style={styles.postMock}>
        <View style={styles.postMockHead}>
          <View style={styles.postMockAvatar} />
          <View style={styles.postMockBars}>
            <View style={[styles.mockBar, styles.mockBarWide]} />
            <View style={[styles.mockBar, styles.mockBarNarrow]} />
          </View>
          <Ionicons name="logo-instagram" size={15} color={colors.inkFaint} />
        </View>
        <View style={styles.postMockPhoto}>
          <Ionicons name="image-outline" size={18} color={colors.inkFaint} />
        </View>
      </View>

      <View style={styles.shareSheetMock}>
        <View style={styles.sheetGrip} />
        <View style={styles.shareSheetRow}>
          <View style={styles.shareSheetIcon}>
            <Ionicons name="ellipsis-horizontal" size={15} color={colors.inkSoft} />
          </View>
          <View style={styles.shareSheetIcon}>
            <Ionicons name="link-outline" size={15} color={colors.inkSoft} />
          </View>
          <View style={[styles.shareSheetIcon, styles.shareSheetIconOn]}>
            <Ionicons name="bookmark" size={15} color={colors.accentIcon} />
          </View>
          <View style={styles.shareSheetIcon}>
            <Ionicons name="paper-plane-outline" size={15} color={colors.inkSoft} />
          </View>
        </View>
        <View style={styles.shareSheetLabels}>
          <Text style={styles.shareSheetLabel}>공유</Text>
          <Text style={styles.shareSheetLabel}>복사</Text>
          <Text style={[styles.shareSheetLabel, styles.shareSheetLabelOn]}>땅콩</Text>
          <Text style={styles.shareSheetLabel}>보내기</Text>
        </View>
      </View>
    </View>
  );
}

/** 2단계: 링크 → AI가 찾은 이름·주소 카드 (한 번에 확인). */
function FindArt() {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <View style={styles.findArt} accessible={false} importantForAccessibility="no-hide-descendants">
      <View style={styles.findLink}>
        <Ionicons name="link-outline" size={16} color={colors.inkSoft} />
        <Text style={styles.findLinkText} numberOfLines={1}>instagram.com/reel/…</Text>
        <Ionicons name="close-circle" size={14} color={colors.inkFaint} />
      </View>
      <Ionicons name="arrow-down" size={14} color={colors.inkFaint} />
      <View style={styles.findCard}>
        <View style={styles.saveThumb}>
          <Ionicons name="storefront-outline" size={20} color={colors.inkSoft} />
          <View style={styles.saveCheck}>
            <Ionicons name="checkmark" size={11} color={colors.onPrimary} />
          </View>
        </View>
        {/* 12차 E: 회색 스켈레톤 바 대신 **실제 예시 이름·주소**를 넣어 무엇이 채워지는지 보여 준다. */}
        <View style={styles.saveBars}>
          <Text style={styles.saveExampleName} numberOfLines={1}>어니언 성수</Text>
          <View style={styles.saveAddressRow}>
            <Ionicons name="location" size={10} color={colors.inkFaint} />
            <Text style={styles.saveExampleAddress} numberOfLines={1}>서울 성동구 아차산로9길 8</Text>
          </View>
        </View>
      </View>
      {/* 10차 E1(구름이): 카드 아래 절반이 비어 보였다. 링크 → 찾은 값 → 확인의 흐름이
          한눈에 이어지도록, AI가 채우는 값을 칩으로 늘어놓고 마지막에 `자동으로 채움`을 둔다.
          새 기능을 약속하지 않고 지금 저장 카드가 채우는 값(이름·주소·메뉴)만 보여 준다. */}
      <View style={styles.findBadgeRow}>
        {/* 12차 E: 메뉴는 못 읽는 경우가 많아 "✓ 메뉴" 약속을 뺐다. 이름·주소만 약속한다. */}
        <View style={styles.artChip}>
          <Ionicons name="checkmark" size={12} color={colors.inkSoft} />
          <Text style={styles.artChipText}>이름</Text>
        </View>
        <View style={styles.artChip}>
          <Ionicons name="checkmark" size={12} color={colors.inkSoft} />
          <Text style={styles.artChipText}>주소</Text>
        </View>
        {/* 13차 P1-4: `자동 확인`은 확인까지 해 준다는 약속으로 보였다(12차 실측 자동 완료 69.2%,
            확인 필요 23.3%). 채워 주는 것만 약속하도록 `자동으로 채움`으로 낮췄다. */}
        <View style={[styles.artChip, styles.artChipOn]}>
          <Ionicons name="sparkles" size={13} color={colors.accentIcon} />
          <Text style={[styles.artChipText, styles.artChipTextOn]}>자동으로 채움</Text>
        </View>
      </View>
    </View>
  );
}

/** 3단계: 지도 위 핀 + 폴더 칩 + 동선·공유. */
function MapArt() {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <View style={styles.mapArt} accessible={false} importantForAccessibility="no-hide-descendants">
      <View style={styles.mapGrid}>
        {/* 9차 D: 빈 사각형이 아니라 지도처럼 보이게 — 길(헤어라인) 위에 핀 셋. */}
        <View style={[styles.mapRoad, styles.mapRoadH1]} />
        <View style={[styles.mapRoad, styles.mapRoadH2]} />
        <View style={[styles.mapRoad, styles.mapRoadV1]} />
        <View style={[styles.mapRoad, styles.mapRoadV2]} />
        <View style={styles.mapPinWrapA}>
          <Ionicons name="location" size={20} color={colors.accentIcon} />
        </View>
        <View style={styles.mapPinWrapB}>
          <Ionicons name="location" size={16} color={colors.inkFaint} />
        </View>
        <View style={styles.mapPinWrapC}>
          <Ionicons name="location" size={16} color={colors.inkFaint} />
        </View>
      </View>
      <View style={styles.folderChips}>
        <View style={[styles.artChip, styles.artChipOn]}>
          <Ionicons name="folder" size={14} color={colors.accentIcon} />
          <Text style={[styles.artChipText, styles.artChipTextOn]}>데이트</Text>
        </View>
        <View style={styles.artChip}>
          <Ionicons name="git-branch-outline" size={14} color={colors.inkSoft} />
          <Text style={styles.artChipText}>동선</Text>
        </View>
        <View style={styles.artChip}>
          <Ionicons name="paper-plane-outline" size={14} color={colors.inkSoft} />
          <Text style={styles.artChipText}>같이 가자</Text>
        </View>
      </View>
    </View>
  );
}

function StepArt({ kind }: { kind: GuideStepKey }) {
  if (kind === 'share') return <ShareArt />;
  if (kind === 'save') return <FindArt />;
  return <MapArt />;
}

/**
 * 사용 방법 안내(첫 사용·설정 → 사용법).
 *
 * 2026-12-17 서우 님: "사용방법도 쏙핀처럼 바꾸고 싶음". 예전에는 세 단계 카드를 한 화면에
 * 세로로 우겨 넣어 글을 읽어야 했다. 이제 쏙핀 온보딩처럼 **가로로 한 장씩 넘기는 3단계**로
 * 두고, 아래에 점 인디케이터와 `다음` 버튼 하나만 둔다. 마지막 장에서 `복사한 링크로 담아보기`
 * 로 바로 이어지고, `나중에 할게요` 는 처음부터 끝까지 그 자리에 있다.
 *
 * 캐릭터는 쓰지 않고 카드·아이콘만 쓴다(스플래시 전용 규칙). 넘김은 스와이프와 `다음` 둘 다 된다.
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
        {GUIDE_STEPS.map((step, stepIndex) => (
          <View key={step.key} style={[styles.page, { width }]}>
           {/* 9차 B: 기기 글씨를 최대로 키우면 시각 카드와 팁 줄이 아래 버튼 뒤로 잘려
               끝까지 볼 수 없었다. 페이지 안을 세로 스크롤로 두어 큰 글씨에서도 다 읽힌다
               (보통 글씨에서는 내용이 짧아 스크롤이 생기지 않는다). */}
           <ScrollView
             style={styles.pageScroll}
             contentContainerStyle={styles.pageScrollContent}
             showsVerticalScrollIndicator={false}
           >
            <View style={[styles.pageInner, tight ? styles.pageInnerTight : null]}>
              <FadeView animated={animated} rise={8} replayKey={step.key}>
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
              <FadeView animated={animated} delay={60} rise={8} style={[styles.artCard, tight ? styles.artCardTight : null]} replayKey={step.key}>
                <StepArt kind={step.key} />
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
        ))}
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
  // 8차 B: 페이지가 페이저 높이를 그대로 채우고, 제목·설명·시각 카드 그룹을
  // 헤더와 하단(점 표시·버튼) 사이 공간의 세로 가운데에 둔다.
  page: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: spacing.screen, paddingVertical: spacing.md },
  // 9차 B: 큰 글씨에서 내용이 잘리지 않게 페이지 안을 세로로 스크롤한다.
  pageScroll: { flexGrow: 1, flexShrink: 1 },
  pageScrollContent: { flexGrow: 1, justifyContent: 'center' },
  pageInner: { width: '100%', maxWidth: layout.contentMaxWidth, alignSelf: 'center', gap: spacing.lg },
  pageInnerTight: { gap: spacing.md },
  stepNo: { ...typography.micro, color: colors.accentDark, fontWeight: '800', letterSpacing: 0.4 },
  // 세 단계 모두 같은 최소 높이 — 1단계 제목(두 줄)과 같은 자리에서 제목이 시작한다.
  // paddingTop(8)을 포함한 높이: 제목 두 줄 68 + 8 = 76, 설명 두 줄 44 + 8 = 52.
  titleSlot: { minHeight: 76, paddingTop: spacing.sm },
  title: { ...typography.display, color: colors.ink },
  bodySlot: { minHeight: 52, paddingTop: spacing.sm },
  body: { ...typography.body, color: colors.inkSoft, lineHeight: 22 },
  // 8차 B: 시각 카드는 내부 여백을 키우고 높이를 세 단계 같게 두어 빈 느낌을 줄인다.
  artCard: {
    minHeight: 196,
    justifyContent: 'center',
    paddingVertical: spacing.xxl,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.xl,
    backgroundColor: colors.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
  },
  artCardTight: { minHeight: 152, paddingVertical: spacing.xl },
  artRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.xs },
  saveExampleName: { fontSize: 13, fontWeight: '600', color: colors.ink },
  saveExampleAddress: { fontSize: 11, color: colors.inkSoft, flexShrink: 1 },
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
  // 9차 D 1단계: 게시물 카드 조각 위로 공유 시트가 올라온 모양.
  shareArt: { gap: spacing.sm },
  postMock: {
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    padding: spacing.sm,
    gap: spacing.sm,
  },
  postMockHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  postMockAvatar: { width: 18, height: 18, borderRadius: 9, backgroundColor: colors.lineStrong },
  postMockBars: { flex: 1, gap: 4 },
  postMockPhoto: {
    height: 44,
    borderRadius: radius.sm,
    backgroundColor: colors.surfaceMuted,
    alignItems: 'center', justifyContent: 'center',
  },
  mockBar: { height: 6, borderRadius: 3, backgroundColor: colors.lineStrong },
  mockBarWide: { width: '62%' },
  mockBarNarrow: { width: '38%' },
  shareSheetMock: {
    borderRadius: radius.md,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    backgroundColor: colors.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
    paddingTop: 6,
    paddingBottom: spacing.sm,
    paddingHorizontal: spacing.sm,
    gap: spacing.xs,
  },
  sheetGrip: { alignSelf: 'center', width: 30, height: 4, borderRadius: 2, backgroundColor: colors.lineStrong },
  shareSheetRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.sm },
  shareSheetIcon: {
    width: 34, height: 34, borderRadius: radius.sm,
    alignItems: 'center', justifyContent: 'center',
    backgroundColor: colors.surface,
  },
  shareSheetIconOn: { backgroundColor: colors.accentSoft },
  shareSheetLabels: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 2 },
  shareSheetLabel: { ...typography.micro, color: colors.inkFaint, fontWeight: '400', width: 56, textAlign: 'center' },
  shareSheetLabelOn: { color: colors.accentDark, fontWeight: '700' },
  // 9차 D 2단계: 링크 → 찾은 장소 카드.
  findArt: { gap: spacing.sm },
  findLink: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    paddingHorizontal: spacing.md, paddingVertical: 10,
    borderRadius: radius.md, backgroundColor: colors.surface,
  },
  findLinkText: { ...typography.micro, color: colors.inkSoft, flex: 1 },
  findCard: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
    padding: spacing.sm, borderRadius: radius.md, backgroundColor: colors.surface,
  },
  saveArt: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  saveThumb: {
    width: 42, height: 42, borderRadius: radius.sm,
    alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surfaceMuted,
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
  saveAddressRow: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  saveBarAddress: { width: '42%' },
  findBadgeRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.xs },
  // 9차 D 3단계: 지도(길 헤어라인) 위 핀 + 폴더·동선·공유 칩.
  mapArt: { gap: spacing.sm },
  mapGrid: {
    height: 96,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    overflow: 'hidden',
  },
  mapRoad: { position: 'absolute', backgroundColor: colors.line },
  mapRoadH1: { left: 0, right: 0, top: 34, height: StyleSheet.hairlineWidth },
  mapRoadH2: { left: 0, right: 0, top: 66, height: StyleSheet.hairlineWidth },
  mapRoadV1: { top: 0, bottom: 0, left: 96, width: StyleSheet.hairlineWidth },
  mapRoadV2: { top: 0, bottom: 0, left: 224, width: StyleSheet.hairlineWidth },
  mapPinWrapA: { position: 'absolute', left: 132, top: 26 },
  mapPinWrapB: { position: 'absolute', left: 62, top: 52 },
  mapPinWrapC: { position: 'absolute', left: 252, top: 46 },
  folderChips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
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
