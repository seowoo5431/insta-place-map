import { useMemo } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { Skeleton, SkeletonList } from './Skeleton';
import { spacing, typography } from '../theme';
import type { ThemeColors } from '../theme/dark';
import { useThemeColors } from '../hooks/useTheme';
import { LOADING_COPY, loadingLabel } from '../utils/userCopy';
import { AppText as Text } from './AppText';

/**
 * 로딩 표현 통일(#38).
 *
 * 규칙(화면마다 다르지 않게):
 * - **목록·카드** → 스켈레톤(자리를 지킨다). 홈·폴더·공유 지도가 모두 같은 부품.
 * - **짧은 동작**(저장·토글·새로 고침) → 버튼 안 스피너(`Button loading`).
 * - **한 덩어리 화면**(상세·공유 링크 첫 진입) → 가운데 스피너 + 한 줄 문구.
 *
 * 문구는 `LOADING_COPY` 하나만 쓴다("불러오는 중"·"지도를 준비하고 있어요").
 */
export function ListLoading({
  rows = 3,
  compact = false,
  hasContent = false,
}: {
  rows?: number;
  compact?: boolean;
  hasContent?: boolean;
}) {
  return <SkeletonList rows={rows} compact={compact} label={loadingLabel('list', hasContent)} />;
}

export function BlockLoading({ label = LOADING_COPY.list, compact = false }: { label?: string; compact?: boolean }) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <View style={[styles.block, compact ? styles.blockCompact : null]} accessibilityRole="progressbar" accessibilityLabel={label}>
      <ActivityIndicator color={colors.accent} />
      <Text kind="tight" style={styles.label}>{label}</Text>
    </View>
  );
}

/** 지도 자리 스켈레톤: 흰 면 위에 핀 자리 몇 개(지도 SDK 가 뜨기 전). */
export function MapLoading({ label = LOADING_COPY.map }: { label?: string }) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <View style={styles.map} accessibilityRole="progressbar" accessibilityLabel={label} pointerEvents="none">
      <View style={styles.mapRow}>
        <Skeleton width={18} height={18} corner={9} />
        <Skeleton width={18} height={18} corner={9} />
        <Skeleton width={18} height={18} corner={9} />
      </View>
      <View style={styles.mapRow}>
        <Skeleton width={54} height={12} corner={6} />
        <Skeleton width={36} height={12} corner={6} />
      </View>
      <View style={[styles.mapRow, styles.mapRowEnd]}>
        <Skeleton width={26} height={26} corner={13} />
      </View>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  block: { paddingVertical: spacing.xl, alignItems: 'center', gap: spacing.sm },
  blockCompact: { paddingVertical: spacing.md },
  label: { ...typography.small, color: colors.inkSoft },
  map: {
    position: 'absolute', top: 0, right: 0, bottom: 0, left: 0,
    backgroundColor: colors.bg,
    padding: spacing.lg,
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  mapRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  mapRowEnd: { justifyContent: 'flex-end' },
});
