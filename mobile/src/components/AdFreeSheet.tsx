import { useState } from 'react';
import { ActivityIndicator, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { AD_FREE_PRICE_LABEL } from '../services/monetization';
import { colors, radius, shadow, spacing, typography } from '../styles/theme';
import { LegalLinks } from './LegalLinks';

export interface AdFreeSheetProps {
  visible: boolean;
  /** 이미 구매한 계정이면 구매 버튼 대신 적용 상태를 보여 준다. */
  adFree: boolean;
  /** 서버가 알려 준 가격 문구(`4,900원`). 없으면 기본 상수. */
  priceLabel?: string;
  /** 서버가 개발용 테스트 결제 모드인지. 화면에 작게 알린다. */
  testMode?: boolean;
  onClose: () => void;
  /** 성공하면 `null`, 실패하면 보여 줄 메시지를 돌려준다. */
  onPurchase: () => Promise<string | null>;
}

/**
 * '✨ 평생 광고 제거 (4,900원)' 구매 시트 (issue #13).
 *
 * 결제는 스토어가 하고, 이 시트는 결과만 기다린다. 성공하면 `adFree`가 바뀌면서
 * 하단 광고 슬롯이 즉시 사라진다. 실패하면 서버가 준 문장을 그대로 보여 준다.
 */
export function AdFreeSheet({
  visible,
  adFree,
  priceLabel = AD_FREE_PRICE_LABEL,
  testMode = false,
  onClose,
  onPurchase,
}: AdFreeSheetProps) {
  const [purchasing, setPurchasing] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const close = () => {
    if (purchasing) return;
    setMessage(null);
    onClose();
  };

  const buy = async () => {
    if (purchasing || adFree) return;
    setPurchasing(true);
    setMessage(null);
    try {
      const error = await onPurchase();
      if (error) setMessage(error);
    } finally {
      setPurchasing(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={close}>
      <Pressable style={styles.backdrop} accessibilityLabel="닫기" onPress={close} />
      <View style={[styles.sheet, shadow.floating]}>
        <View style={styles.handle} />
        <Text style={styles.emoji}>✨</Text>
        <Text style={styles.title}>평생 광고 제거</Text>
        <Text style={styles.price}>{priceLabel} · 한 번 결제</Text>

        <View style={styles.benefits}>
          {['하단 광고 배너를 없애요', '한 번 결제로 평생 적용돼요', '내 계정에 바로 적용돼요'].map((line) => (
            <View key={line} style={styles.benefitRow}>
              <Ionicons name="checkmark-circle" size={16} color={colors.mint} />
              <Text style={styles.benefitText}>{line}</Text>
            </View>
          ))}
        </View>

        {adFree ? (
          <View style={styles.applied}>
            <Ionicons name="checkmark-done" size={18} color={colors.mint} />
            <Text style={styles.appliedText}>이미 광고 제거를 구매했어요</Text>
          </View>
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ busy: purchasing, disabled: purchasing }}
            onPress={() => void buy()}
            disabled={purchasing}
            style={({ pressed }) => [styles.buyButton, pressed && !purchasing ? styles.pressed : null, purchasing ? styles.disabled : null]}
          >
            {purchasing ? (
              <ActivityIndicator size="small" color={colors.white} />
            ) : (
              <Text style={styles.buyText}>구매하고 광고 없애기</Text>
            )}
          </Pressable>
        )}

        {message ? <Text style={styles.error}>{message}</Text> : null}
        {testMode && !adFree ? <Text style={styles.testNote}>개발 빌드: 테스트 결제로 적용돼요</Text> : null}

        <LegalLinks pages={['terms', 'privacy']} note="결제·환불은 App Store·Google Play 정책을 따릅니다." />

        <Pressable accessibilityRole="button" onPress={close} style={styles.cancel}>
          <Text style={styles.cancelText}>닫기</Text>
        </Pressable>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: colors.overlay },
  sheet: {
    position: 'absolute',
    left: spacing.lg,
    right: spacing.lg,
    bottom: spacing.xl,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.lg,
    gap: spacing.sm,
  },
  handle: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: colors.line, marginBottom: spacing.xs },
  emoji: { fontSize: 26, textAlign: 'center' },
  title: { ...typography.title, color: colors.ink, textAlign: 'center' },
  price: { ...typography.small, color: colors.inkSoft, textAlign: 'center' },
  benefits: { gap: 6, marginTop: spacing.sm },
  benefitRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  benefitText: { ...typography.body, color: colors.inkSoft, fontSize: 14 },
  buyButton: {
    marginTop: spacing.sm,
    minHeight: 48,
    borderRadius: radius.pill,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buyText: { ...typography.subtitle, color: colors.white },
  pressed: { opacity: 0.85 },
  disabled: { opacity: 0.6 },
  applied: {
    marginTop: spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.mintSoft,
  },
  appliedText: { ...typography.subtitle, color: colors.mint },
  error: { ...typography.small, color: colors.danger, textAlign: 'center' },
  testNote: { ...typography.micro, color: colors.inkFaint, textAlign: 'center', fontWeight: '400' },
  cancel: { alignItems: 'center', paddingVertical: spacing.sm },
  cancelText: { ...typography.small, color: colors.inkSoft },
});
