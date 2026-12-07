import {  useCallback, useEffect, useRef, useState, useMemo } from 'react';
import { FlatList, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { AppText as Text } from '../components/AppText';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';

import type { ApiClient } from '../api/client';
import { toUserMessage } from '../api/client';
import type { Category, MetaResponse, Place, RankingItem, RankingPeriod } from '../api/types';
import { EmptyState } from '../components/EmptyState';
import { categoryIcon } from '../components/PlaceCard';
import { PressableScale } from '../components/PressableScale';
import { ErrorNotice } from '../components/ErrorNotice';
import { ListLoading } from '../components/LoadingBlock';
import { radius, spacing, typography } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import { ExploreBack } from './ExploreScreen';

export interface RankingScreenProps {
  api: ApiClient;
  meta: MetaResponse | null;
  revision: number;
  onBack: () => void;
  /** 담은 장소를 상세로 열 때. */
  onSelectPlace: (place: Place) => void;
  /** 담기 성공 시 내 지도(홈) 탭 숫자를 갱신한다. */
  onSaved: () => void;
}

const PERIODS: { key: RankingPeriod; label: string }[] = [
  { key: 'week', label: '이번 주' },
  { key: 'month', label: '이번 달' },
  { key: 'all', label: '전체' },
];

export function RankingScreen({ api, meta, revision, onSelectPlace, onSaved, onBack }: RankingScreenProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const [period, setPeriod] = useState<RankingPeriod>('all');
  const [category, setCategory] = useState<Category | null>(null);
  const [items, setItems] = useState<RankingItem[]>([]);
  const [emptyMessage, setEmptyMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // 순위 대신 에디터 후보를 보여 주는 중인지(#49).
  const [seeded, setSeeded] = useState(false);
  const [seededMessage, setSeededMessage] = useState<string | null>(null);
  // 당겨서 새로고침(#12).
  const [refreshing, setRefreshing] = useState(false);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.rankings({ period, category });
      setItems(data.items);
      setSeeded(Boolean(data.seeded));
      setSeededMessage(data.seeded ? data.message : null);
      setEmptyMessage(data.message ?? null);
      setError(null);
    } catch (err) {
      setError(toUserMessage(err));
    } finally {
      setLoading(false);
    }
  }, [api, period, category]);

  useEffect(() => {
    void load();
  }, [load, revision]);

  useEffect(
    () => () => {
      if (noticeTimer.current) clearTimeout(noticeTimer.current);
    },
    [],
  );

  const showNotice = useCallback((message: string) => {
    setNotice(message);
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(null), 2600);
  }, []);

  const save = useCallback(
    async (item: RankingItem) => {
      if (item.already_saved || savingKey) return;
      setSavingKey(item.key);
      try {
        const result = await api.saveFromRanking(item.key);
        setItems((current) =>
          current.map((entry) =>
            entry.key === item.key ? { ...entry, already_saved: true, my_place_id: result.place_id } : entry,
          ),
        );
        showNotice(result.created ? `"${result.place.name}" 내 지도에 담았어요` : `"${result.place.name}"은 이미 내 지도에 있어요`);
        onSaved();
      } catch (err) {
        showNotice(toUserMessage(err));
      } finally {
        setSavingKey(null);
      }
    },
    [api, onSaved, savingKey, showNotice],
  );

  const categories = meta?.categories ?? (['맛집', '카페', '술집', '쇼핑', '숙소', '기타'] as Category[]);

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <View style={styles.headerTitleRow}>
          <ExploreBack onPress={onBack} />
          <Text accessibilityRole="header" style={styles.title} kind="display">핫플</Text>
        </View>
        <Text style={styles.subtitle}>{seeded ? '아직 순위가 쌓이는 중이라 땅콩이 고른 후보예요' : '많이 담긴 순서예요'}</Text>
      </View>

      <View style={styles.segment}>
        {PERIODS.map((option) => {
          const on = period === option.key;
          return (
            <PressableScale
              key={option.key}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              onPress={() => setPeriod(option.key)}
              containerStyle={styles.segmentSlot}
              style={[styles.segmentItem, on ? styles.segmentItemOn : null]}
            >
              <Text style={[styles.segmentText, on ? styles.segmentTextOn : null]}>{option.label}</Text>
            </PressableScale>
          );
        })}
      </View>

      <ScrollView keyboardShouldPersistTaps="handled" horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
        {[null, ...categories].map((value) => {
          const on = category === value;
          return (
            <PressableScale
              key={value ?? 'all'}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              onPress={() => setCategory(value)}
              style={[styles.chip, on ? styles.chipOn : null]}
            >
              <Text style={[styles.chipText, on ? styles.chipTextOn : null]}>{value ?? '전체'}</Text>
            </PressableScale>
          );
        })}
      </ScrollView>

      {notice ? (
        <View style={styles.notice}>
          <Ionicons name="checkmark-circle" size={14} color={colors.mint} />
          <Text style={styles.noticeText}>{notice}</Text>
        </View>
      ) : null}

      {error ? (
        <View style={styles.errorWrap}>
          <ErrorNotice message={error} onRetry={() => void load()} />
        </View>
      ) : null}

      {loading && items.length === 0 ? (
        <View style={styles.loading}>
          <ListLoading rows={5} />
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
          keyExtractor={(item) => item.key}
          contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + 96 }]}
          ItemSeparatorComponent={() => <View style={{ height: spacing.md }} />}
          renderItem={({ item }) => (
            <RankingCard
              item={item}
              saving={savingKey === item.key}
              onSave={() => void save(item)}
              onOpen={() => {
                if (!item.my_place_id) return;
                onSelectPlace({
                  id: item.my_place_id,
                  canonical_place_key: item.key,
                  name: item.name,
                  region: item.region,
                  address: item.address,
                  category: item.category,
                  menus: item.menus,
                  summary: item.summary,
                  tags: item.tags,
                  note: null,
                  rating: 0,
                  status: 'before',
                  lat: item.lat,
                  lng: item.lng,
                  coord_accuracy: item.coord_accuracy,
                  source_url: item.source_url,
                  source_text: null,
                  station: item.station,
                  source_platform: item.source_platform,
                  is_sample: false,
                  created_at: item.last_saved_at,
                  updated_at: item.last_saved_at,
                  has_coords: item.has_coords,
                  coord_label: item.coord_label,
                });
              }}
            />
          )}
          ListFooterComponent={seeded && seededMessage ? (
            <Text style={styles.seedNote}>{seededMessage}</Text>
          ) : undefined}
          ListEmptyComponent={
            <EmptyState
              icon="trophy-outline"
              title="아직 순위를 만들 만큼 데이터가 없어요"
              body={emptyMessage ?? '사람들이 장소를 많이 저장하면 이곳에 인기 순위가 채워져요.'}
            />
          }
        />
      )}
    </View>
  );
}

