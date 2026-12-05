import { Ionicons } from '@expo/vector-icons';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { PressableScale } from '../components/PressableScale';
import { colors, radius, spacing, surfaces, touchSize, typography } from '../theme';

export function ExploreBack({ onPress, label = '둘러보기로 돌아가기' }: { onPress: () => void; label?: string }) {
  return (
    <PressableScale accessibilityRole="button" accessibilityLabel={label} style={styles.back} onPress={onPress}>
      <Ionicons name="chevron-back" size={22} color={colors.ink} />
    </PressableScale>
  );
}

interface ExploreScreenProps {
  onClose: () => void;
  onNearby: () => void;
  onRankings: () => void;
  onRecommendations: () => void;
}

export function ExploreScreen({ onClose, onNearby, onRankings, onRecommendations }: ExploreScreenProps) {
  const { top } = useSafeAreaInsets();
  const sections = [
    { label: '내 주변', detail: '가까운 맛집·카페와 행사', icon: 'location-outline', open: onNearby },
    { label: '핫플', detail: '요즘 많이 저장하는 장소', icon: 'flame-outline', open: onRankings },
    { label: '추천', detail: '오늘 기분에 맞는 장소', icon: 'sparkles-outline', open: onRecommendations },
  ] as const;

  return (
    <View style={[styles.screen, { paddingTop: top }]}>
      <View style={styles.header}>
        <ExploreBack onPress={onClose} label="지도로 돌아가기" />
        <Text accessibilityRole="header" style={styles.title}>둘러보기</Text>
      </View>
      <ScrollView contentContainerStyle={styles.content}>
        {sections.map(({ label, detail, icon, open }) => (
          <PressableScale key={label} accessibilityRole="button" accessibilityLabel={label} accessibilityHint={detail}
            onPress={open} style={styles.row}>
            <View style={styles.mark}><Ionicons name={icon} size={22} color={colors.accentDark} /></View>
            <View style={styles.text}>
              <Text style={styles.label}>{label}</Text>
              <Text style={styles.detail}>{detail}</Text>
            </View>
            <Ionicons name="chevron-forward" size={17} color={colors.inkFaint} />
          </PressableScale>
        ))}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.screen, marginBottom: spacing.sm },
  back: { width: touchSize, height: touchSize, borderRadius: touchSize / 2, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.card },
  title: { ...typography.heading, color: colors.ink },
  content: { gap: spacing.md, paddingHorizontal: spacing.screen, paddingTop: spacing.xs },
  // 흰 바탕 위 흰 카드는 경계가 사라진다. 쿨그레이 면 + 헤어라인 + 얕은 그림자로 나눈다.
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.lg,
    ...surfaces.raised,
  },
  mark: { width: touchSize, height: touchSize, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.peanutSoft },
  text: { flex: 1, gap: 2 },
  label: { ...typography.subtitle, color: colors.ink },
  detail: { ...typography.small, color: colors.inkSoft },
});
