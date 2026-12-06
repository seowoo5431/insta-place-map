import {  useState, useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { adUnitIdFor, canRequestAds, loadAdsModule } from '../services/adsNative';
import { radius, spacing, typography } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import { PressableScale } from './PressableScale';

export interface AdMobBannerProps {
  /** `광고 제거` 구매 시트를 연다. */
  onUpgrade: () => void;
}

/**
 * 실제 AdMob 배너(하단 슬롯).
 *
 * 네이티브 모듈이 없거나(Expo Go·웹·테스트), 광고가 꺼져 있거나, 초기화가 끝나기 전에는
 * **배너를 요청하지 않고** 광고 자리를 비우고 `광고 제거` 버튼만 남긴다(2차 점검 · AdMob 지침).
 * 광고를 받지 못하면 자리만 남긴다 — 화면이 흔들리거나 빈 상자만 남지 않게 한다.
 * 맞춤 광고는 쓰지 않는다(`requestNonPersonalizedAdsOnly`).
 */
export function AdMobBanner({ onUpgrade }: AdMobBannerProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [failed, setFailed] = useState(false);
  const ads = loadAdsModule();
  // 초기화가 성공한 뒤에만 요청한다(초기화 전·광고 꺼짐은 0회 요청).
  if (!ads || failed || !canRequestAds()) {
    return (
      <View style={styles.bar}>
        <PressableScale accessibilityRole="button" onPress={onUpgrade} style={styles.upgrade}>
          <Text style={styles.upgradeText}>광고 제거</Text>
        </PressableScale>
      </View>
    );
  }
  const { BannerAd, BannerAdSize } = ads;
  return (
    <View style={styles.bar} accessibilityLabel="광고">
      <Text style={styles.badge}>광고</Text>
      <BannerAd
        unitId={adUnitIdFor('banner')}
        size={BannerAdSize.ANCHORED_ADAPTIVE_BANNER}
        requestOptions={{ requestNonPersonalizedAdsOnly: true }}
        onAdFailedToLoad={() => setFailed(true)}
      />
      <PressableScale accessibilityRole="button" onPress={onUpgrade} style={styles.upgrade}>
        <Text style={styles.upgradeText}>광고 제거</Text>
      </PressableScale>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginHorizontal: spacing.lg,
    marginBottom: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 4,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
    minHeight: 56,
  },
  badge: {
    ...typography.micro,
    color: colors.inkSoft,
    backgroundColor: colors.surface,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radius.sm,
    overflow: 'hidden',
  },
  upgrade: { paddingVertical: 4, paddingHorizontal: 6 },
  upgradeText: { ...typography.micro, color: colors.accent },
});
