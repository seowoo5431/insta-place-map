import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import type { RouteLeg, RoutePlace, RouteTravelMode } from '../utils/routePlanner';
import { routeLegLabel } from '../utils/routePlanner';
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
  mode: RouteTravelMode;
  activeId: string | null;
  baseUrl: string;
  onFocus: (id: string) => void;
  onMoveUp: (id: string) => void;
  onMoveDown: (id: string) => void;
  onRemove: (id: string) => void;
  onDirections: (index: number) => void;
  /** 번호를 누르면 그 곳이 출발점이 된다. */
  onSetStart: (id: string) => void;
}

const THUMB = 44;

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
  mode,
  activeId,
  baseUrl,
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
                <Text style={styles.legText}>{routeLegLabel(leg.meters, mode)}</Text>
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
                  style={[styles.badge, start ? styles.badgeStart : null]}
                >
                  <Text style={[styles.badgeText, start ? styles.badgeTextStart : null]}>{index + 1}</Text>
                </PressableScale>
              </View>

              <PressableScale
                accessibilityRole="button"
                accessibilityLabel={`${index + 1}번 ${stop.name}, 지도에서 보기`}
                onPress={() => onFocus(stop.id)}
                containerStyle={styles.bodyContainer}
                style={styles.body}
              >
                <View style={styles.thumb}>
                  {photo ? (
                    <AppImage uri={photoUri(baseUrl, photo, { width: 120 })} tintSeed={stop.id}
                      accessibilityLabel={`${stop.name} 사진`} style={styles.thumbImage} />
                  ) : (
                    <Ionicons name={categoryIcon(stop.category)} size={20} color={colors.inkFaint} />
                  )}
                </View>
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
  railCell: { width: 34, alignItems: 'center' },
  badge: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.ink,
    borderWidth: 2,
    borderColor: colors.surface,
  },
  badgeStart: { backgroundColor: colors.accentIcon },
  badgeText: { ...typography.small, fontSize: 13, fontWeight: '800', color: colors.onPrimary, lineHeight: 16 },
  badgeTextStart: { color: colors.onPeanut },
  legRow: { flexDirection: 'row', alignItems: 'center', minHeight: 26 },
  legText: { ...typography.micro, fontWeight: '500', color: colors.inkFaint, lineHeight: 16 },
  stopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: 6,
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
    borderRadius: radius.sm,
    overflow: 'hidden',
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumbImage: { width: THUMB, height: THUMB },
  texts: { flex: 1, gap: 2 },
  name: { ...typography.body, fontSize: 15, fontWeight: '600', color: colors.ink, lineHeight: 20 },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  startChip: {
    ...typography.micro,
    fontWeight: '700',
    color: colors.accentDark,
    backgroundColor: colors.accentSoft,
    borderRadius: radius.sm,
    paddingHorizontal: 5,
    paddingVertical: 1,
    overflow: 'hidden',
    lineHeight: 13,
  },
  meta: { ...typography.micro, fontWeight: '400', color: colors.inkFaint, flexShrink: 1, lineHeight: 15 },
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
