import { useMemo, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { AppText as Text } from './AppText';
import { Ionicons } from '@expo/vector-icons';

import { PressableScale } from './PressableScale';
import { radius, spacing, touchSize, typography } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';

export interface SsokSheetHeaderProps {
  /** 폴더 대표 색 점. 없으면 점을 그리지 않는다(전체 목록 등). */
  dotColor?: string | null;
  title: string;
  /** 제목 옆 개수 배지. null 이면 배지를 그리지 않는다. */
  count?: number | null;
  /** 제목 아래 한 줄 설명(예: `최신순 · 내가 담은 땅콩 장소`). */
  subtitle?: string | null;
  /** 오른쪽 `···` — 정렬·폴더·주변 같은 보조 기능을 연다. 없으면 그리지 않는다. */
  onMore?: () => void;
  /**
   * 둘째 줄 오른쪽에 놓는 보조 진입(예: 홈 시트의 `파티`·`동선` 알약). 없으면 그리지 않는다.
   *
   * 2026-12-14: 알약을 첫 줄(`action`)에 두면 375pt 폭에서 `제목 + 개수 + 알약 둘 + ··· + ✕`가
   * 한 줄에 몰려 폴더 이름이 76pt로 잘렸다. 알약을 부제와 같은 둘째 줄로 내려 제목이 온전히 보이게 한다.
   */
  footer?: ReactNode;
  moreOpen?: boolean;
  moreLabel?: string;
  /** 오른쪽 동그란 닫기/접기 버튼. 쏙핀처럼 시트를 접는 자리다. */
  onClose: () => void;
  closeLabel: string;
  closeIcon?: keyof typeof Ionicons.glyphMap;
}

/**
 * 지도 하단 시트의 쏙핀식 머리말.
 *
 * [폴더 색 점] [폴더 이름] [N]  ···  ✕
 * [부제 한 줄]                    [보조 알약]
 * 제목 아래 한 줄에 지금 보고 있는 목록의 상태(정렬·설명)를 둔다.
 * 쏙핀은 이 자리에 폴더 이름과 장소 수, 그리고 `···`·`✕` 동그란 버튼만 두고,
 * 정렬·폴더·주변 같은 보조 기능은 `···` 안으로 접는다(지도가 최대한 넓게 보이도록).
 * 보조 기능을 화면에 늘 펼쳐 두지 않아도 지금 상태는 부제 한 줄로 읽힌다.
 */
export function SsokSheetHeader({
  dotColor = null,
  title,
  count = null,
  subtitle = null,
  onMore,
  footer,
  moreOpen = false,
  moreLabel = '목록 메뉴',
  onClose,
  closeLabel,
  closeIcon = 'chevron-down',
}: SsokSheetHeaderProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <View style={styles.wrap}>
      <View style={styles.row}>
        {dotColor ? <View style={[styles.dot, { backgroundColor: dotColor }]} accessibilityElementsHidden importantForAccessibility="no" /> : null}
        <Text accessibilityRole="header" style={styles.title} numberOfLines={1}>{title}</Text>
        {count !== null && count !== undefined ? (
          <Text kind="tight" style={styles.count}>{count}</Text>
        ) : null}
        <View style={styles.spacer} />
        {onMore ? (
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel={moreLabel}
            accessibilityState={{ expanded: moreOpen }}
            onPress={onMore}
            hitSlop={6}
            style={[styles.round, moreOpen ? styles.roundOn : null]}
          >
            <Ionicons name="ellipsis-horizontal" size={17} color={moreOpen ? colors.ink : colors.inkSoft} />
          </PressableScale>
        ) : null}
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel={closeLabel}
          onPress={onClose}
          hitSlop={6}
          style={styles.round}
        >
          <Ionicons name={closeIcon} size={18} color={colors.inkSoft} />
        </PressableScale>
      </View>
      {subtitle || footer ? (
        <View style={styles.subRow}>
          {subtitle ? (
            <Text style={styles.subtitle} numberOfLines={1}>{subtitle}</Text>
          ) : (
            <View style={styles.subtitleFill} />
          )}
          {footer ?? null}
        </View>
      ) : null}
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  wrap: { gap: 3, paddingBottom: spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: touchSize },
  // 폴더 색 점: 쏙핀의 제목 앞 색 점과 같은 크기(8px).
  dot: { width: 8, height: 8, borderRadius: 4 },
  title: { ...typography.heading, fontWeight: '700', color: colors.ink, flexShrink: 1 },
  // 장소 수 배지: 회색 알약 대신 옅은 면에 작은 숫자만.
  count: {
    ...typography.micro,
    color: colors.inkSoft,
    backgroundColor: colors.surfaceMuted,
    borderRadius: radius.pill,
    minWidth: 20,
    paddingHorizontal: 6,
    paddingVertical: 2,
    textAlign: 'center',
    overflow: 'hidden',
  },
  spacer: { flex: 1, minWidth: spacing.xs },
  // `···`·`✕`는 헤어라인 테두리의 동그란 버튼(쏙핀과 같은 34px).
  round: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
  },
  roundOn: { backgroundColor: colors.surfaceMuted, borderColor: colors.lineStrong },
  // 둘째 줄: 부제는 왼쪽에서 말줄임, 보조 알약은 오른쪽에 붙인다(제목 줄은 비워 둔다).
  subRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 32, paddingLeft: 14 },
  subtitle: { flex: 1, ...typography.small, fontSize: 12, lineHeight: 17, color: colors.inkFaint },
  subtitleFill: { flex: 1 },
});
