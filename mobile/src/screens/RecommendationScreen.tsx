import {  useCallback, useEffect, useState, useMemo } from 'react';
import { FlatList, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { AppText as Text } from '../components/AppText';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';

import type { ApiClient } from '../api/client';
import { toUserMessage } from '../api/client';
import type { MetaResponse, Place, RecommendationItem } from '../api/types';
import { EmptyState } from '../components/EmptyState';
import { PlaceCard } from '../components/PlaceCard';
import { PressableScale } from '../components/PressableScale';
import { ErrorNotice } from '../components/ErrorNotice';
import { ListLoading } from '../components/LoadingBlock';
import { radius, spacing, typography } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import { ExploreBack } from './ExploreScreen';

export interface RecommendationScreenProps {
  api: ApiClient;
  meta: MetaResponse | null;
  revision: number;
  onBack: () => void;
  onSelectPlace: (place: Place) => void;
  /** 광고 제거를 구매한 계정인지(issue #13). true면 구매 카드를 숨긴다. */
  adFree?: boolean;
  /** '✨ 평생 광고 제거' 구매 시트를 연다. */
  onOpenAdFree?: () => void;
}

export function RecommendationScreen({ api, meta, revision, onSelectPlace, adFree = false, onOpenAdFree, onBack }: RecommendationScreenProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const [mood, setMood] = useState<string>('any');
  const [items, setItems] = useState<RecommendationItem[]>([]);
  const [label, setLabel] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // 당겨서 새로고침(#12).
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.recommendations(mood, 5);
      setItems(data.items);
      setLabel(data.mood_label);
      setError(null);
    } catch (err) {
      setError(toUserMessage(err));
    } finally {
      setLoading(false);
    }
  }, [api, mood]);

  useEffect(() => {
    void load();
  }, [load, revision]);

  const moods = meta?.moods ?? [{ key: 'any', label: '전체' }];

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <View style={styles.headerTitleRow}>
          <ExploreBack onPress={onBack} />
          <Text accessibilityRole="header" style={styles.title} kind="display">추천</Text>
        </View>
        <Text style={styles.subtitle}>기분만 고르면 돼요</Text>
      </View>

      <ScrollView keyboardShouldPersistTaps="handled" horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
        {moods.map((option) => {
          const on = mood === option.key;
          return (
            <PressableScale
              key={option.key}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              onPress={() => setMood(option.key)}
              style={[styles.chip, on ? styles.chipOn : null]}
            >
              <Text style={[styles.chipText, on ? styles.chipTextOn : null]}>{option.label}</Text>
            </PressableScale>
          );
        })}
      </ScrollView>

      {error ? (
        <View style={styles.errorWrap}>
          <ErrorNotice message={error} onRetry={() => void load()} />
        </View>
      ) : null}

      {loading && items.length === 0 ? (
        <View style={styles.loading}>
          <ListLoading rows={4} />
        </View>
      ) : (
        <FlatList keyboardShouldPersistTaps="handled"
          data={items}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={async () => {
                setRefreshing(true);
                try {
                  await load();
                } finally {
                  setRefreshing(false);
                }
              }}
            />
          }
          keyExtractor={(item) => item.place.id}
          contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + 96 }]}
          ItemSeparatorComponent={() => <View style={{ height: spacing.md }} />}
          ListHeaderComponent={label ? <Text style={styles.listLabel}>{label}</Text> : undefined}
          renderItem={({ item }) => (
            <View style={styles.itemWrap}>
              <View style={styles.reasonRow}>
                <Ionicons name="sparkles" size={13} color={colors.accent} />
                <Text style={styles.reason}>{item.reason}</Text>
              </View>
              <PlaceCard place={item.place} onPress={() => onSelectPlace(item.place)} />
            </View>
          )}
          ListFooterComponent={
            adFree || !onOpenAdFree ? undefined : (
              <PressableScale
                accessibilityRole="button"
                accessibilityLabel="평생 광고 제거 구매"
                onPress={onOpenAdFree}
                style={styles.adFreeCard}
              >
                <View style={styles.adFreeTextWrap}>
                  <Text style={styles.adFreeTitle}>평생 광고 제거</Text>
                  <Text style={styles.adFreeBody}>
                    한 번 결제로 광고 없이 써요 · {meta?.monetization?.ad_free.price_label ?? '4,900원'}
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={16} color={colors.inkFaint} />
              </PressableScale>
            )
          }
          ListEmptyComponent={
            <EmptyState
              icon="sparkles-outline"
              title="추천할 곳이 아직 없어요"
              body="장소를 몇 곳 저장하면 기분에 맞춰 골라 드려요."
            />
          }
        />
      )}
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  header: { paddingHorizontal: spacing.screen, paddingTop: spacing.sm, paddingBottom: spacing.md, gap: 4 },
  headerTitleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  title: { ...typography.title, color: colors.ink },
  subtitle: { ...typography.small, color: colors.inkSoft },
  chipRow: { gap: 6, paddingHorizontal: spacing.screen, paddingBottom: spacing.md },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: radius.pill,
    backgroundColor: colors.card,
  },
  chipOn: { backgroundColor: colors.peanutSoft },
  chipText: { ...typography.small, color: colors.inkSoft },
  chipTextOn: { color: colors.peanutDeep, fontWeight: '700' },
  list: { paddingHorizontal: spacing.screen, paddingTop: 0, paddingBottom: spacing.lg },
  listLabel: { ...typography.micro, color: colors.inkFaint, marginBottom: spacing.md, fontWeight: '400' },
  itemWrap: { gap: 6 },
  reasonRow: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 2 },
  reason: { ...typography.micro, color: colors.accent, fontWeight: '700', flex: 1 },
  loading: { flex: 1, paddingHorizontal: spacing.screen, paddingTop: spacing.md },
  errorWrap: { paddingHorizontal: spacing.screen },
  errorBanner: {
    marginHorizontal: spacing.screen,
    marginBottom: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.dangerSoft,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  errorText: { ...typography.micro, color: colors.danger, flex: 1, fontWeight: '400' },
  retry: { ...typography.micro, color: colors.danger, textDecorationLine: 'underline' },
  adFreeCard: {
    marginTop: spacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    padding: spacing.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.card,
  },
  adFreeTextWrap: { flex: 1, gap: 2 },
  adFreeTitle: { ...typography.subtitle, color: colors.ink },
  adFreeBody: { ...typography.micro, color: colors.inkFaint, fontWeight: '400' },
});
