import { useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';

import type { RouteDirectionsStep } from '../api/types';
import type { RoutePlace, RouteTravelMode } from '../utils/routePlanner';
import { ROUTE_MODE_LABELS } from '../utils/routePlanner';
import {
  routeDirectionLegLabel,
  travelLegNumbers,
  travelStepMeta,
  type ResolvedDirectionLeg,
  type RouteDirectionsStatus,
} from '../utils/routeDirections';
import { useAndroidBack } from '../hooks/useAndroidBack';
import { useThemeColors } from '../hooks/useTheme';
import { hapticLight } from '../services/haptics';
import { radius, shadow, spacing, typography } from '../theme';
import type { ThemeColors } from '../theme/dark';
import { AppText as Text } from './AppText';
import { PressableScale } from './PressableScale';

export interface RouteTravelConsoleProps {
  stops: RoutePlace[];
  mode: RouteTravelMode;
  /** `resolveDirectionLegs`를 거친 구간별 안내(실제 경로 또는 직선 추정). */
  legs: ResolvedDirectionLeg[];
  directionsStatus: RouteDirectionsStatus;
  /** 지금 구간을 카카오맵·네이버지도 길찾기로 연다. */
  onOpenMaps: (legIndex: number) => void;
  onClose: () => void;
}

const TRANSIT_STEP_TYPES = new Set(['bus', 'subway', 'train', 'express_bus', 'ferry', 'airplane']);

function stepIcon(step: RouteDirectionsStep): keyof typeof Ionicons.glyphMap {
  switch (step.type) {
    case 'walk':
      return 'walk-outline';
    case 'bus':
    case 'express_bus':
      return 'bus-outline';
    case 'subway':
      return 'subway-outline';
    case 'train':
      return 'train-outline';
    case 'car':
      return 'car-outline';
    case 'left':
      return 'arrow-back';
    case 'right':
      return 'arrow-forward';
    case 'straight':
      return 'arrow-up';
    case 'u_turn':
      return 'return-down-back';
    case 'start':
      return 'radio-button-on';
    case 'end':
      return 'flag';
    default:
      return 'navigate-outline';
  }
}

/**
 * 동선 이동 콘솔(2026-12-21).
 *
 * '이동 시작'을 누르면 열리는 주행/안내 화면이다. 지금 이동 중인 구간(1번 → 2번 …)의
 * **단계별 상세 안내**(도보 방향, 버스·지하철 노선·정류장·환승, 자동차 회전 안내)를 스크롤
 * 목록으로 보여 주고, [이전] · [도착 · 다음 장소] · [지도 앱 열기] · [이동 종료]로 진행한다.
 * 실제 길찾기를 못 불러온 구간은 예상 시간만 보여 주고 지도 앱을 안내한다.
 */
export function RouteTravelConsole({
  stops,
  mode,
  legs,
  directionsStatus,
  onOpenMaps,
  onClose,
}: RouteTravelConsoleProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const [current, setCurrent] = useState(0);
  const [finished, setFinished] = useState(false);

  const legCount = legs.length;
  useEffect(() => {
    if (legCount > 0 && current > legCount - 1) setCurrent(legCount - 1);
  }, [current, legCount]);

  useAndroidBack(() => {
    onClose();
    return true;
  });

  if (legCount === 0) return null;

  const safeIndex = Math.min(Math.max(0, current), legCount - 1);
  const leg = legs[safeIndex];
  const from = stops[safeIndex];
  const to = stops[safeIndex + 1];
  const isLast = safeIndex >= legCount - 1;
  const progressWidth = `${Math.round(((safeIndex + 1) / Math.max(1, legCount)) * 100)}%` as `${number}%`;

  const goPrev = () => {
    if (safeIndex <= 0) return;
    hapticLight('select');
    setCurrent(safeIndex - 1);
  };

  const goNext = () => {
    hapticLight('tap');
    if (isLast) {
      setFinished(true);
      return;
    }
    setCurrent(safeIndex + 1);
  };

  return (
    <View style={styles.screen}>
      <View style={[styles.topBar, { paddingTop: insets.top + spacing.sm }]}>
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel="이동 종료"
          onPress={() => {
            hapticLight('tap');
            onClose();
          }}
          hitSlop={6}
          intensity="chip"
          style={styles.exitButton}
        >
          <Ionicons name="chevron-down" size={18} color={colors.ink} />
          <Text style={styles.exitText}>이동 종료</Text>
        </PressableScale>
        <View style={styles.topTitleBox}>
          <Text accessibilityRole="header" style={styles.topTitle}>이동 중</Text>
          <Text style={styles.topSub}>{ROUTE_MODE_LABELS[mode]}</Text>
        </View>
        <Text kind="tight" style={styles.progressPill}>
          {finished ? `${stops.length}곳 완료` : `${safeIndex + 1} / ${legCount}`}
        </Text>
      </View>

      <View style={styles.body}>
        {finished ? (
          <View style={styles.doneBox}>
            <View style={styles.doneIcon}>
              <Ionicons name="checkmark-circle" size={46} color={colors.accentIcon} />
            </View>
            <Text style={styles.doneTitle}>모두 도착했어요</Text>
            <Text style={styles.doneBody}>
              {stops.length}곳 동선을 순서대로 모두 돌았어요.{'\n'}수고했어요!
            </Text>
          </View>
        ) : (
          <>
            <View style={styles.legCard}>
              <View style={styles.legCardHead}>
                <Text style={styles.legNumbers}>{travelLegNumbers(safeIndex)}</Text>
                <View style={styles.barTrack}>
                  <View style={[styles.barFill, { width: progressWidth }]} />
                </View>
              </View>
              <View style={styles.endpointRow}>
                <Text style={styles.endpointName} numberOfLines={1}>{from?.name ?? ''}</Text>
                <Ionicons name="arrow-forward" size={15} color={colors.inkFaint} />
                <Text style={styles.endpointName} numberOfLines={1}>{to?.name ?? ''}</Text>
              </View>
              {leg ? (
                <>
                  <View style={styles.metaRow}>
                    <Text style={styles.legMeta}>{routeDirectionLegLabel(leg, mode)}</Text>
                    {leg.source === 'api' ? (
                      <Text style={styles.liveChip}>실제 경로</Text>
                    ) : (
                      <Text style={styles.estimateChip}>
                        {directionsStatus === 'loading' ? '불러오는 중' : '직선 추정'}
                      </Text>
                    )}
                  </View>
                  {leg.summary ? <Text style={styles.legSummary}>{leg.summary}</Text> : null}
                </>
              ) : null}
            </View>

            <View style={styles.sectionHead}>
              <Text style={styles.sectionTitle}>길 안내</Text>
              {leg && leg.steps.length > 0 ? (
                <Text style={styles.sectionCount}>{leg.steps.length}단계</Text>
              ) : null}
            </View>

            <ScrollView
              style={styles.stepsScroll}
              contentContainerStyle={[styles.stepsContent, { paddingBottom: spacing.lg }]}
              showsVerticalScrollIndicator={false}
            >
              {leg && leg.steps.length > 0 ? (
                leg.steps.map((step, stepIndex) => {
                  const highlighted = TRANSIT_STEP_TYPES.has(step.type);
                  const meta = travelStepMeta(step);
                  return (
                    <View key={`${safeIndex}:${stepIndex}`} style={styles.stepRow}>
                      <View style={[styles.stepIcon, highlighted ? styles.stepIconTransit : null]}>
                        <Ionicons
                          name={stepIcon(step)}
                          size={17}
                          color={highlighted ? colors.accentDark : colors.inkSoft}
                        />
                      </View>
                      <View style={styles.stepTexts}>
                        <Text style={styles.stepGuidance}>{step.guidance}</Text>
                        {meta ? <Text style={styles.stepMeta}>{meta}</Text> : null}
                      </View>
                    </View>
                  );
                })
              ) : (
                <View style={styles.fallbackBox}>
                  <Ionicons name="navigate-outline" size={20} color={colors.inkFaint} />
                  <View style={styles.fallbackTexts}>
                    <Text style={styles.fallbackTitle}>
                      {directionsStatus === 'loading'
                        ? '실제 경로를 불러오는 중이에요'
                        : '지금은 예상 시간만 보여 드려요'}
                    </Text>
                    <Text style={styles.fallbackBody}>
                      {directionsStatus === 'loading'
                        ? '불러오면 이 자리에 도보 방향·버스·지하철 단계가 나와요.'
                        : `${from?.name ?? '출발'} → ${to?.name ?? '도착'}${
                            leg ? ` · ${routeDirectionLegLabel(leg, mode)}` : ''
                          }\n[지도 앱 열기]로 실제 길을 확인해 주세요.`}
                    </Text>
                  </View>
                </View>
              )}
            </ScrollView>
          </>
        )}
      </View>

      <View style={[styles.footer, { paddingBottom: insets.bottom + spacing.md }]}>
        {finished ? (
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel="이동 종료"
            onPress={onClose}
            containerStyle={styles.primarySlot}
            style={[styles.actionButton, styles.primaryButton]}
          >
            <Ionicons name="checkmark-done" size={17} color={colors.onPrimary} />
            <Text style={styles.primaryText}>이동 종료</Text>
          </PressableScale>
        ) : (
          <>
            <View style={styles.secondaryRow}>
              <PressableScale
                accessibilityRole="button"
                accessibilityLabel="이전 구간"
                accessibilityState={{ disabled: safeIndex === 0 }}
                disabled={safeIndex === 0}
                onPress={goPrev}
                containerStyle={styles.secondarySlot}
                style={[styles.actionButton, styles.secondaryButton, safeIndex === 0 ? styles.off : null]}
              >
                <Ionicons name="chevron-back" size={17} color={colors.ink} />
                <Text style={styles.secondaryText}>이전</Text>
              </PressableScale>
              <PressableScale
                accessibilityRole="button"
                accessibilityLabel="지도 앱 열기"
                onPress={() => {
                  hapticLight('tap');
                  onOpenMaps(safeIndex);
                }}
                containerStyle={styles.secondarySlot}
                style={[styles.actionButton, styles.secondaryButton]}
              >
                <Ionicons name="map-outline" size={17} color={colors.ink} />
                <Text style={styles.secondaryText}>지도 앱 열기</Text>
              </PressableScale>
            </View>
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel={isLast ? '도착 · 이동 완료' : '도착 · 다음 장소'}
              onPress={goNext}
              containerStyle={styles.primarySlot}
              style={[styles.actionButton, styles.primaryButton]}
            >
              <Text style={styles.primaryText}>{isLast ? '도착 · 완료' : '도착 · 다음 장소'}</Text>
              <Ionicons name={isLast ? 'checkmark-done' : 'arrow-forward'} size={17} color={colors.onPrimary} />
            </PressableScale>
          </>
        )}
      </View>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  screen: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: colors.bg,
    zIndex: 20,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.sm,
  },
  exitButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 38,
    paddingHorizontal: 11,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
  },
  exitText: { ...typography.small, fontSize: 13, fontWeight: '700', color: colors.ink, lineHeight: 17 },
  topTitleBox: { flex: 1, alignItems: 'center', minWidth: 0 },
  topTitle: { ...typography.subtitle, fontWeight: '700', color: colors.ink, lineHeight: 20 },
  topSub: { ...typography.micro, fontWeight: '600', color: colors.inkFaint, fontSize: 11.5, lineHeight: 14 },
  progressPill: {
    height: 32,
    fontSize: 12.5,
    fontWeight: '700',
    lineHeight: 17,
    letterSpacing: -0.2,
    color: colors.ink,
    backgroundColor: colors.surface,
    borderRadius: radius.pill,
    paddingHorizontal: 11,
    paddingVertical: 7,
    overflow: 'hidden',
  },
  body: { flex: 1, paddingHorizontal: spacing.lg, paddingTop: spacing.xs },
  legCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.md,
    gap: 7,
    ...shadow.card,
  },
  legCardHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  legNumbers: { ...typography.micro, fontSize: 12, fontWeight: '700', color: colors.accentDark, lineHeight: 16 },
  barTrack: {
    flex: 1,
    height: 5,
    borderRadius: 3,
    overflow: 'hidden',
    backgroundColor: colors.surfaceMuted,
  },
  barFill: { height: 5, borderRadius: 3, backgroundColor: colors.accentIcon },
  endpointRow: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  endpointName: {
    ...typography.subtitle,
    flex: 1,
    minWidth: 0,
    fontSize: 16.5,
    fontWeight: '700',
    letterSpacing: -0.3,
    color: colors.ink,
    lineHeight: 22,
  },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  legMeta: { ...typography.small, fontSize: 13, fontWeight: '600', color: colors.inkSoft, lineHeight: 18 },
  liveChip: {
    ...typography.micro,
    fontSize: 10.5,
    fontWeight: '700',
    color: colors.accentDark,
    backgroundColor: colors.accentSoft,
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
    overflow: 'hidden',
    lineHeight: 13,
  },
  estimateChip: {
    ...typography.micro,
    fontSize: 10.5,
    fontWeight: '700',
    color: colors.inkFaint,
    backgroundColor: colors.surfaceMuted,
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
    overflow: 'hidden',
    lineHeight: 13,
  },
  legSummary: { ...typography.small, fontSize: 13, fontWeight: '600', color: colors.accentDark, lineHeight: 18 },
  sectionHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingTop: spacing.lg,
    paddingBottom: spacing.xs,
  },
  sectionTitle: { ...typography.subtitle, fontSize: 15, fontWeight: '700', color: colors.ink, lineHeight: 20 },
  sectionCount: { ...typography.micro, fontSize: 11.5, fontWeight: '600', color: colors.inkFaint, lineHeight: 15 },
  stepsScroll: { flex: 1 },
  stepsContent: { gap: 2 },
  stepRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, paddingVertical: 8 },
  stepIcon: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceMuted,
  },
  stepIconTransit: { backgroundColor: colors.accentSoft },
  stepTexts: { flex: 1, minWidth: 0, gap: 2, paddingTop: 2 },
  stepGuidance: { ...typography.body, fontSize: 14.5, fontWeight: '600', letterSpacing: -0.2, color: colors.ink, lineHeight: 20 },
  stepMeta: { ...typography.micro, fontSize: 12, fontWeight: '500', color: colors.inkFaint, lineHeight: 17 },
  fallbackBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.card,
  },
  fallbackTexts: { flex: 1, minWidth: 0, gap: 4 },
  fallbackTitle: { ...typography.body, fontSize: 14.5, fontWeight: '700', color: colors.ink, lineHeight: 20 },
  fallbackBody: { ...typography.small, fontSize: 13, color: colors.inkSoft, lineHeight: 19 },
  doneBox: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.sm, paddingHorizontal: spacing.lg },
  doneIcon: {
    width: 84,
    height: 84,
    borderRadius: 42,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.accentSoft,
  },
  doneTitle: { ...typography.title, fontWeight: '700', color: colors.ink, lineHeight: 28 },
  doneBody: { ...typography.body, fontSize: 14.5, color: colors.inkSoft, textAlign: 'center', lineHeight: 21 },
  footer: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    gap: spacing.sm,
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    ...shadow.floating,
  },
  secondaryRow: { flexDirection: 'row', gap: spacing.sm },
  secondarySlot: { flex: 1 },
  primarySlot: { flex: 1 },
  actionButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 50,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.sm,
  },
  secondaryButton: {
    backgroundColor: colors.surfaceWarm,
  },
  secondaryText: { ...typography.body, fontSize: 14.5, fontWeight: '700', letterSpacing: -0.2, color: colors.ink },
  primaryButton: { backgroundColor: colors.primary },
  primaryText: { ...typography.body, fontSize: 15, fontWeight: '700', letterSpacing: -0.2, color: colors.onPrimary },
  off: { opacity: 0.42 },
});
