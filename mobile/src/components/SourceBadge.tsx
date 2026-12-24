import { useMemo } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, View } from 'react-native';

import { radius, spacing, typography, fontFamily } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import { SOURCE_PLATFORM_LABELS, type SourcePlatform } from '../utils/shareInput';
import { AppText as Text } from './AppText';

/** 출처별 아이콘. 지도·블로그는 공통 아이콘으로 둔다. */
export const SOURCE_ICONS: Record<SourcePlatform, keyof typeof Ionicons.glyphMap> = {
  instagram: 'logo-instagram',
  youtube: 'logo-youtube',
  naver_blog: 'document-text-outline',
  kakao_map: 'map-outline',
  naver_map: 'map-outline',
  tiktok: 'logo-tiktok',
  facebook: 'logo-facebook',
  threads: 'chatbubbles-outline',
  x: 'chatbox-outline',
  google_map: 'map-outline',
  web: 'globe-outline',
  none: 'link-outline',
};

/** 알 수 없는 값은 `none`으로 본다(서버가 새 출처를 추가해도 앱이 깨지지 않게). */
export function toSourcePlatform(value: string | null | undefined): SourcePlatform {
  return value && value in SOURCE_PLATFORM_LABELS ? (value as SourcePlatform) : 'none';
}

export function sourcePlatformLabel(value: string | null | undefined): string | null {
  const platform = toSourcePlatform(value);
  return platform === 'none' ? null : SOURCE_PLATFORM_LABELS[platform];
}

export function sourcePlatformIcon(value: string | null | undefined): keyof typeof Ionicons.glyphMap {
  return SOURCE_ICONS[toSourcePlatform(value)];
}

/** 초안·장소에 붙는 출처 배지(인스타그램·유튜브·네이버 지도 …). */
export function SourceBadge({ platform }: { platform: string | null | undefined }) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const label = sourcePlatformLabel(platform);
  if (!label) return null;
  return (
    <View style={styles.badge}>
      <Ionicons name={sourcePlatformIcon(platform)} size={16} color={colors.accent} />
      <Text kind="tight" style={styles.text}>{label}</Text>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: radius.chip, borderCurve: 'continuous',
    backgroundColor: colors.peanutSoft,
  },
  text: { ...typography.caption, color: colors.accent, fontFamily: fontFamily.bold },
});
