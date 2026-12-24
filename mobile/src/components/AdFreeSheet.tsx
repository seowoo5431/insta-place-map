import {  useState, useMemo } from 'react';
import { ActivityIndicator, Animated, Modal, Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { AD_FREE_PRICE_LABEL } from '../services/monetization';
import { AD_FREE_NOT_ON_SALE_MESSAGE } from '../services/adFreeSale';
import { opacity, radius, shadow, spacing, typography, fontFamily } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import { LegalLinks } from './LegalLinks';
import { PressableScale } from './PressableScale';
import { useSheetAnimation } from '../hooks/useSheetAnimation';
import { AppDialogLayer } from './AppDialog';
import { AppText as Text } from './AppText';

export interface AdFreeSheetProps {
  visible: boolean;
  /** 이미 구매한 계정이면 구매 버튼 대신 적용 상태를 보여 준다. */
  adFree: boolean;
  /** 서버가 알려 준 가격 문구(`4,900원`). 없으면 기본 상수. */
  priceLabel?: string;
  /** 서버가 개발용 테스트 결제 모드인지. 화면에 작게 알린다. */
  testMode?: boolean;
  /** 실제 StoreKit/Play Billing 어댑터가 연결됐을 때만 구매를 허용한다. */
  purchaseAvailable?: boolean;
  onClose: () => void;
  /** 성공하면 `null`, 실패하면 보여 줄 메시지를 돌려준다. */
  onPurchase: () => Promise<string | null>;
  /** 새 기기에서 이미 산 적 있는 구매를 복원한다(App Store 필수 흐름). */
  onRestore?: () => Promise<string | null>;
}

/**
 * '✨ 평생 광고 제거 (4,900원)' 구매 시트 (issue #13).
 *
 * 결제는 스토어가 하고, 이 시트는 결과만 기다린다. 성공하면 `adFree`가 바뀌면서
 * 하단 광고 슬롯이 즉시 사라진다. 실패하면 서버가 준 문장을 그대로 보여 준다.
 *
 * 판매 중이 아닐 때(`purchaseAvailable=false`, 무료 출시 빌드·상품 미승인)에는 가격도
 * 구매 버튼도 그리지 않는다 — 눌러도 아무 일이 없는 버튼은 App Store 리젝 사유다.
 */
export function AdFreeSheet({
  visible,
  adFree,
  priceLabel = AD_FREE_PRICE_LABEL,
  testMode = false,
  purchaseAvailable = false,
  onClose,
  onPurchase,
  onRestore,
}: AdFreeSheetProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [purchasing, setPurchasing] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const close = () => {
    if (purchasing) return;
    setMessage(null);
    onClose();
  };

  const { rendered, backdropStyle, sheetStyle, panHandlers } = useSheetAnimation(visible, { onClose: close });

  const buy = async () => {
    if (purchasing || restoring || adFree || !purchaseAvailable) return;
    setPurchasing(true);
    setMessage(null);
    try {
      const error = await onPurchase();
      if (error) setMessage(error);
    } finally {
      setPurchasing(false);
    }
  };

  const restore = async () => {
    if (purchasing || restoring || adFree || !onRestore) return;
    setRestoring(true);
    setMessage(null);
    try {
      const error = await onRestore();
      setMessage(error ?? '구매를 불러왔어요. 이제 광고 없이 써요.');
    } finally {
      setRestoring(false);
    }
  };

  return (
    <Modal visible={rendered} transparent animationType="none" onRequestClose={close}>
      <Animated.View style={[styles.backdrop, backdropStyle]}>
        <Pressable style={StyleSheet.absoluteFill} accessibilityLabel="닫기" onPress={close} />
      </Animated.View>
      <Animated.View style={[styles.sheet, shadow.md, sheetStyle]}>
        <View style={styles.handle} {...panHandlers} />
        <View style={styles.badge}>
          <Ionicons name="remove-circle-outline" size={24} color={colors.accent} />
        </View>
        <Text kind="display" style={styles.title}>평생 광고 제거</Text>
        <Text kind="tight" style={styles.price}>
          {purchaseAvailable || adFree ? `${priceLabel} · 한 번 결제` : AD_FREE_NOT_ON_SALE_MESSAGE}
        </Text>

        <View style={styles.benefits}>
          {['하단 광고 배너를 없애요', '한 번 결제로 계속 광고가 없어요', '내 계정에 바로 적용돼요'].map((line) => (
            <View key={line} style={styles.benefitRow}>
              <Ionicons name="checkmark-circle" size={16} color={colors.mint} />
              <Text style={styles.benefitText}>{line}</Text>
            </View>
          ))}
        </View>

        {adFree ? (
          <View style={styles.applied}>
            <Ionicons name="checkmark-done" size={20} color={colors.mint} />
            <Text kind="tight" style={styles.appliedText}>이미 광고 제거를 샀어요</Text>
          </View>
        ) : purchaseAvailable ? (
          <PressableScale
            accessibilityRole="button"
            accessibilityState={{ busy: purchasing, disabled: purchasing }}
            onPress={() => void buy()}
            disabled={purchasing}
            style={[styles.buyButton, purchasing ? styles.disabled : null]}
          >
            {purchasing ? (
              <ActivityIndicator size="small" color={colors.onPrimary} />
            ) : (
              <Text kind="tight" style={styles.buyText}>구매하고 광고 없애기</Text>
            )}
          </PressableScale>
        ) : null}

        {message ? <Text style={styles.error}>{message}</Text> : null}
        {testMode && purchaseAvailable && !adFree ? <Text kind="tight" style={styles.testNote}>개발용 테스트 결제 환경입니다. 실제 결제와 구분해 주세요.</Text> : null}
        {onRestore && !adFree ? (
          <PressableScale accessibilityRole="button" onPress={() => void restore()} disabled={purchasing || restoring} style={styles.restore}>
            <Text kind="tight" style={styles.restoreText}>{restoring ? '불러오는 중…' : '이미 산 적 있으면 불러오기'}</Text>
          </PressableScale>
        ) : null}

        <LegalLinks pages={['terms', 'privacy']} note="결제·환불은 App Store·Google Play 정책을 따릅니다." />

        <PressableScale accessibilityRole="button" onPress={close} style={styles.cancel}>
          <Text kind="tight" style={styles.cancelText}>닫기</Text>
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
    backgroundColor: colors.peanutSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { ...typography.title, color: colors.ink, textAlign: 'center' },
  price: { ...typography.small, color: colors.inkSoft, textAlign: 'center' },
  benefits: { gap: 8, marginTop: spacing.sm },
  benefitRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  benefitText: { ...typography.body, color: colors.inkSoft, fontSize: 13 },
  buyButton: {
    marginTop: spacing.sm,
    minHeight: 48,
    borderRadius: radius.control, borderCurve: 'continuous',
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buyText: { ...typography.heading, color: colors.onPrimary, fontFamily: fontFamily.bold },
  pressed: { opacity: 0.85 },
  disabled: { opacity: opacity.disabled },
  applied: {
    marginTop: spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: spacing.md,
    borderRadius: radius.control, borderCurve: 'continuous',
    backgroundColor: colors.mintSoft,
  },
  appliedText: { ...typography.heading, color: colors.mintDeep },
  error: { ...typography.small, color: colors.danger, textAlign: 'center' },
  restore: { alignItems: 'center', paddingVertical: 2 },
  restoreText: { ...typography.small, color: colors.accent, textDecorationLine: 'underline' },
  testNote: { ...typography.caption, color: colors.inkFaint, textAlign: 'center', fontFamily: fontFamily.regular },
  cancel: { alignItems: 'center', paddingVertical: spacing.sm },
  cancelText: { ...typography.small, color: colors.inkSoft },
});
