import { useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { colors, radius, shadow, spacing, touchSize, typography } from '../theme';
import { PressableScale } from './PressableScale';

/**
 * 첫 사용 3컷 온보딩 (웹 `/`의 온보딩과 같은 내용·같은 저장 키).
 *
 * - 앱을 처음 열었을 때 홈 위에만 뜬다. 공유 지도(`/m/{slug}`) 화면에서는 부르지 않는다.
 * - "건너뛰기" / "시작하기"를 누르면 다시 뜨지 않고, 홈의 `?` 버튼으로 언제든 다시 볼 수 있다.
 */
export interface OnboardingGuideProps {
  visible: boolean;
  onClose: () => void;
}

interface Step {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  body: string;
}

const STEPS: Step[] = [
  {
    icon: 'link-outline',
    title: '링크만 붙이면',
    body: '인스타·유튜브·블로그 링크를 넣으면 장소를 자동으로 찾아요',
  },
  {
    icon: 'map-outline',
    title: '지도에서 한눈에',
    body: '저장한 곳이 내 지도에 핀으로 모여요',
  },
  {
    icon: 'share-social-outline',
    title: '친구에게 지도 공유',
    body: '링크 한 번으로 내 지도를 통째로 보낼 수 있어요',
  },
];

export function OnboardingGuide({ visible, onClose }: OnboardingGuideProps) {
  const [step, setStep] = useState(0);
  const current = STEPS[Math.min(step, STEPS.length - 1)] ?? STEPS[0]!;
  const last = step === STEPS.length - 1;

  const close = () => {
    setStep(0);
    onClose();
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={close} statusBarTranslucent>
      <View style={styles.backdrop}>
        <View style={styles.card} accessibilityViewIsModal accessibilityRole="alert">
          <View style={styles.top}>
            <Text style={styles.brand}>땅콩</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="건너뛰기" onPress={close} style={styles.skip}>
              <Text style={styles.skipText}>건너뛰기</Text>
            </Pressable>
          </View>

          <View style={styles.art}>
            <Ionicons name={current.icon} size={40} color={colors.peanutDeep} />
          </View>
          <Text style={styles.title}>{current.title}</Text>
          <Text style={styles.body}>{current.body}</Text>

          <View style={styles.dots} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            {STEPS.map((item, index) => (
              <View key={item.title} style={[styles.dot, index === step ? styles.dotOn : null]} />
            ))}
          </View>

          <View style={styles.actions}>
            {step > 0 ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="이전 단계"
                onPress={() => setStep((value) => Math.max(0, value - 1))}
                style={styles.prev}
              >
                <Ionicons name="chevron-back" size={18} color={colors.inkSoft} />
                <Text style={styles.prevText}>이전</Text>
              </Pressable>
            ) : null}
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel={last ? '시작하기' : '다음 단계'}
              onPress={() => (last ? close() : setStep((value) => value + 1))}
              containerStyle={styles.nextSlot}
              style={styles.next}
            >
              <Text style={styles.nextText}>{last ? '시작하기' : '다음'}</Text>
            </PressableScale>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: colors.overlay,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.xl,
  },
  card: {
    width: '100%',
    maxWidth: 352,
    backgroundColor: colors.surface,
    borderRadius: radius.xl,
    padding: spacing.lg,
    ...shadow.floating,
  },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  brand: { ...typography.subtitle, color: colors.ink, fontWeight: '800' },
  skip: { minHeight: touchSize, minWidth: touchSize, alignItems: 'flex-end', justifyContent: 'center' },
  skipText: { ...typography.small, color: colors.inkFaint },
  art: {
    width: 92,
    height: 92,
    borderRadius: 30,
    backgroundColor: colors.peanutSoft,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
    marginTop: spacing.sm,
  },
  title: {
    ...typography.title,
    color: colors.ink,
    textAlign: 'center',
    marginTop: spacing.lg,
  },
  body: {
    ...typography.small,
    color: colors.inkFaint,
    textAlign: 'center',
    lineHeight: 20,
    marginTop: spacing.sm,
    paddingHorizontal: spacing.sm,
  },
  dots: { flexDirection: 'row', justifyContent: 'center', gap: 6, marginTop: spacing.xl },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.line },
  dotOn: { width: 18, backgroundColor: colors.peanut },
  actions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.lg },
  prev: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    minHeight: 48,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.line,
  },
  prevText: { ...typography.small, color: colors.inkSoft, fontWeight: '700' },
  nextSlot: { flex: 1 },
  next: {
    minHeight: 50,
    borderRadius: radius.pill,
    backgroundColor: colors.peanut,
    alignItems: 'center',
    justifyContent: 'center',
  },
  nextText: { ...typography.subtitle, color: colors.onPeanut, fontWeight: '800' },
});