function RankingCard({
  item,
  saving,
  onSave,
  onOpen,
}: {
  item: RankingItem;
  saving: boolean;
  onSave: () => void;
  onOpen: () => void;
}) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const top = item.rank <= 3;
  const menus = item.menus
    .slice(0, 2)
    .map((menu) => (menu.price == null ? menu.name : `${menu.name} ${menu.price.toLocaleString('ko-KR')}원`))
    .join(' · ');
  const trend = item.trend;
  const badgeStyle = item.rank === 1 ? styles.rankBadge1 : item.rank === 2 ? styles.rankBadge2 : item.rank === 3 ? styles.rankBadge3 : null;

  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={`${item.sponsored ? '광고' : `${item.rank}위`} ${item.name}`}
      onPress={onOpen}
      disabled={!item.my_place_id}
      style={styles.card}
    >
      <View style={[styles.rankBadge, item.sponsored ? styles.rankAd : badgeStyle]}>
        <Text style={[styles.rankText, top ? styles.rankTextTop : null, item.sponsored ? styles.rankAdText : null]}>
          {item.sponsored ? '광고' : item.rank}
        </Text>
      </View>
      <View style={styles.cardBody}>
        <View style={styles.cardTopRow}>
          <Text style={styles.cardName} numberOfLines={1}>
            {item.name}
          </Text>
          <View style={styles.cardCat}>
            <Ionicons name={categoryIcon(item.category)} size={12} color={colors.inkFaint} />
            <Text style={styles.cardCatText}>{item.category}</Text>
          </View>
        </View>
        <Text style={styles.cardSub} numberOfLines={1}>
          {item.region ?? '지역 미지정'}
          {item.address ? ` · ${item.address}` : ''}
          {item.sponsored ? '  광고' : ''}
        </Text>
        <Text style={styles.cardStats}>
          <Text style={styles.cardStatsStrong}>{item.user_count}명</Text>이 저장 · 총 {item.save_count}회
          {trend ? (
            <Text style={trend.change > 0 ? styles.trendUp : trend.change < 0 ? styles.trendDown : styles.trendFlat}>
              {'  '}
              {trend.change > 0 ? `↑${trend.change}` : trend.change < 0 ? `↓${Math.abs(trend.change)}` : '–'}
            </Text>
          ) : null}
        </Text>
        {menus ? (
          <Text style={styles.cardMenus} numberOfLines={1}>
            {menus}
          </Text>
        ) : null}
        <View style={styles.cardActions}>
          <View style={styles.tagRow}>
            {item.tags.slice(0, 2).map((tag) => (
              <Text key={tag} style={styles.tag}>
                {tag}
              </Text>
            ))}
          </View>
          <PressableScale hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={item.already_saved ? '내 땅콩 지도에 담김' : '내 땅콩 지도에 담기'}
            accessibilityState={{ disabled: item.already_saved || saving }}
            disabled={item.already_saved || saving}
            onPress={onSave}
            style={[styles.saveButton, item.already_saved ? styles.saveButtonDone : null]}
          >
            <Text style={[styles.saveText, item.already_saved ? styles.saveTextDone : null]}>
              {item.already_saved ? '담김' : saving ? '담는 중' : '담기'}
            </Text>
          </PressableScale>
        </View>
      </View>
    </PressableScale>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  header: { paddingHorizontal: spacing.screen, paddingTop: spacing.sm, paddingBottom: spacing.md, gap: 4 },
  headerTitleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  title: { ...typography.title, color: colors.ink },
  subtitle: { ...typography.small, color: colors.inkSoft },
  segment: {
    flexDirection: 'row',
    marginHorizontal: spacing.screen,
    marginBottom: spacing.md,
    backgroundColor: colors.surfaceMuted,
    borderRadius: radius.pill,
    padding: 4,
    gap: 4,
  },
  segmentSlot: { flex: 1 },
  segmentItem: { alignItems: 'center', paddingVertical: 8, borderRadius: radius.pill },
  segmentItemOn: { backgroundColor: colors.surface },
  segmentText: { ...typography.small, color: colors.inkSoft, fontWeight: '600' },
  segmentTextOn: { color: colors.ink, fontWeight: '700' },
  chipRow: { gap: 6, paddingHorizontal: spacing.screen, paddingBottom: spacing.md },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
  },
  chipOn: { backgroundColor: colors.peanutSoft },
  chipText: { ...typography.small, color: colors.inkSoft },
  chipTextOn: { color: colors.peanutDeep, fontWeight: '700' },
  notice: {
    marginHorizontal: spacing.screen,
    marginBottom: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    borderRadius: radius.md,
    backgroundColor: colors.mintSoft,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  noticeText: { ...typography.micro, color: colors.mintDeep, fontWeight: '700', flex: 1 },
  list: { paddingHorizontal: spacing.screen, paddingTop: spacing.sm, paddingBottom: spacing.lg },
  card: {
    flexDirection: 'row',
    gap: spacing.md,
    padding: spacing.screen,
    borderRadius: radius.lg,
    backgroundColor: colors.card,
  },
  rankBadge: {
    width: 40,
    height: 40,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceMuted,
  },
  // 금·은·동은 파스텔로 (진한 원색 금지).
  rankBadge1: { backgroundColor: colors.peanut },
  // 다크에서 흰 블록이 튀지 않게 테마 토큰을 쓴다.
  rankBadge2: { backgroundColor: colors.surfaceMuted },
  rankBadge3: { backgroundColor: colors.peanutSoft },
  rankText: { ...typography.subtitle, color: colors.inkSoft },
  rankTextTop: { color: colors.onPeanut, fontWeight: '700' },
  // 광고 카드(입찰 자리)는 순위 번호 대신 '광고' 라벨을 단다(순위 조작 금지).
  rankAd: { width: 44, backgroundColor: colors.warnSoft },
  rankAdText: { ...typography.micro, color: colors.warn },
  cardBody: { flex: 1, gap: 4 },
  cardTopRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  cardName: { ...typography.subtitle, color: colors.ink, flex: 1 },
  cardCat: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  cardCatText: { ...typography.micro, color: colors.inkSoft, fontWeight: '500' },
  cardSub: { ...typography.small, color: colors.inkSoft },
  cardStats: { ...typography.small, color: colors.inkSoft },
  cardStatsStrong: { color: colors.accentDark, fontWeight: '800' },
  trendUp: { ...typography.micro, color: colors.mint, fontWeight: '700' },
  trendDown: { ...typography.micro, color: colors.danger, fontWeight: '700' },
  trendFlat: { ...typography.micro, color: colors.inkFaint, fontWeight: '700' },
  cardMenus: { ...typography.small, color: colors.inkSoft },
  cardActions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, marginTop: 2 },
  tagRow: { flexDirection: 'row', gap: 5, flex: 1, flexWrap: 'wrap' },
  tag: {
    ...typography.micro,
    color: colors.inkSoft,
    backgroundColor: colors.surfaceMuted,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
    fontWeight: '600',
  },
  // 카드마다 반복되는 버튼은 조용하게. 화면의 강조색은 순위 배지 하나뿐.
  saveButton: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    minHeight: 34,
    justifyContent: 'center',
  },
  saveButtonDone: { backgroundColor: colors.mintSoft, borderColor: colors.mintSoft },
  saveText: { ...typography.micro, color: colors.ink, fontWeight: '700' },
  saveTextDone: { color: colors.mintDeep },
  loading: { flex: 1, paddingHorizontal: spacing.screen, paddingTop: spacing.md },
  seedNote: { ...typography.small, color: colors.inkSoft, paddingVertical: spacing.lg, textAlign: 'center' },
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
});
