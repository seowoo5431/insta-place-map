import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, Share, StyleSheet, View } from 'react-native';
import { AppText as Text } from '../components/AppText';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';

import type { ApiClient } from '../api/client';
import { toUserMessage } from '../api/client';
import type { Place, RecordsResponse } from '../api/types';
import { EmptyState } from '../components/EmptyState';
import { ErrorNotice } from '../components/ErrorNotice';
import { PressableScale } from '../components/PressableScale';
import { useAndroidBack } from '../hooks/useAndroidBack';
import { badgesFor } from '../utils/badges';
import { radius, spacing, typography } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';

/** 나의 기록 / 리캡(#19) — 저장·방문·또 갈래요, 동네·카테고리·월별, 최근 방문. */
export function RecapScreen({
  api,
  active = true,
  onClose,
  onSelectPlace,
  onOpenRecap,
}: {
  api: ApiClient;
  active?: boolean;
  onClose: () => void;
  onSelectPlace: (place: Place) => void;
  /** 프로필(계정)에서 열 때는 '기록 공유'를 숨긴다. */
  onOpenRecap?: () => void;
}) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const [data, setData] = useState<RecordsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const result = await api.records();
      setData(result);
      setError(null);
    } catch (err) {
      setError(toUserMessage(err));
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  useAndroidBack(onClose, active);

  const badges = useMemo(
    () =>
      data
        ? badgesFor({
            saved: data.totals.saved,
            visited: data.totals.visited,
            love: data.totals.love,
            regions: data.top_regions,
            categories: data.top_categories,
          })
        : [],
    [data],
  );

  const share = useCallback(async () => {
    if (!data) return;
    try {
      await Share.share({ message: data.share_text, title: '나의 땅콩 기록' });
    } catch {
      // 공유를 취소해도 화면은 그대로 둔다.
    }
  }, [data]);

  const maxRegion = Math.max(1, ...(data?.top_regions ?? []).map((item) => item.count));
  const maxMonth = Math.max(1, ...(data?.monthly_visits ?? []).map((item) => item.count));
  const totals = data?.totals;

  return (
    <View style={styles.screen}>
      <View style={[styles.header, { paddingTop: insets.top + spacing.sm }]}>
        <PressableScale accessibilityRole="button" accessibilityLabel="뒤로" onPress={onClose} style={styles.iconButton}>
          <Ionicons name="chevron-back" size={22} color={colors.ink} />
        </PressableScale>
        <Text accessibilityRole="header" style={styles.title} kind="display">나의 기록</Text>
        {data ? (
          <PressableScale accessibilityRole="button" accessibilityLabel="기록 공유" onPress={() => void share()} style={styles.iconButton}>
            <Ionicons name="share-outline" size={19} color={colors.inkSoft} />
          </PressableScale>
        ) : <View style={styles.iconButton} />}
      </View>

      {error ? (
        <View style={styles.errorWrap}><ErrorNotice message={error} onRetry={() => void load()} /></View>
      ) : null}

      {loading && !data ? (
        <View style={styles.loading}><ActivityIndicator color={colors.accent} /></View>
      ) : !data || totals?.saved === 0 ? (
        <EmptyState icon="sparkles-outline" title="아직 기록이 없어요" body="장소를 저장하고 다녀오면 이 화면에 쌓여요." />
      ) : (
        <ScrollView
          contentContainerStyle={[styles.body, { paddingBottom: insets.bottom + spacing.xl }]}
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
        >
          <View style={styles.hero}>
            <Text style={styles.heroKicker}>나의 땅콩 지도</Text>
            <Text style={styles.heroTitle}>
              저장 <Text style={styles.heroNumber}>{totals?.saved ?? 0}</Text>곳 · 방문{' '}
              <Text style={styles.heroNumber}>{totals?.visited ?? 0}</Text>곳
            </Text>
            <Text style={styles.heroMeta}>
              또 갈래요 {totals?.love ?? 0} · 괜찮아요 {totals?.ok ?? 0} · 아쉬워요 {totals?.skip ?? 0}
            </Text>
            {onOpenRecap ? null : (
              <PressableScale accessibilityRole="button" accessibilityLabel="기록 공유하기" onPress={() => void share()} style={styles.shareButton}>
                <Ionicons name="share-outline" size={15} color={colors.coralDark} />
                <Text style={styles.shareText}>기록 공유하기</Text>
              </PressableScale>
            )}
          </View>

          <View style={styles.card}>
            <Text style={styles.sectionTitle}>배지</Text>
            <View style={styles.badgeRow}>
              {badges.map((badge) => (
                <View key={badge.id} style={[styles.badge, badge.earned ? styles.badgeOn : null]}>
                  <Text style={[styles.badgeEmoji, badge.earned ? null : styles.badgeOff]} allowFontScaling={false}>{badge.emoji}</Text>
                  <Text style={[styles.badgeLabel, badge.earned ? null : styles.badgeOff]}>{badge.label}</Text>
                  <Text style={styles.badgeDetail} numberOfLines={1}>{badge.detail}</Text>
                </View>
              ))}
            </View>
          </View>

          {(data.top_regions ?? []).length ? (
            <View style={styles.card}>
              <Text style={styles.sectionTitle}>자주 간 동네</Text>
              {data.top_regions.map((item) => (
                <View key={item.name} style={styles.barRow}>
                  <Text style={styles.barLabel} numberOfLines={1}>{item.name}</Text>
                  <View style={styles.barTrack}>
                    <View style={[styles.barFill, { width: `${Math.max(6, Math.round((item.count / maxRegion) * 100))}%` }]} />
                  </View>
                  <Text style={styles.barValue}>{item.count}곳</Text>
                </View>
              ))}
            </View>
          ) : null}

          {(data.top_categories ?? []).length ? (
            <View style={styles.card}>
              <Text style={styles.sectionTitle}>취향</Text>
              <View style={styles.chipWrap}>
                {data.top_categories.map((item) => (
                  <View key={item.name} style={styles.chip}>
                    <Text style={styles.chipText}>{item.name} {item.count}</Text>
                  </View>
                ))}
              </View>
            </View>
          ) : null}

          {(data.monthly_visits ?? []).length ? (
            <View style={styles.card}>
              <Text style={styles.sectionTitle}>월별 방문</Text>
              <View style={styles.monthRow}>
                {data.monthly_visits.slice(-6).map((item) => (
                  <View key={item.month} style={styles.monthColumn}>
                    <View style={styles.monthTrack}>
                      <View style={[styles.monthFill, { height: `${Math.max(8, Math.round((item.count / maxMonth) * 100))}%` }]} />
                    </View>
                    <Text style={styles.monthLabel}>{Number(item.month.slice(5, 7))}월</Text>
                  </View>
                ))}
              </View>
            </View>
          ) : null}

          {(data.recent_visits ?? []).length ? (
            <View style={styles.card}>
              <Text style={styles.sectionTitle}>최근 다녀온 곳</Text>
              {data.recent_visits.map((entry) => (
                <PressableScale
                  key={entry.place.id}
                  accessibilityRole="button"
                  accessibilityLabel={`${entry.place.name} 열기`}
                  onPress={() => onSelectPlace(entry.place)}
                  style={styles.visitRow}
                >
                  <View style={styles.visitMark}>
                    <Ionicons
                      name={entry.visit_verdict === 'love' ? 'heart' : entry.visit_verdict === 'skip' ? 'close' : 'checkmark'}
                      size={14}
                      color={entry.visit_verdict === 'love' ? colors.coralDark : colors.mint}
                    />
                  </View>
                  <View style={styles.visitText}>
                    <Text style={styles.visitName} numberOfLines={1}>{entry.place.name}</Text>
                    <Text style={styles.visitMeta} numberOfLines={1}>
                      {[entry.place.region, entry.visited_at?.slice(0, 10), entry.visit_verdict === 'love' ? '또 갈래요' : null]
                        .filter(Boolean)
                        .join(' · ')}
                    </Text>
                    {entry.visit_note ? <Text style={styles.visitNote} numberOfLines={1}>{entry.visit_note}</Text> : null}
                  </View>
                  <Ionicons name="chevron-forward" size={16} color={colors.inkFaint} />
                </PressableScale>
              ))}
            </View>
          ) : null}
        </ScrollView>
      )}
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.screen, marginBottom: spacing.xs },
  iconButton: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.card },
  title: { ...typography.title, color: colors.ink, flex: 1, textAlign: 'center' },
  errorWrap: { paddingHorizontal: spacing.screen },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  body: { gap: spacing.md, paddingHorizontal: spacing.screen, paddingTop: spacing.sm },
  hero: { backgroundColor: colors.peanutSoft, borderRadius: radius.lg, padding: spacing.lg, gap: 6 },
  heroKicker: { ...typography.micro, color: colors.peanutDeep, fontWeight: '800' },
  heroTitle: { ...typography.title, color: colors.ink },
  heroNumber: { color: colors.peanutDeep },
  heroMeta: { ...typography.small, color: colors.inkSoft },
  shareButton: {
    flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', marginTop: 6,
    backgroundColor: colors.coralSoft, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7,
  },
  shareText: { ...typography.micro, color: colors.coralDark, fontWeight: '800' },
  card: { backgroundColor: colors.card, borderRadius: radius.lg, padding: spacing.lg, gap: spacing.sm },
  sectionTitle: { ...typography.subtitle, color: colors.ink },
  badgeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  badge: { width: '31%', minWidth: 96, backgroundColor: colors.surface, borderRadius: radius.md, padding: spacing.sm, gap: 2, opacity: 0.55 },
  badgeOn: { backgroundColor: colors.peanutSoft, opacity: 1 },
  badgeEmoji: { fontSize: 18 },
  badgeOff: { color: colors.inkFaint },
  badgeLabel: { ...typography.micro, color: colors.ink, fontWeight: '800' },
  badgeDetail: { ...typography.micro, color: colors.inkSoft, fontWeight: '500' },
  barRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  barLabel: { ...typography.small, color: colors.ink, width: 66 },
  barTrack: { flex: 1, height: 8, borderRadius: 4, backgroundColor: colors.surface, overflow: 'hidden' },
  barFill: { height: 8, borderRadius: 4, backgroundColor: colors.peanut },
  barValue: { ...typography.micro, color: colors.inkSoft, width: 38, textAlign: 'right' },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  chip: { backgroundColor: colors.surface, borderRadius: 999, paddingHorizontal: 11, paddingVertical: 6 },
  chipText: { ...typography.small, color: colors.inkSoft, fontWeight: '600' },
  monthRow: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.sm, height: 92 },
  monthColumn: { flex: 1, alignItems: 'center', gap: 6, height: '100%', justifyContent: 'flex-end' },
  monthTrack: { width: '70%', flex: 1, justifyContent: 'flex-end', backgroundColor: colors.surface, borderRadius: 6, overflow: 'hidden' },
  monthFill: { width: '100%', backgroundColor: colors.coral, borderRadius: 6 },
  monthLabel: { ...typography.micro, color: colors.inkSoft, fontWeight: '600' },
  visitRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: 6 },
  visitMark: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface },
  visitText: { flex: 1, gap: 1 },
  visitName: { ...typography.small, color: colors.ink, fontWeight: '700' },
  visitMeta: { ...typography.micro, color: colors.inkSoft, fontWeight: '500' },
  visitNote: { ...typography.micro, color: colors.inkFaint, fontWeight: '500' },
});
