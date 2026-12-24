import { useMemo } from 'react';
import { Linking, StyleSheet } from 'react-native';

import type { SourcePlatform } from '../api/types';
import { typography } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import { AppText as Text } from './AppText';

const SHOP_CATALOG = 'https://www.data.go.kr/data/15083033/fileData.do';
const MEDICAL_CATALOG = 'https://www.data.go.kr/data/15051059/fileData.do';

export function showOriginalPost(url: string, platform: SourcePlatform | null | undefined): boolean {
  return url !== SHOP_CATALOG && url !== MEDICAL_CATALOG && platform !== 'naver_map' && platform !== 'kakao_map';
}

export function PublicPlaceSource({ url }: { url: string | null | undefined }) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  if (url !== MEDICAL_CATALOG) return null;
  return (
    <Text accessibilityRole="link" onPress={() => void Linking.openURL(url).catch(() => undefined)} style={styles.label}>
      건강보험심사평가원
    </Text>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({ label: { ...typography.small, color: colors.inkSoft } });
