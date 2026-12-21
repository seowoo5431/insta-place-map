import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import type { ApiClient } from '../api/client';
import { useVenuePhotos } from '../hooks/useVenuePhotos';
import { venuePhotoUri } from '../utils/venuePhotoGallery';
import type { RouteLeg, RoutePlace, RouteTravelMode } from '../utils/routePlanner';
import { routeLegLabel } from '../utils/routePlanner';
import { routeDirectionLegLabel, type ResolvedDirectionLeg } from '../utils/routeDirections';
import { isTemporaryRouteStop } from '../utils/routeStops';
import { primaryPhoto, photoUri } from '../utils/photos';
import { AppImage } from './AppImage';
import { AppText as Text } from './AppText';
import { categoryIcon } from './PlaceCard';
import { PressableScale } from './PressableScale';
import { radius, spacing, typography } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';

export interface RouteTimelineProps {
  stops: RoutePlace[];
  legs: RouteLeg[];
  /** 실제 길찾기로 바뀐 구간(실패·로딩 구간은 직선 추정치로 채워져 있다). */
  directionLegs?: ResolvedDirectionLeg[];
  mode: RouteTravelMode;
  activeId: string | null;
  baseUrl: string;
  /** 가게 사진(네이버 플레이스)을 불러올 클라이언트. 없으면 내 사진만 쓴다. */
  api?: ApiClient | null;
  onFocus: (id: string) => void;
  onMoveUp: (id: string) => void;
  onMoveDown: (id: string) => void;
  onRemove: (id: string) => void;
  onDirections: (index: number) => void;
  /** 번호를 누르면 그 곳이 출발점이 된다. */
  onSetStart: (id: string) => void;
}

const THUMB = 42;

/**
 * 동선 타임라인(2026-12-15).
 *
 * 핀터레스트의 여행 동선 카드처럼 **세로 점선 한 줄** 위에 번호 배지와 가게를 세우고,
 * 사이사이에 구간 이동(차 4분 · 1.2km)을 넣는다. 한 줄에 이름·사진·카테고리가 다 보이고,
 * 편집 버튼은 오른쪽에 작게 모아 정보가 먼저 읽히게 한다.
 *
 * 번호 배지는 누르면 출발점이 되고(1번이 출발), 카드 몸통을 누르면 그 곳으로 지도가 이동한다.
 */
export function RouteTimeline({
  stops,
  legs,
  directionLegs,
  mode,
  activeId,
  baseUrl,
  api,
  onFocus,
  onMoveUp,
  onMoveDown,
  onRemove,
  onDirections,
  onSetStart,
}: RouteTimelineProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);

  return (
    <View style={styles.wrap}>
      {stops.map((stop, index) => {
        const leg = index > 0 ? legs[index - 1] : undefined;
        const directionLeg = index > 0 ? directionLegs?.[index - 1] : undefined;
        const active = activeId === stop.id;
        const photo = primaryPhoto(stop.photos);
        const start = index === 0;
        return (
          <View key={stop.id}>
            {leg ? (
              <View style={styles.legRow}>
                <View style={styles.railCell}>
                  <Dots colors={colors} />
                </View>
                <View style={styles.legTexts}>
                  <Text style={styles.legText}>
                    {directionLeg ? routeDirectionLegLabel(directionLeg, mode) : routeLegLabel(leg.meters, mode)}
                  </Text>
                  {directionLeg?.summary ? (
                    <Text style={styles.legSummary} numberOfLines={2}>{directionLeg.summary}</Text>
                  ) : null}
                </View>
              </View>
            ) : null}
            <View style={[styles.stopRow, active ? styles.stopRowActive : null]}>
              <View style={styles.railCell}>
                <PressableScale
                  accessibilityRole="button"
                  accessibilityLabel={start ? `${stop.name} 출발점` : `${stop.name} 출발점으로`}
                  accessibilityState={{ selected: start }}
                  hitSlop={6}
                  onPress={() => onSetStart(stop.id)}
                  intensity="chip"
                  style={[styles.badge, start ? styles.badgeStart : null]}
                >
                  <Text style={[styles.badgeText, start ? styles.badgeTextStart : null]}>{index + 1}</Text>
                </PressableScale>
              </View>

              <PressableScale
                accessibilityRole="button"
                accessibilityLabel={`${index + 1}번 ${stop.name}, 지도에서 보기`}
                onPress={() => onFocus(stop.id)}
                intensity="card"
                hapticKind="soft"
                containerStyle={styles.bodyContainer}
                style={styles.body}
              >
                <RouteThumb stop={stop} photo={photo ? photoUri(baseUrl, photo, { width: 120 }) : null}
                  baseUrl={baseUrl} api={isTemporaryRouteStop(stop.id) ? null : api} />
                <View style={styles.texts}>
                  <Text style={styles.name} numberOfLines={1}>{stop.name}</Text>
                  <View style={styles.metaRow}>
                    {start ? <Text style={styles.startChip}>출발</Text> : null}
                    <Text style={styles.meta} numberOfLines={1}>
                      {[stop.category, stop.region].filter(Boolean).join(' · ')}
                    </Text>
                  </View>
                </View>
              </PressableScale>

              <View style={styles.actions}>
                <View style={styles.actionRow}>
                  <IconButton icon="chevron-up" label={`${stop.name} 순서 위로`} onPress={() => onMoveUp(stop.id)} disabled={index === 0} colors={colors} styles={styles} />
                  <IconButton icon="chevron-down" label={`${stop.name} 순서 아래로`} onPress={() => onMoveDown(stop.id)} disabled={index === stops.length - 1} colors={colors} styles={styles} />
                </View>
                <View style={styles.actionRow}>
                  <IconButton icon="navigate-outline" label={`${stop.name} 길찾기`} onPress={() => onDirections(index)} colors={colors} styles={styles} />
                  <IconButton icon="close" label={`${stop.name} 동선에서 빼기`} onPress={() => onRemove(stop.id)} colors={colors} styles={styles} />
                </View>
              </View>
            </View>
          </View>
        );
      })}
    </View>
  );
}

