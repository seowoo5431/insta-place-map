import { useMemo } from 'react';
import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import type { CoordAccuracy } from '../api/types';
import { radius, spacing, typography } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';

/**
 * 좌표 기반 미니 지도 미리보기.
 *
 * 작은 카드에서는 좌표로 그린 도식 미리보기를 쓴다.
 * - 카카오·네이버 지도에서 읽은 좌표도, 검색으로 고른 후보 좌표도 같은 방식으로 즉시 보인다.
 * - 좌표가 없으면 빈 상태로 두고, 다음에 할 일(`emptyAction`)을 그 자리에서 안내한다.
 */
export interface CoordinatePreviewMapProps {
  lat: number | null;
  lng: number | null;
  label?: string | null;
  accuracy?: CoordAccuracy | null;
  height?: number;
  /** 좌표가 없을 때 보여 줄 다음 행동(검색·직접 입력 버튼). */
  emptyAction?: ReactNode;
  /** 방금 저장한 핀을 강조할 때. */
  highlight?: boolean;
}

export function accuracyText(accuracy: CoordAccuracy | null | undefined): string {
  switch (accuracy) {
    case 'exact':
      return '상호 단위 좌표';
    case 'approx':
      return '동네 중심 좌표';
    case 'manual':
      return '직접 입력한 좌표';
    default:
      return '좌표 있음';
  }
}

export function CoordinatePreviewMap({
  lat,
  lng,
  label = null,
  accuracy = null,
  height = 132,
  emptyAction = null,
  highlight = false,
}: CoordinatePreviewMapProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  if (lat === null || lng === null) {
    return (
      <View style={[styles.canvas, styles.empty, { height }]} accessibilityLabel="위치 미확인">
        <Ionicons name="location-outline" size={20} color={colors.inkFaint} />
        <Text style={styles.emptyTitle}>위치를 아직 몰라요</Text>
        <Text style={styles.emptyHint}>후보 위치를 다시 찾거나 좌표를 직접 넣어 주세요.</Text>
        {emptyAction}
      </View>
    );
  }

  return (
    <View style={[styles.canvas, { height }]} accessibilityLabel={`미니 지도 미리보기 ${lat.toFixed(5)}, ${lng.toFixed(5)}`}>
      <View style={styles.gridH} />
      <View style={styles.gridV} />
      <View style={styles.ring} />
      <View style={[styles.pin, highlight ? styles.pinHighlight : null]}>
        <Ionicons name="location" size={22} color={highlight ? colors.mint : colors.coral} />
      </View>
      {label ? (
        <View style={styles.labelChip}>
          <Text style={styles.labelText} numberOfLines={1}>
            {label}
          </Text>
        </View>
      ) : null}
      <Text style={styles.meta}>
        {accuracyText(accuracy)} · {lat.toFixed(5)}, {lng.toFixed(5)}
      </Text>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  canvas: {
    borderRadius: radius.md,
    backgroundColor: colors.surfaceWarm,
    borderWidth: 1,
    borderColor: colors.line,
    overflow: 'hidden',
    justifyContent: 'flex-end',
  },
  empty: { alignItems: 'center', justifyContent: 'center', gap: 4, backgroundColor: colors.surfaceMuted, borderStyle: 'dashed' },
  emptyTitle: { ...typography.subtitle, fontSize: 13, color: colors.inkSoft },
  emptyHint: { ...typography.micro, color: colors.inkFaint, fontWeight: '400', textAlign: 'center', paddingHorizontal: spacing.md },
  gridH: { position: 'absolute', top: '50%', left: 0, right: 0, height: 1, backgroundColor: colors.line },
  gridV: { position: 'absolute', left: '50%', top: 0, bottom: 0, width: 1, backgroundColor: colors.line },
  ring: {
    position: 'absolute',
    alignSelf: 'center',
    top: '50%',
    marginTop: -34,
    width: 68,
    height: 68,
    borderRadius: 34,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
  },
  // 핀(22px) 을 고리(68px) 정중앙에 둔다. 예전 -30 은 핀이 고리보다 19px 위에 떠 있었다(2026-12-09 E-1).
  pin: { position: 'absolute', alignSelf: 'center', top: '50%', marginTop: -11 },
  pinHighlight: { transform: [{ scale: 1.15 }] },
  labelChip: {
    position: 'absolute',
    top: spacing.sm,
    left: spacing.sm,
    maxWidth: '80%',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
  },
  labelText: { ...typography.micro, color: colors.ink, fontWeight: '700' },
  meta: { ...typography.micro, color: colors.inkFaint, padding: spacing.sm, fontWeight: '400' },
});
