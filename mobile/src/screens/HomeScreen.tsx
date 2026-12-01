import { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';

import type { ApiClient } from '../api/client';
import type { MetaResponse, Place, PlaceStatus } from '../api/types';
import { EmptyState } from '../components/EmptyState';
import { PlaceCard } from '../components/PlaceCard';
import { PlaceMap } from '../components/PlaceMap';
import { usePlaces } from '../hooks/usePlaces';
import { colors, radius, spacing, typography } from '../styles/theme';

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
  /** 근처 알림이 켜져 있으면 종 아이콘에 점을 표시한다. */
  remindersEnabled?: boolean;
}

type ViewMode = 'map' | 'list';

export function HomeScreen({
  api,
  meta,
  revision,
  onSelectPlace,
  onOpenShare,
  onShareMap,
  onOpenReminders,
  onOpenAccount,
  remindersEnabled = false,
}: HomeScreenProps) {
  const insets = useSafeAreaInsets();
  const [mode, setMode] = useState<ViewMode>('map');
  const [status, setStatus] = useState<PlaceStatus | null>(null);
  const [tag, setTag] = useState<string | null>(null);
  const [query, setQuery] = useState('');

  const filter = useMemo(() => ({ tag, status, q: query }), [tag, status, query]);
  const { places, loading, error, reload } = usePlaces(api, filter, revision);

  const pinned = places.filter((place) => place.has_coords);
  const unpinned = places.filter((place) => !place.has_coords);
  const stats = meta?.stats ?? null;

  const statusChips: { key: PlaceStatus | null; label: string }[] = [
    { key: null, label: '전체' },
    { key: 'before', label: '방문 전' },
    { key: 'visited', label: '방문 완료' },
  ];
  const tagChips = meta?.tags ?? [];

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <View style={styles.headerRow}>
          <View>
            <Text style={styles.brand}>핀맵</Text>
            <Text style={styles.brandSub}>
              {stats ? `저장 ${stats.total}곳 · 방문 전 ${stats.before}곳` : '링크로 찾은 곳을 내 지도에'}
            </Text>
          </View>
          <View style={styles.headerButtons}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="계정"
              onPress={onOpenAccount}
              style={styles.shareMapButton}
            >
              <Ionicons name="person-circle-outline" size={20} color={colors.inkSoft} />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={remindersEnabled ? '근처 알림 켜짐, 설정 열기' : '근처 알림 설정'}
              onPress={onOpenReminders}
              style={styles.shareMapButton}
            >
              <Ionicons name="notifications-outline" size={18} color={colors.inkSoft} />
              {remindersEnabled ? <View style={styles.bellDot} /> : null}
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="내 지도 공유하기"
              onPress={onShareMap}
              style={styles.shareMapButton}
            >
              <Ionicons name="link-outline" size={18} color={colors.inkSoft} />
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="공유해서 저장" onPress={onOpenShare} style={styles.shareButton}>
              <Ionicons name="add" size={22} color={colors.white} />
            </Pressable>
          </View>
        </View>

        <View style={styles.searchBar}>
          <Ionicons name="search" size={16} color={colors.inkFaint} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="이름·동네·메모로 찾기"
            placeholderTextColor={colors.inkFaint}
            style={styles.searchInput}
            autoCorrect={false}
            returnKeyType="search"
          />
          {query ? (
            <Pressable accessibilityRole="button" accessibilityLabel="검색어 지우기" onPress={() => setQuery('')}>
              <Ionicons name="close-circle" size={16} color={colors.inkFaint} />
            </Pressable>
          ) : null}
        </View>

        <View style={styles.segment}>
          {(['map', 'list'] as ViewMode[]).map((value) => (
            <Pressable
              key={value}
              accessibilityRole="tab"
              accessibilityState={{ selected: mode === value }}
              onPress={() => setMode(value)}
              style={[styles.segmentItem, mode === value ? styles.segmentItemOn : null]}
            >
              <Text style={[styles.segmentText, mode === value ? styles.segmentTextOn : null]}>
                {value === 'map' ? `지도 ${pinned.length}` : `목록 ${places.length}`}
              </Text>
            </Pressable>
          ))}
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
          {statusChips.map((chip) => {
            const on = status === chip.key;
            return (
              <Pressable
                key={chip.label}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                onPress={() => setStatus(chip.key)}
                style={[styles.chip, on ? styles.chipOn : null]}
              >
                <Text style={[styles.chipText, on ? styles.chipTextOn : null]}>{chip.label}</Text>
              </Pressable>
            );
          })}
          {tagChips.map((value) => {
            const on = tag === value;
            return (
              <Pressable
                key={value}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                onPress={() => setTag(on ? null : value)}
                style={[styles.chip, on ? styles.chipOn : null]}
              >
                <Text style={[styles.chipText, on ? styles.chipTextOn : null]}>{value}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      {error ? (
        <View style={styles.errorBanner}>
          <Text style={styles.errorText}>{error}</Text>
          <Pressable accessibilityRole="button" onPress={reload}>
            <Text style={styles.retryText}>다시 시도</Text>
          </Pressable>
        </View>
      ) : null}

      {mode === 'map' ? (
        <View style={styles.mapArea}>
          <PlaceMap places={pinned} onSelect={onSelectPlace} />
          {loading && places.length === 0 ? (
            <View style={styles.loadingOverlay}>
              <ActivityIndicator color={colors.accent} />
            </View>
          ) : null}
          {!loading && places.length === 0 ? (
            <View style={styles.emptyOverlay}>
              <EmptyState
                icon="map-outline"
                title="아직 저장한 곳이 없어요"
                body="인스타·유튜브·블로그·지도에서 공유하기 → 핀맵을 누르면 1초 만에 지도에 핀이 꽂혀요."
                actionLabel="공유해서 저장해 보기"
                onAction={onOpenShare}
              />
            </View>
          ) : null}
          {unpinned.length > 0 ? (
            <View style={styles.unpinnedBadge}>
              <Ionicons name="location-outline" size={12} color={colors.inkSoft} />
              <Text style={styles.unpinnedText}>위치 미지정 {unpinned.length}곳</Text>
            </View>
          ) : null}
        </View>
      ) : (
        <FlatList
          data={places}
          keyExtractor={(item) => item.id}
          contentContainerStyle={[styles.listContent, { paddingBottom: insets.bottom + 96 }]}
          renderItem={({ item }) => <PlaceCard place={item} onPress={() => onSelectPlace(item)} />}
          ItemSeparatorComponent={() => <View style={{ height: spacing.md }} />}
          refreshControl={<RefreshControl refreshing={loading} onRefresh={reload} tintColor={colors.accent} />}
          ListEmptyComponent={
            loading ? undefined : (
              <EmptyState
                icon="list-outline"
                title="조건에 맞는 장소가 없어요"
                body="필터를 풀거나 인스타·유튜브·블로그·지도 링크를 새로 공유해 보세요."
                actionLabel="공유해서 저장해 보기"
                onAction={onOpenShare}
              />
            )
          }
          ListFooterComponent={
            unpinned.length > 0 && places.length > 0 ? (
              <Text style={styles.footerNote}>
                좌표가 없는 {unpinned.length}곳은 지도 대신 이 목록에만 보여요.
              </Text>
            ) : undefined
          }
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  header: { paddingHorizontal: spacing.lg, paddingBottom: spacing.sm, gap: spacing.md },
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  brand: { ...typography.display, color: colors.ink },
  brandSub: { ...typography.small, color: colors.inkSoft },
  headerButtons: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  shareMapButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shareButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bellDot: {
    position: 'absolute',
    top: 8,
    right: 9,
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: colors.accent,
    borderWidth: 1,
    borderColor: colors.surface,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: 9,
  },
  searchInput: { flex: 1, fontSize: 14, color: colors.ink, padding: 0 },
  segment: {
    flexDirection: 'row',
    backgroundColor: colors.surfaceMuted,
    borderRadius: radius.pill,
    padding: 3,
    gap: 2,
  },
  segmentItem: { flex: 1, alignItems: 'center', paddingVertical: 7, borderRadius: radius.pill },
  segmentItemOn: { backgroundColor: colors.surface },
  segmentText: { ...typography.small, color: colors.inkSoft, fontWeight: '600' },
  segmentTextOn: { color: colors.ink },
  chipRow: { gap: 6, paddingRight: spacing.lg },
  chip: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
  },
  chipOn: { backgroundColor: colors.accentSoft, borderColor: colors.accent },
  chipText: { ...typography.micro, color: colors.inkSoft, fontSize: 12 },
  chipTextOn: { color: colors.accentDark },
  mapArea: { flex: 1, margin: spacing.lg, marginTop: spacing.sm },
  loadingOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(247, 245, 242, 0.92)',
    borderRadius: radius.lg,
  },
  unpinnedBadge: {
    position: 'absolute',
    bottom: spacing.md,
    left: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.surface,
    borderRadius: radius.pill,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderWidth: 1,
    borderColor: colors.line,
  },
  unpinnedText: { ...typography.micro, color: colors.inkSoft },
  listContent: { padding: spacing.lg, paddingTop: spacing.sm },
  footerNote: { ...typography.micro, color: colors.inkFaint, marginTop: spacing.lg, textAlign: 'center', fontWeight: '400' },
  errorBanner: {
    marginHorizontal: spacing.lg,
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
  retryText: { ...typography.micro, color: colors.danger, textDecorationLine: 'underline' },
});