/**
 * 동선 카드 왼쪽 썸네일.
 *
 * 2026-12-17 실기기: 동선 목록이 전부 기본 아이콘(포크·컵)만 보였다. 동선에 담기는 목록 응답에는
 * 내가 올린 사진만 들어 있어서, 대부분 가게는 늘 사진이 비었다. 상세 화면과 **같은 경로**
 * (`useVenuePhotos`: 캐시 → `/venue-bundles`)로 가게 대표 사진을 받아 그린다.
 */
function RouteThumb({ stop, photo, baseUrl, api }: {
  stop: RoutePlace;
  photo: string | null;
  baseUrl: string;
  api?: ApiClient | null;
}) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  // 검색·지도 탭으로 담은 임시 경유지는 저장된 장소가 아니다 — 호출 쪽에서 api 를 null 로 넘겨
  // 가게 사진 조회를 건너뛴다.
  const venue = useVenuePhotos(api ?? null, photo ? null : stop.id);
  const venueUri = photo ? null : venuePhotoUri(venue.urls[0], baseUrl, THUMB);
  const uri = photo ?? venueUri;
  return (
    <View style={styles.thumb}>
      {uri ? (
        <AppImage uri={uri} tintSeed={stop.id}
          accessibilityLabel={`${stop.name} 사진`} style={styles.thumbImage} />
      ) : (
        <Ionicons name={categoryIcon(stop.category)} size={20} color={colors.inkFaint} />
      )}
    </View>
  );
}

function IconButton({
  icon, label, onPress, disabled = false, colors, styles,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  colors: ThemeColors;
  styles: ReturnType<typeof makeStyles>;
}) {
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      hitSlop={6}
      onPress={onPress}
      intensity="chip"
      style={[styles.iconButton, disabled ? styles.iconButtonOff : null]}
    >
      <Ionicons name={icon} size={16} color={disabled ? colors.lineStrong : colors.inkSoft} />
    </PressableScale>
  );
}

/** 세로 점선 — 2px 점 네 개. 안드로이드에서 dashed 테두리가 실선으로 보이는 문제를 피한다. */
function Dots({ colors }: { colors: ThemeColors }) {
  return (
    <View style={stylesDots.wrap} importantForAccessibility="no" accessibilityElementsHidden>
      {[0, 1, 2, 3].map((index) => (
        <View key={index} style={[stylesDots.dot, { backgroundColor: colors.lineStrong }]} />
      ))}
    </View>
  );
}

const stylesDots = StyleSheet.create({
  wrap: { alignItems: 'center', gap: 3, paddingVertical: 4 },
  dot: { width: 2, height: 2, borderRadius: 1 },
});

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  wrap: { paddingTop: spacing.xs },
  railCell: { width: 28, alignItems: 'center' },
  // 2026-12-20 시안: 번호는 모두 앰버 원(26px) + 잉크 숫자. 출발점은 `출발` 칩으로 구분한다.
  badge: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.accentIcon,
    borderWidth: 2,
    borderColor: colors.surface,
    shadowColor: colors.accentIcon,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.35,
    shadowRadius: 6,
    elevation: 2,
  },
  badgeStart: { backgroundColor: colors.accentIcon },
  badgeText: { ...typography.small, fontSize: 13.5, fontWeight: '700', color: colors.onPeanut, lineHeight: 17 },
  badgeTextStart: { color: colors.onPeanut },
  legRow: { flexDirection: 'row', alignItems: 'center', minHeight: 24, paddingVertical: 1 },
  legTexts: { flex: 1, minWidth: 0, gap: 1 },
  legText: { ...typography.micro, fontSize: 12, lineHeight: 16, fontWeight: '500', color: colors.inkFaint },
  legSummary: { ...typography.micro, fontSize: 11.5, lineHeight: 15, fontWeight: '600', color: colors.inkSoft },
  stopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 50,
    paddingVertical: 4,
    borderRadius: radius.md,
    backgroundColor: 'transparent',
  },
  stopRowActive: { backgroundColor: colors.card },
  /**
   * 카드 몸통은 **바깥 Pressable** 이 남은 폭을 다 차지해야 한다.
   * PressableScale 은 `style` 을 안쪽 Animated.View 에 넣기 때문에, `flex: 1` 을 style 에만
   * 주면 바깥 래퍼가 글자 폭만큼 줄어 이름·카테고리가 0px 로 찌그러진다(1215 제보).
   */
  bodyContainer: { flex: 1, minWidth: 0 },
  body: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 },
  thumb: {
    width: THUMB,
    height: THUMB,
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumbImage: { width: THUMB, height: THUMB },
  texts: { flex: 1, gap: 2 },
  name: { ...typography.body, fontSize: 15, fontWeight: '700', letterSpacing: -0.25, color: colors.ink, lineHeight: 20 },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  startChip: {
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
  meta: { ...typography.micro, fontSize: 12, fontWeight: '500', color: colors.inkFaint, flexShrink: 1, lineHeight: 16 },
  actions: { gap: 4, paddingLeft: 2 },
  actionRow: { flexDirection: 'row', gap: 4 },
  iconButton: {
    width: 30,
    height: 28,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
  },
  iconButtonOff: { backgroundColor: colors.surfaceMuted, borderColor: colors.line },
});
