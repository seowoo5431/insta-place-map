import { useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';

import type { ApiClient } from '../api/client';
import type { RouteDirectionsStep } from '../api/types';
import type { RoutePlace, RouteTravelMode } from '../utils/routePlanner';
import { ROUTE_MODE_LABELS } from '../utils/routePlanner';
import {
  routeDirectionLegLabel,
  routeDirectionPaths,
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
import { PlaceMap, type RouteMapStop } from './PlaceMap';
import { PressableScale } from './PressableScale';
import { RouteArrivalSheet } from './RouteArrivalSheet';

export interface RouteTravelConsoleProps {
  api: ApiClient;
  stops: RoutePlace[];
  mode: RouteTravelMode;
  /** `resolveDirectionLegs`를 거친 구간별 안내(실제 경로 또는 직선 추정). */
  legs: ResolvedDirectionLeg[];
  directionsStatus: RouteDirectionsStatus;
  /** 지금 구간을 카카오맵·네이버지도 길찾기로 연다. */
  onOpenMaps: (legIndex: number) => void;
  /** 도착 기록을 저장하거나 임시 경유지를 내 장소로 저장했을 때 같은 경유지를 바꾼다. */
  onStopUpdated: (previousId: string, updated: RoutePlace) => void;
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
 * 동선 이동 콘솔(2026-12-21, 같은 날 지도+카드 레이아웃으로 개편).
 *
 * '이동 시작'을 누르면 열리는 주행/안내 화면이다.
 * - 위쪽(화면 절반 가까이)에는 **실제 지도**에 지금 구간의 번호 핀(원래 번호 그대로)과
 *   실제 길찾기 경로선을 그린다. 구간을 넘기면 그 구간에 맞춰 지도가 다시 맞춰진다.
 * - 아래쪽에는 충분한 높이와 여백을 가진 **하단 콘솔 카드**(구간 요약 → 길 안내 스크롤 →
 *   [이전] · [지도 앱 열기] · [다음 장소 →])를 둔다. 화면 가운데가 비어 보이지 않는다.
 * - 마지막 구간의 주 버튼은 `동선 완료`, 누르면 완료 화면이 된다.
 */
export function RouteTravelConsole({
  api,
  stops,
  mode,
  legs,
  directionsStatus,
  onOpenMaps,
  onStopUpdated,
  onClose,
}: RouteTravelConsoleProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const [current, setCurrent] = useState(0);
  const [finished, setFinished] = useState(false);
  /** 지금 구간의 목적지를 '도착' 기록으로 남기는 시트를 연 구간(없으면 null). */
  const [arrivalIndex, setArrivalIndex] = useState<number | null>(null);

  const legCount = legs.length;
  useEffect(() => {
    if (legCount > 0 && current > legCount - 1) setCurrent(legCount - 1);
  }, [current, legCount]);

  useAndroidBack(() => {
    if (arrivalIndex !== null) {
      setArrivalIndex(null);
      return true;
    }
    onClose();
    return true;
  });

  const safeIndex = Math.min(Math.max(0, current), Math.max(0, legCount - 1));
  const leg = legs[safeIndex];
  const from = stops[safeIndex];
  const to = stops[safeIndex + 1];
  const arrivalPlace = arrivalIndex !== null ? stops[arrivalIndex + 1] ?? null : null;

  /** 지도에는 지금 구간의 두 곳만, 동선에서의 실제 번호(3번 → 4번) 그대로 찍는다. */
  const mapStops = useMemo<RouteMapStop[]>(() => {
    if (finished) {
      return stops.map((stop, index) => ({
        id: stop.id,
        latitude: stop.lat,
        longitude: stop.lng,
        name: stop.name,
        badge: index + 1,
      }));
    }
    const out: RouteMapStop[] = [];
    if (from) {
      out.push({ id: from.id, latitude: from.lat, longitude: from.lng, name: from.name, badge: safeIndex + 1 });
    }
    if (to) {
      out.push({ id: to.id, latitude: to.lat, longitude: to.lng, name: to.name, badge: safeIndex + 2 });
    }
    return out;
  }, [finished, from, safeIndex, stops, to]);

  const mapPaths = useMemo(() => (finished ? routeDirectionPaths(legs) : [leg?.path ?? []]), [finished, leg, legs]);

  if (legCount === 0) return null;

  const isLast = safeIndex >= legCount - 1;
  const progressWidth = `${Math.round(((safeIndex + 1) / Math.max(1, legCount)) * 100)}%` as `${number}%`;
  const mapHeight = Math.round(height * 0.44);
  const primaryLabel = isLast ? '동선 완료' : '다음 장소';

  const goPrev = () => {
    if (safeIndex <= 0) return;
    hapticLight('select');
    setArrivalIndex(null);
    setCurrent(safeIndex - 1);
  };

  const goNext = () => {
    hapticLight('tap');
    setArrivalIndex(null);
    if (isLast) {
      setFinished(true);
      return;
    }
    setCurrent(safeIndex + 1);
  };

  return (
    <View style={styles.screen}>
      <View style={[styles.mapArea, { height: mapHeight }]}>
        <PlaceMap<RoutePlace>
          places={stops}
          onSelect={() => undefined}
          selectedId={null}
          focusOnPinChange={false}
          showMapControls={false}
          showZoomControls={!finished}
          showMyLocationControl={!finished}
          controlsBottom={spacing.lg + spacing.xs}
          bottomInset={0}
          route={{
            stops: mapStops,
            paths: mapPaths,
            activeId: finished ? null : (to?.id ?? null),
          }}
          autoFitKey={`travel:${safeIndex}:${stops.length}:${finished ? 'done' : 'go'}`}
        />
      </View>

      <View style={[styles.topBar, { paddingTop: insets.top + spacing.sm }]} pointerEvents="box-none">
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

      <View style={[styles.console, { paddingBottom: insets.bottom + spacing.md }]}>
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
              contentContainerStyle={styles.stepsContent}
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
                          size={18}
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

        <View style={styles.footer}>
          {finished ? (
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel="이동 종료"
              onPress={onClose}
              containerStyle={styles.primarySlot}
              style={[styles.actionButton, styles.primaryButton]}
            >
              <Ionicons name="checkmark-done" size={18} color={colors.onPrimary} />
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
                  <Ionicons name="chevron-back" size={18} color={colors.ink} />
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
                  <Ionicons name="map-outline" size={18} color={colors.ink} />
                  <Text style={styles.secondaryText}>지도 앱 열기</Text>
                </PressableScale>
              </View>
              <View style={styles.primaryRow}>
                <PressableScale
                  accessibilityRole="button"
                  accessibilityLabel={to ? `${to.name} 도착 기록 남기기` : '도착 기록 남기기'}
                  accessibilityState={{ disabled: !to }}
                  disabled={!to}
                  onPress={() => {
                    if (!to) return;
                    hapticLight('tap');
                    setArrivalIndex(safeIndex);
                  }}
                  containerStyle={styles.secondarySlot}
                  style={[styles.actionButton, styles.arriveButton]}
                >
                  <Ionicons name="flag-outline" size={17} color={colors.accentDark} />
                  <Text style={styles.arriveText}>도착</Text>
                </PressableScale>
                <PressableScale
                  accessibilityRole="button"
                  accessibilityLabel={primaryLabel}
                  onPress={goNext}
                  containerStyle={styles.primarySlot}
                  style={[styles.actionButton, styles.primaryButton]}
                >
                  <Text style={styles.primaryText}>{primaryLabel}</Text>
                  <Ionicons name={isLast ? 'checkmark-done' : 'arrow-forward'} size={18} color={colors.onPrimary} />
                </PressableScale>
              </View>
            </>
          )}
        </View>
      </View>

      {arrivalPlace ? (
        <RouteArrivalSheet
          api={api}
          stop={arrivalPlace}
          stopNumber={(arrivalIndex ?? safeIndex) + 2}
          onClose={() => setArrivalIndex(null)}
          onStopUpdated={onStopUpdated}
        />
      ) : null}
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
  mapArea: { width: '100%', overflow: 'hidden' },
  topBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.sm,
    zIndex: 5,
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
    ...shadow.bar,
  },
  exitText: { ...typography.small, fontSize: 13, fontWeight: '700', color: colors.ink, lineHeight: 17 },
  topTitleBox: {
    flex: 1,
    alignItems: 'center',
    minWidth: 0,
    paddingVertical: 5,
    paddingHorizontal: 12,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    ...shadow.bar,
  },
  topTitle: { ...typography.subtitle, fontWeight: '700', color: colors.ink, lineHeight: 19 },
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
    ...shadow.bar,
  },
  /** 아래쪽 콘솔 카드 — 지도 위로 살짝 겹쳐 올라오는 둥근 흰 면. */
  console: {
    flex: 1,
    marginTop: -spacing.lg,
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    ...shadow.floating,
  },
  legCard: {
    backgroundColor: colors.surfaceWarm,
    borderRadius: radius.lg,
    padding: spacing.md,
    paddingVertical: spacing.md + 2,
    gap: 8,
  },
  legCardHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  legNumbers: { ...typography.micro, fontSize: 12.5, fontWeight: '700', color: colors.accentDark, lineHeight: 17 },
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
    fontSize: 17,
    fontWeight: '700',
    letterSpacing: -0.3,
    color: colors.ink,
    lineHeight: 23,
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
  sectionTitle: { ...typography.subtitle, fontSize: 16, fontWeight: '700', color: colors.ink, lineHeight: 21 },
  sectionCount: { ...typography.micro, fontSize: 12, fontWeight: '600', color: colors.inkFaint, lineHeight: 16 },
  stepsScroll: { flex: 1 },
  stepsContent: { gap: 2, paddingBottom: spacing.md },
  stepRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 11, paddingVertical: 9 },
  stepIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceMuted,
  },
  stepIconTransit: { backgroundColor: colors.accentSoft },
  stepTexts: { flex: 1, minWidth: 0, gap: 2, paddingTop: 1 },
  stepGuidance: { ...typography.body, fontSize: 15, fontWeight: '600', letterSpacing: -0.2, color: colors.ink, lineHeight: 21 },
  stepMeta: { ...typography.micro, fontSize: 12.5, fontWeight: '500', color: colors.inkFaint, lineHeight: 17 },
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
    paddingTop: spacing.sm,
    gap: spacing.sm,
  },
  secondaryRow: { flexDirection: 'row', gap: spacing.sm },
  primaryRow: { flexDirection: 'row', gap: spacing.sm },
  secondarySlot: { flex: 1 },
  primarySlot: { flex: 1 },
  actionButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 52,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.sm,
  },
  secondaryButton: {
    backgroundColor: colors.surfaceWarm,
  },
  secondaryText: { ...typography.body, fontSize: 15, fontWeight: '700', letterSpacing: -0.2, color: colors.ink },
  arriveButton: { backgroundColor: colors.accentSoft },
  arriveText: { ...typography.body, fontSize: 15.5, fontWeight: '700', letterSpacing: -0.2, color: colors.accentDark },
  primaryButton: { backgroundColor: colors.primary },
  primaryText: { ...typography.body, fontSize: 15.5, fontWeight: '700', letterSpacing: -0.2, color: colors.onPrimary },
  off: { opacity: 0.42 },
});
