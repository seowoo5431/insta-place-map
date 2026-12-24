import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { isAdsAvailable } from '../services/adsNative';
import { AD_FREE_PRICE_LABEL } from '../services/monetization';
import { AdMobBanner } from './AdMobBanner';
import { PressableScale } from './PressableScale';
import { radius, spacing, typography } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import { AppText as Text } from './AppText';

export interface AdBannerSlotProps {
  /** AdMob 사용 설정(`PINMAP_ADMOB_ENABLED`). false면 광고 대신 '광고 없는 클린 모드' 안내. */
  enabled: boolean;
  /** `mobileAds().initialize()` 가 끝났는지. 끝나기 전에는 배너를 요청하지 않는다. */
  ready?: boolean;
  /** 광고 제거를 구매한 계정이면 슬롯 자체를 그리지 않는다. */
  adFree: boolean;
  /**
   * '✨ 평생 광고 제거' 구매 시트를 연다.
   * 없으면(무료 출시 빌드·상품 미승인) '광고 제거' 입구와 가격을 **그리지 않는다**.
   */
  onUpgrade?: () => void;
}

/**
 * 하단 가벼운 광고 슬롯 (issue #13).
 *
 * - `adFree`면 아무 것도 그리지 않는다(결제 직후 바로 사라진다).
 * - `enabled`면 AdMob 배너가 들어갈 자리를 `광고` 배지와 함께 둔다.
 *   (SDK를 붙이기 전에는 안내 문구만 있는 자리로 두어 화면이 흔들리지 않게 한다.)
 * - 기본값(`enabled=false`)에서는 광고 대신 조용한 클린 모드 안내를 보여 준다.
 * - `onUpgrade`가 없으면(무료 출시 빌드·상품 미승인) '광고 제거' 입구를 그리지 않는다.
 */
export function AdBannerSlot({ enabled, ready = false, adFree, onUpgrade }: AdBannerSlotProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  if (adFree) return null;

  if (enabled) {
    // 네이티브 AdMob 모듈이 있고 초기화가 끝났을 때만 실제 배너를 요청한다.
    if (ready && isAdsAvailable()) return <AdMobBanner onUpgrade={onUpgrade} />;
    return (
      <View style={styles.adSlot} accessibilityLabel="광고">
        <View style={styles.adMetaRow}>
          <Text kind="tight" style={styles.adBadge}>광고</Text>
          {onUpgrade ? (
            <PressableScale accessibilityRole="button" onPress={onUpgrade} style={styles.adUpgrade}>
              <Text kind="tight" style={styles.adUpgradeText}>광고 제거</Text>
            </PressableScale>
          ) : null}
        </View>
        {/* 자리만 미리 차지해 화면이 흔들리지 않게 한다. ‘광고 영역’ 같은 빈 상자 문구는 두지 않는다. */}
        <View style={styles.adPlaceholder} accessible={false} />
      </View>
    );
  }

  return (
    <View style={styles.cleanBar}>
      <Ionicons name="shield-checkmark-outline" size={16} color={colors.mint} />
      <View style={styles.cleanTextWrap}>
        <Text kind="tight" style={styles.cleanTitle}>광고 없는 클린 모드</Text>
        <Text style={styles.cleanBody}>지금은 광고를 보여 주지 않아요</Text>
      </View>
      {onUpgrade ? (
        <PressableScale accessibilityRole="button" onPress={onUpgrade} style={styles.cleanButton}>
          <Text kind="tight" style={styles.cleanButtonText} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
            평생 광고 제거 {AD_FREE_PRICE_LABEL}
          </Text>
        </PressableScale>
      ) : null}
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  /** 자리표시자도 실제 배너와 같은 세로 배치를 쓴다(배지·버튼 줄 아래에 배너 자리). */
  adSlot: {
    width: '100%',
    marginBottom: spacing.sm,
    paddingTop: 8,
    paddingBottom: 4,
  },
  adMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    minHeight: 24,
    paddingHorizontal: spacing.lg,
  },
  adPlaceholder: {
    width: '100%',
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceMuted,
  },
  adBadge: {
    ...typography.caption,
    color: colors.inkSoft,
    backgroundColor: colors.surfaceMuted,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: radius.chip, borderCurve: 'continuous',
    overflow: 'hidden',
  },
  adText: { ...typography.small, color: colors.inkFaint },
  adUpgrade: { paddingVertical: 4, paddingHorizontal: 8 },
  adUpgradeText: { ...typography.caption, color: colors.accent },
  cleanBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginHorizontal: spacing.lg,
    marginBottom: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.control, borderCurve: 'continuous',
    backgroundColor: colors.mintSoft,
  },
  cleanTextWrap: { flex: 1, gap: 1 },
  cleanTitle: { ...typography.caption, color: colors.mint },
  cleanBody: { ...typography.small, color: colors.inkSoft, fontSize: 12 },
  cleanButton: {
    // 큰 글씨에서도 줄어들 수 있게 한다(행 밖으로 밀리지 않게).
    flexShrink: 1,
    maxWidth: '52%',
    paddingHorizontal: spacing.sm,
    paddingVertical: 8,
    borderRadius: radius.chip, borderCurve: 'continuous',
    backgroundColor: colors.surface,
  },
  cleanButtonText: { ...typography.caption, color: colors.mint },
});
