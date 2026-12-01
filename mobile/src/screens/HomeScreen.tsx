import { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';

import type { ApiClient } from '../api/client';
import type { Category, MetaResponse, Place, PlaceStatus } from '../api/types';
import { CATEGORY_EMOJI, PlaceCard } from '../components/PlaceCard';
import { PlaceMap } from '../components/PlaceMap';
import { usePlaces } from '../hooks/usePlaces';
import { colors, radius, shadow, spacing, touchSize, typography } from '../styles/theme';

export interface HomeScreenProps {
  api: ApiClient;
  meta: MetaResponse | null;
  revision: number;
  onSelectPlace: (place: Place) => void;
  /** 공유 시트로 장소 저장(기존 흐름). */
  onOpenShare: () => void;
  /** 내 지도 공유하기(issue #11). */
  onShareMap: () => void;
  /** 근처 알림 설정(issue #12). */
  onOpenReminders: () => void;
  /** 계정 관리·로그아웃·계정 삭제(issue #4). */
  onOpenAccount: () => void;
  /** 사용법(3컷 온보딩) 다시 보기. */
  onOpenGuide: () => void;
  /** 근처 알림이 켜져 있으면 종 아이콘에 점을 표시한다. */
  remindersEnabled?: boolean;
}

// 앱 아이콘(땅콩 캐릭터)을 검색 알약의 브랜드 마크로도 쓴다.
const BRAND_ICON = require('../../assets/icon.png');

type SheetMode = 'peek' | 'open';

/** 지도 화면의 필터 칩: 전체 · 가고 싶은 곳 · 다녀온 곳 · 카테고리. */
const CATEGORY_FILTERS: { key: Category; label: string }[] = [
  { key: '카페', label: '카페' },
  { key: '식당', label: '맛집' },
  { key: '디저트', label: '디저트' },
];

export function HomeScreen({
  api,
  meta,
  revision,
  onSelectPlace,
  onOpenShare,
  onShareMap,
  onOpenReminders,
  onOpenAccount,
  onOpenGuide,
  remindersEnabled = false,
}: HomeScreenProps) {
  const insets = useSafeAreaInsets();
  const [status, setStatus] = useState<PlaceStatus | null>(null);
  const [category, setCategory] = useState<Category | null>(null);
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState<'map' | 'list'>('map');
  const [sheet, setSheet] = useState<SheetMode>('peek');

  const filter = useMemo(() => ({ tag: null, status, category, q: query }), [status, category, query]);
  const { places, loading, error, reload } = usePlaces(api, filter, revision);

  const pinned = places.filter((place) => place.has_coords);
  const unpinned = places.filter((place) => !place.has_coords);
  const total = meta?.stats.total ?? places.length;

  const statusChips: { key: PlaceStatus | null; label: string }[] = [
    { key: null, label: '전체' },
    { key: 'before', label: '가고 싶은 곳' },
    { key: 'visited', label: '다녀온 곳' },
  ];

  const chips = [
    ...statusChips.map((chip) => ({
      key: `status:${chip.key ?? 'all'}`,
      label: chip.label,
      on: status === chip.key && !category,
      apply: () => {
        setCategory(null);
        setStatus(chip.key);
      },
    })),
    ...CATEGORY_FILTERS.map((item) => ({
      key: `category:${item.key}`,
      label: item.label,
      on: category === item.key,
      apply: () => {
        setStatus(null);
        setCategory(category === item.key ? null : item.key);
      },
    })),
  ];

  const fabBottom = (mode === 'list' ? 0 : sheet === 'open' ? 330 : 92) + insets.bottom + 8;

  return (
    <View style={styles.screen}>
      <PlaceMap places={mode === 'map' ? pinned : places} onSelect={onSelectPlace} />

      {/* 지도 위 플로팅: 검색 알약 + 필터 칩 한 줄 */}
      <View style={[styles.topLayer, { paddingTop: insets.top + spacing.sm }]} pointerEvents="box-none">
        <View style={styles.searchPill}>
          <Image source={BRAND_ICON} style={styles.pillMark} accessibilityIgnoresInvertColors />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="장소, 동네, 메모 검색"
            placeholderTextColor={colors.inkFaint}
            style={styles.searchInput}
            autoCorrect={false}
            returnKeyType="search"
            accessibilityLabel="장소 검색"
          />
          {query ? (
            <Pressable accessibilityRole="button" accessibilityLabel="검색어 지우기" onPress={() => setQuery('')} style={styles.pillIcon}>
              <Ionicons name="close" size={18} color={colors.inkSoft} />
            </Pressable>
          ) : (
            <Pressable accessibilityRole="button" accessibilityLabel="내 땅콩지도 공유하기" onPress={onShareMap} style={styles.pillIcon}>
              <Ionicons name="share-outline" size={19} color={colors.inkSoft} />
            </Pressable>
          )}
          <View style={styles.countBadge}>
            <Text style={styles.countText}>{total}곳</Text>
          </View>
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chipRow}
          style={styles.chipScroll}
        >
          {chips.map((chip) => (
            <Pressable
              key={chip.key}
              accessibilityRole="button"
              accessibilityState={{ selected: chip.on }}
              onPress={chip.apply}
              style={[styles.chip, chip.on ? styles.chipOn : null]}
            >
              <Text style={[styles.chipText, chip.on ? styles.chipTextOn : null]}>{chip.label}</Text>
            </Pressable>
          ))}
        </ScrollView>
      </View>

      {/* 지도 우측 원형 플로팅 버튼 */}
      {mode === 'map' ? (
        <View style={[styles.fabColumn, { bottom: fabBottom }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="내 주변 알림 설정"
            onPress={onOpenReminders}
            style={styles.fab}
          >
            <Ionicons name="navigate-outline" size={21} color={colors.inkSoft} />
            {remindersEnabled ? <View style={styles.bellDot} /> : null}
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="지도 새로고침" onPress={reload} style={styles.fab}>
            <Ionicons name="refresh" size={21} color={colors.inkSoft} />
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="사용법 다시 보기" onPress={onOpenGuide} style={styles.fab}>
            <Text style={styles.fabHelp}>?</Text>
          </Pressable>
        </View>
      ) : null}

      {error ? (
        <View style={[styles.errorBanner, { top: insets.top + 118 }]}>
          <Text style={styles.errorText}>{error}</Text>
          <Pressable accessibilityRole="button" onPress={reload} style={styles.retry}>
            <Text style={styles.retryText}>다시 시도</Text>
          </Pressable>
        </View>
      ) : null}

      {/* 하단 미니 시트: 지도는 그대로 두고 목록만 펼친다 */}
      <View style={[styles.sheet, { paddingBottom: insets.bottom + spacing.sm }, mode === 'list' || sheet === 'open' ? styles.sheetOpen : null]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={sheet === 'open' ? '저장한 곳 목록 접기' : '저장한 곳 목록 펼치기'}
          onPress={() => setSheet((value) => (value === 'open' ? 'peek' : 'open'))}
          style={styles.handleArea}
        >
          <View style={styles.handle} />
        </Pressable>

        <View style={styles.sheetHead}>
          <Pressable
            accessibilityRole="button"
            onPress={() => setSheet((value) => (value === 'open' ? 'peek' : 'open'))}
            style={styles.sheetTitleWrap}
          >
            <Text style={styles.sheetTitle}>저장 {places.length}</Text>
            <Ionicons name={sheet === 'open' ? 'chevron-down' : 'chevron-up'} size={16} color={colors.inkFaint} />
          </Pressable>
          <View style={styles.sheetActions}>
            <Pressable accessibilityRole="button" accessibilityLabel="내 지도 공유" onPress={onShareMap} style={styles.sheetIcon}>
              <Ionicons name="share-social-outline" size={18} color={colors.inkSoft} />
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="근처 알림" onPress={onOpenReminders} style={styles.sheetIcon}>
              <Ionicons name="notifications-outline" size={18} color={colors.inkSoft} />
              {remindersEnabled ? <View style={styles.bellDot} /> : null}
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="계정" onPress={onOpenAccount} style={styles.sheetIcon}>
              <Ionicons name="person-outline" size={18} color={colors.inkSoft} />
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="목록 보기" onPress={() => setMode(mode === 'list' ? 'map' : 'list')} style={styles.sheetIcon}>
              <Ionicons name={mode === 'list' ? 'map-outline' : 'list-outline'} size={18} color={colors.inkSoft} />
            </Pressable>
          </View>
        </View>

        {loading && places.length === 0 ? (
          <View style={styles.loadingBox}>
            <ActivityIndicator color={colors.coral} />
            <Text style={styles.loadingText}>저장한 곳을 불러오는 중…</Text>
          </View>
        ) : places.length === 0 ? (
          <View style={styles.emptyBox}>
            <Text style={styles.emptyTitle}>아직 담은 곳이 없어요</Text>
            <Pressable accessibilityRole="button" onPress={onOpenShare} style={styles.emptyCta}>
              <Ionicons name="add" size={18} color={colors.white} />
              <Text style={styles.emptyCtaText}>첫 땅콩 심기</Text>
            </Pressable>
          </View>
        ) : mode === 'list' || sheet === 'open' ? (
          <ScrollView style={styles.listScroll} contentContainerStyle={styles.listContent} showsVerticalScrollIndicator={false}>
            {places.map((place) => (
              <PlaceCard key={place.id} place={place} onPress={() => onSelectPlace(place)} />
            ))}
            {unpinned.length > 0 ? (
              <Text style={styles.footerNote}>좌표가 없는 {unpinned.length}곳은 목록에만 보여요.</Text>
            ) : null}
          </ScrollView>
        ) : (
          <View style={styles.peekRow}>
            {places.slice(0, 2).map((place) => (
              <Pressable
                key={place.id}
                accessibilityRole="button"
                accessibilityLabel={`${place.name} 상세 보기`}
                onPress={() => onSelectPlace(place)}
                style={styles.peekItem}
              >
                <Text style={styles.peekEmoji}>{CATEGORY_EMOJI[place.category] ?? '📍'}</Text>
                <View style={styles.peekBody}>
                  <Text style={styles.peekName} numberOfLines={1}>
                    {place.name}
                  </Text>
                  <Text style={styles.peekMeta} numberOfLines={1}>
                    {[place.region, place.category].filter(Boolean).join(' · ')}
                  </Text>
                </View>
              </Pressable>
            ))}
            {places.length > 2 ? (
              <Pressable accessibilityRole="button" onPress={() => setSheet('open')} style={styles.peekMore}>
                <Text style={styles.peekMoreText}>+{places.length - 2}</Text>
              </Pressable>
            ) : null}
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.surfaceMuted },
  topLayer: {
    position: 'absolute',
    top: 0,
    left: spacing.md,
    right: spacing.md,
    gap: spacing.sm,
  },
  searchPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    height: 50,
    paddingLeft: 10,
    paddingRight: 6,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
    ...shadow.floating,
  },
  pillMark: { width: 26, height: 26, borderRadius: 9 },
  searchInput: { flex: 1, minWidth: 0, fontSize: 15, color: colors.ink, padding: 0 },
  pillIcon: {
    width: touchSize,
    height: touchSize,
    borderRadius: touchSize / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  countBadge: {
    minWidth: 42,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: colors.coralSoft,
    alignItems: 'center',
  },
  countText: { ...typography.micro, fontSize: 12, fontWeight: '800', color: colors.coralDark },
  chipScroll: { flexGrow: 0 },
  chipRow: { gap: 6, paddingRight: spacing.lg },
  chip: {
    minHeight: touchSize,
    justifyContent: 'center',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
  },
  chipOn: { backgroundColor: colors.ink, borderColor: colors.ink },
  chipText: { ...typography.small, fontSize: 13, fontWeight: '600', color: colors.inkSoft },
  chipTextOn: { color: colors.white },
  fabColumn: { position: 'absolute', right: spacing.md, gap: 10 },
  fab: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
    alignItems: 'center',
    justifyContent: 'center',
    ...shadow.floating,
  },
  fabHelp: { fontSize: 19, fontWeight: '800', color: colors.coralDark },
  bellDot: {
    position: 'absolute',
    top: 10,
    right: 11,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.coral,
    borderWidth: 1,
    borderColor: colors.surface,
  },
  errorBanner: {
    position: 'absolute',
    left: spacing.md,
    right: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingVertical: 10,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.dangerSoft,
    ...shadow.card,
  },
  errorText: { ...typography.small, color: colors.danger, flex: 1 },
  retry: { minHeight: touchSize, justifyContent: 'center', paddingHorizontal: spacing.sm },
  retryText: { ...typography.small, color: colors.danger, fontWeight: '700', textDecorationLine: 'underline' },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    borderTopWidth: 1,
    borderColor: colors.line,
    paddingTop: 0,
    ...shadow.floating,
  },
  sheetOpen: { height: '62%' },
  handleArea: { alignItems: 'center', justifyContent: 'center', minHeight: 22, paddingVertical: 6 },
  handle: { width: 38, height: 4, borderRadius: 2, backgroundColor: colors.line },
  sheetHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.sm,
  },
  sheetTitleWrap: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: touchSize },
  sheetTitle: { ...typography.subtitle, fontSize: 14, color: colors.ink, fontWeight: '800' },
  sheetActions: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  sheetIcon: {
    width: touchSize,
    height: touchSize,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: touchSize / 2,
  },
  loadingBox: { alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.lg, minHeight: 84 },
  loadingText: { ...typography.small, color: colors.inkFaint },
  emptyBox: { alignItems: 'center', gap: spacing.md, paddingVertical: spacing.lg, minHeight: 100 },
  emptyTitle: { ...typography.small, color: colors.inkSoft, fontWeight: '600' },
  emptyCta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: touchSize,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    backgroundColor: colors.coral,
  },
  emptyCtaText: { ...typography.small, color: colors.white, fontWeight: '800' },
  listScroll: { flex: 1 },
  listContent: { paddingHorizontal: spacing.lg, paddingBottom: spacing.lg, gap: spacing.md },
  footerNote: { ...typography.micro, color: colors.inkFaint, textAlign: 'center', fontWeight: '400', marginTop: spacing.sm },
  peekRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, paddingBottom: spacing.sm },
  peekItem: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: 8,
    paddingHorizontal: 8,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
    minHeight: touchSize,
  },
  peekEmoji: { fontSize: 20 },
  peekBody: { flex: 1, minWidth: 0 },
  peekName: { ...typography.small, color: colors.ink, fontWeight: '700' },
  peekMeta: { ...typography.micro, fontSize: 11, color: colors.inkFaint, fontWeight: '400' },
  peekMore: {
    width: touchSize,
    height: touchSize,
    borderRadius: touchSize / 2,
    backgroundColor: colors.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  peekMoreText: { ...typography.micro, color: colors.inkSoft, fontWeight: '700' },
});
