import {  useState, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';

import { adUnitIdFor, canRequestAds, loadAdsModule } from '../services/adsNative';
import { radius, spacing, typography } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import { PressableScale } from './PressableScale';
import { AppText as Text } from './AppText';

export interface AdMobBannerProps {
  /**
   * `광고 제거` 구매 시트를 연다.
   * 없으면(무료 출시 빌드·상품 미승인) '광고 제거' 글자를 아예 그리지 않는다.
   */
  onUpgrade?: () => void;
}

/**
 * 실제 AdMob 배너(하단 슬롯).
 *
 * 네이티브 모듈이 없거나(Expo Go·웹·테스트), 광고가 꺼져 있거나, 초기화가 끝나기 전에는
 * **배너를 요청하지 않고** 광고 자리를 비우고 `광고 제거` 버튼만 남긴다(2차 점검 · AdMob 지침).
 * 광고를 받지 못하면 자리만 남긴다 — 화면이 흔들리거나 빈 상자만 남지 않게 한다.
 * 맞춤 광고는 쓰지 않는다(`requestNonPersonalizedAdsOnly`).
 *
 * 배치(3차 점검 #2): `광고` 배지·`광고 제거` 줄과 배너를 **세로로 분리**한다. 앵커드 적응형
 * 배너 폭은 네이티브가 화면 폭으로 정하므로(줄어들지 않는다), 한 줄(row)에 배지·배너·버튼을
 * 같이 두면 가로로 넘쳐 버튼이 화면 밖으로 밀린다. 그 줄은 배너 **위**에 두고 배너는 화면 폭
 * 그대로(양옆 여백 없이) 가운데 놓는다 — 배너가 잘리지도, 넘치지도 않는다.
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
        {onUpgrade ? (
          <View style={[styles.metaRow, styles.metaRowEnd]}>
            <PressableScale accessibilityRole="button" onPress={onUpgrade} style={styles.upgrade}>
              <Text kind="tight" style={styles.upgradeText}>광고 제거</Text>
            </PressableScale>
          </View>
        ) : null}
      </View>
    );
  }
  const { BannerAd, BannerAdSize } = ads;
  return (
    <View style={styles.bar} accessibilityLabel="광고">
      <View style={styles.metaRow}>
        <Text kind="tight" style={styles.badge}>광고</Text>
        {onUpgrade ? (
          <PressableScale accessibilityRole="button" onPress={onUpgrade} style={styles.upgrade}>
            <Text kind="tight" style={styles.upgradeText}>광고 제거</Text>
          </PressableScale>
        ) : null}
      </View>
      <View style={styles.bannerWrap}>
        <BannerAd
          unitId={adUnitIdFor('banner')}
          size={BannerAdSize.ANCHORED_ADAPTIVE_BANNER}
          requestOptions={{ requestNonPersonalizedAdsOnly: true }}
          onAdFailedToLoad={() => setFailed(true)}
        />
      </View>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  /** 배너 폭은 네이티브가 화면 폭으로 정하므로 바깥 여백을 두지 않는다. */
  bar: {
    width: '100%',
    marginBottom: spacing.sm,
    paddingTop: 8,
    paddingBottom: 4,
  },
  /** `광고` 배지와 `광고 제거`를 한 줄에 두되, 배너와는 세로로 분리한다. */
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    minHeight: 24,
    paddingHorizontal: spacing.lg,
  },
  /** 광고를 못 받았을 때는 `광고 제거`만 오른쪽에 둔다(배지 없음). */
  metaRowEnd: { justifyContent: 'flex-end' },
  bannerWrap: {
    width: '100%',
    alignItems: 'center',
    overflow: 'hidden',
  },
  badge: {
    ...typography.caption,
    color: colors.inkSoft,
    backgroundColor: colors.surfaceMuted,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: radius.chip, borderCurve: 'continuous',
    overflow: 'hidden',
  },
  upgrade: { paddingVertical: 4, paddingHorizontal: 8 },
  upgradeText: { ...typography.caption, color: colors.accent },
});
