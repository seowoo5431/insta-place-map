import { useMemo } from 'react';
import { ActivityIndicator, Animated, Modal, Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import type { AiQuota } from '../api/types';
import { FAIR_USE_LIMIT_MESSAGE, formatResetAt, isFairUseQuota, quotaLimitTitle, quotaSummary, rewardButtonLabel, REWARDED_UNAVAILABLE_MESSAGE, REWARDED_UNAVAILABLE_MESSAGE_NO_SALE } from '../services/aiQuota';
import { AD_FREE_PRICE_LABEL } from '../services/monetization';
import { opacity, radius, shadow, spacing, typography, fontFamily } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import { PressableScale } from './PressableScale';
import { useSheetAnimation } from '../hooks/useSheetAnimation';
import { AppDialogLayer } from './AppDialog';
import { AppText as Text } from './AppText';

export interface AiQuotaSheetProps {
  visible: boolean;
  /** 오늘 한도 상태(서버). 없으면 기본 문구로 안내한다. */
  quota: AiQuota | null;
  /** 보상형 광고를 보는 중. */
  rewarding?: boolean;
  /** 광고 제거 구매 시트로 넘어가는 중(이 시트는 닫힌다). */
  priceLabel?: string;
  /**
   * '평생 광고 제거' 권유·구매 버튼을 그려도 되는지(무료 출시 빌드에서는 false).
   * false 면 광고 보상 길만 남긴다 — 작동하지 않는 구매 버튼을 두지 않는다.
   */
  adFreeAvailable?: boolean;
  /** 광고를 볼 수 있는 환경인지(Expo Go·웹이면 false). */
  rewardedAvailable?: boolean;
  /** 서버·광고 오류 문구. */
  message?: string | null;
  onClose: () => void;
  onWatchAd: () => void;
  onBuyAdFree: () => void;
}

/**
 * "오늘은 여기까지!" 시트(12차: 벽처럼 느껴지지 않는 문장).
 *
 * 두 가지 길만 보여 준다: **광고 보고 5번 더 저장** 또는 **평생 광고 제거(무제한)**.
 * 광고 SDK가 없는 환경(Expo Go·웹)에서는 보상 버튼 대신 안내만 둔다.
 * 판매를 닫은 기간(무료 출시 빌드·상품 미승인)에는 광고 제거 권유를 아예 그리지 않는다.
 * 공정사용 계정(`fair_use`: 평생 광고 제거·추천 7일 패스)은 하루 한도가 있어도 광고로 늘릴 수 없어
 * 보상 버튼을 숨기고 광고 없는 문장만 보여 준다(2026-12-24).
 */
export function AiQuotaSheet({
  visible,
  quota,
  rewarding = false,
  priceLabel = AD_FREE_PRICE_LABEL,
  rewardedAvailable = true,
  adFreeAvailable = false,
  message,
  onClose,
  onWatchAd,
  onBuyAdFree,
}: AiQuotaSheetProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const close = () => {
    if (rewarding) return;
    onClose();
  };
  const { rendered, backdropStyle, sheetStyle, panHandlers } = useSheetAnimation(visible, { onClose: close });
  const reset = formatResetAt(quota?.resets_at ?? null);
  // 공정사용 계정은 광고 보상이 0이라(서버 `fair_use`) 보상 버튼·광고 문구를 그리지 않는다.
  const fairUse = isFairUseQuota(quota);
  const watchAvailable = rewardedAvailable && !fairUse;

  return (
    <Modal visible={rendered} transparent animationType="none" onRequestClose={close}>
      <Animated.View style={[styles.backdrop, backdropStyle]}>
        <Pressable style={StyleSheet.absoluteFill} accessibilityLabel="닫기" onPress={close} />
      </Animated.View>
      <Animated.View style={[styles.sheet, shadow.md, sheetStyle]}>
        <View style={styles.handle} {...panHandlers} />
        <View style={styles.badge}>
          <Ionicons name="time-outline" size={24} color={colors.accent} />
        </View>
        <Text kind="display" style={styles.title}>{quotaLimitTitle(quota)}</Text>
        <Text style={styles.body}>{quotaSummary(quota)}</Text>
        {reset ? <Text kind="tight" style={styles.reset}>초기화 {reset}</Text> : null}

        <View style={styles.benefits}>
          {fairUse ? (
            <View style={styles.benefitRow}>
              <Ionicons name="refresh-outline" size={16} color={colors.mint} />
              <Text style={styles.benefitText}>광고 없이 쓰는 하루 한도예요. 내일 다시 채워져요</Text>
            </View>
          ) : (
            <View style={styles.benefitRow}>
              <Ionicons name="play-circle" size={16} color={colors.mint} />
              <Text style={styles.benefitText}>
                {watchAvailable ? `광고를 끝까지 보면 오늘 ${quota?.rewarded_bonus ?? 5}번 더` : '광고는 TestFlight·스토어 앱에서 볼 수 있어요'}
              </Text>
            </View>
          )}
          {/* 판매 중이 아니면 '평생 광고 제거' 권유를 그리지 않는다(무료 출시 빌드). */}
          {adFreeAvailable && !fairUse ? (
            <View style={styles.benefitRow}>
              <Ionicons name="infinite" size={16} color={colors.mint} />
              <Text style={styles.benefitText}>평생 광고 제거({priceLabel})를 사면 AI 분석 무제한</Text>
            </View>
          ) : null}
        </View>

        {/* 광고가 꺼졌거나 초기화 전이면 '광고 보기' 버튼을 아예 보여 주지 않는다(아래 안내만).
            공정사용 계정(fair_use)도 광고로 한도를 늘릴 수 없어 같은 버튼을 숨긴다. */}
        {watchAvailable ? (
          <PressableScale
            accessibilityRole="button"
            accessibilityState={{ busy: rewarding, disabled: rewarding }}
            onPress={onWatchAd}
            disabled={rewarding}
            style={[styles.rewardButton, rewarding ? styles.disabled : null]}
          >
            {rewarding ? (
              <ActivityIndicator size="small" color={colors.onPrimary} />
            ) : (
              <Text kind="tight" style={styles.rewardText}>{rewardButtonLabel(quota)}</Text>
            )}
          </PressableScale>
        ) : null}

        {adFreeAvailable ? (
          <PressableScale accessibilityRole="button" onPress={onBuyAdFree} style={styles.buyButton}>
            <Text kind="tight" style={styles.buyText}>평생 광고 제거 {priceLabel}</Text>
          </PressableScale>
        ) : null}

        {message ? <Text style={styles.notice}>{message}</Text> : null}
        {fairUse ? (
          <Text kind="tight" style={styles.footnote}>{FAIR_USE_LIMIT_MESSAGE}</Text>
        ) : !rewardedAvailable ? (
          <Text kind="tight" style={styles.footnote}>
            {adFreeAvailable ? REWARDED_UNAVAILABLE_MESSAGE : REWARDED_UNAVAILABLE_MESSAGE_NO_SALE}
          </Text>
        ) : null}

        <PressableScale accessibilityRole="button" onPress={close} style={styles.cancel} disabled={rewarding}>
          <Text kind="tight" style={styles.cancelText}>나중에 할게요</Text>
        </PressableScale>
      </Animated.View>
      {/* 모달 안 오버레이 호스트: 이 창이 떠 있는 동안 확인 카드·한 줄 안내를 여기서 그린다(2026-12-15). */}
      {rendered ? <AppDialogLayer /> : null}
    </Modal>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  backdrop: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: colors.overlay },
  sheet: {
    position: 'absolute',
    left: spacing.screen,
    right: spacing.screen,
    bottom: spacing.xl,
    backgroundColor: colors.surface,
    borderRadius: radius.sheet, borderCurve: 'continuous',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.lg,
    gap: spacing.sm,
  },
  handle: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, borderCurve: 'continuous', backgroundColor: colors.lineStrong, marginBottom: spacing.sm },
  badge: {
    alignSelf: 'center',
    width: 44,
    height: 44,
    borderRadius: radius.control, borderCurve: 'continuous',
    backgroundColor: colors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { ...typography.title, color: colors.ink, textAlign: 'center' },
  body: { ...typography.small, color: colors.inkSoft, textAlign: 'center' },
  reset: { ...typography.caption, color: colors.inkFaint, textAlign: 'center', fontFamily: fontFamily.regular },
  benefits: { gap: 8, marginTop: spacing.sm },
  benefitRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  benefitText: { ...typography.body, color: colors.inkSoft, fontSize: 13, flex: 1 },
  rewardButton: {
    marginTop: spacing.sm,
    minHeight: 48,
    borderRadius: radius.control, borderCurve: 'continuous',
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rewardText: { ...typography.heading, color: colors.onPrimary, fontFamily: fontFamily.bold },
  buyButton: {
    minHeight: 48,
    borderRadius: radius.control, borderCurve: 'continuous',
    backgroundColor: colors.mintSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buyText: { ...typography.heading, color: colors.mintDeep, fontFamily: fontFamily.bold },
  disabled: { opacity: opacity.disabled },
  notice: { ...typography.small, color: colors.danger, textAlign: 'center' },
  footnote: { ...typography.caption, color: colors.inkFaint, textAlign: 'center', fontFamily: fontFamily.regular },
  cancel: { alignItems: 'center', paddingVertical: spacing.sm },
  cancelText: { ...typography.small, color: colors.inkSoft },
});
