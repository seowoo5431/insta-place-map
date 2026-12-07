import {  useCallback, useEffect, useState, useMemo } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { AppText as Text } from '../components/AppText';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';

import type { ApiClient } from '../api/client';
import { toUserMessage } from '../api/client';
import type { DiscoverFeedResponse, DiscoveryPlace, Place } from '../api/types';
import { ErrorNotice } from '../components/ErrorNotice';
import { PressableScale } from '../components/PressableScale';
import { hapticLight } from '../services/haptics';
import { radius, spacing, surfaces, typography } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';

export function ExploreBack({ onPress, label = '둘러보기로 돌아가기' }: { onPress: () => void; label?: string }) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <PressableScale accessibilityRole="button" accessibilityLabel={label} style={styles.back} onPress={onPress}>
      <Ionicons name="chevron-back" size={22} color={colors.ink} />
    </PressableScale>
  );
}

export interface ExploreScreenProps {
  api: ApiClient;
  revision: number;
  onClose: () => void;
  onNearby: () => void;
  onRankings: () => void;
  onRecommendations: () => void;
  /** AI 코스 추천을 바로 연다(#54). */
  onOpenCourse: () => void;
  /** 계절·큐레이션 테마 지도(#29). */
  onOpenTheme: (themeId: string) => void;
  /** 친구가 공개한 지도 열기(#25). */
  onOpenCollection: (slug: string) => void;
  /** 내 지도 장소 상세. */
  onSelectPlace: (place: Place) => void;
  /** 담기·안내 한 줄. */
  onToast?: (message: string) => void;
  /** 랭킹 1탭 담기 뒤 목록 새로 고침. */
  onSaved?: () => void;
}

/**
 * 둘러보기 피드(#50) — 메뉴 3줄 대신 **콘텐츠가 흐르는 화면**.
 *
 * 위에서부터: AI 코스(가장 큰 입구, #54) → 이번 달 테마(#29) → 친구 지도(#25) →
 * 또 갈래요 취향(#57) → 요즘 많이 담긴 곳·새로 담긴 곳·이 근처(#48) → 기존 세 입구.
 * 서버 `GET /api/discover` 한 번으로 필요한 묶음을 받는다(콜드스타트에 여러 번 부르지 않는다).
 */
export function ExploreScreen({
  api,
  revision,
  onClose,
  onNearby,
  onRankings,
  onRecommendations,
  onOpenCourse,
  onOpenTheme,
  onOpenCollection,
  onSelectPlace,
  onToast,
  onSaved,
}: ExploreScreenProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { top } = useSafeAreaInsets();
  const [feed, setFeed] = useState<DiscoverFeedResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const result = await api.discover({ limit: 6 });
      setFeed(result);
      setError(null);
    } catch (err) {
      setError(toUserMessage(err));
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load, revision]);

  const save = useCallback(
    async (item: DiscoveryPlace) => {
      const key = item.key ?? item.canonical_place_key;
      if (!key) {
        onToast?.('이곳은 앱에서 저장할 수 없어요.');
        return;
      }
      setSaving(item.id);
      try {
        const result = await api.saveFromRanking(key);
        hapticLight('success');
        onToast?.(result.created ? `${item.name}을 내 지도에 담았어요` : '이미 내 지도에 있어요');
        onSaved?.();
      } catch (err) {
        onToast?.(toUserMessage(err));
      } finally {
        setSaving(null);
      }
    },
    [api, onSaved, onToast],
  );

  const quickRows = [
    { label: '내 주변', detail: '가까운 맛집·카페와 행사', icon: 'location-outline', open: onNearby },
    { label: '핫플', detail: '요즘 많이 저장하는 장소', icon: 'flame-outline', open: onRankings },
    { label: '추천', detail: '오늘 기분에 맞는 장소', icon: 'sparkles-outline', open: onRecommendations },
  ] as const;

  const renderDiscovery = (items: DiscoveryPlace[], empty?: string) => {
    if (!items.length) return empty ? <Text style={styles.emptyLine}>{empty}</Text> : null;
    return (
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.horizontal}>
        {items.map((item) => (
          <View key={`${item.source}:${item.id}`} style={styles.placeCard}>
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel={`${item.name} ${item.already_saved ? '열기' : '담기'}`}
              onPress={() => {
                // 이미 담긴 곳은 담기를 다시 부르지 않고 내 장소 상세로 연다(2차 점검 F6).
                if (item.already_saved && item.my_place_id) {
                  onSelectPlace({ ...item, id: item.my_place_id } as Place);
                  return;
                }
                if (item.source === 'saved' && item.id) {
                  onSelectPlace(item);
                  return;
                }
                void save(item);
              }}
              style={styles.placeCardBody}
            >
              <Text style={styles.placeName} numberOfLines={1}>{item.name}</Text>
              <Text style={styles.placeMeta} numberOfLines={1}>{[item.region, item.category].filter(Boolean).join(' · ')}</Text>
              <Text style={styles.placeReason} numberOfLines={2}>{item.reason}</Text>
            </PressableScale>
            {item.already_saved ? (
              <Text style={styles.savedMark}>담김</Text>
            ) : (
              <PressableScale
                accessibilityRole="button"
                accessibilityLabel={`${item.name} 담기`}
                accessibilityState={{ disabled: saving === item.id }}
                disabled={saving === item.id}
                onPress={() => void save(item)}
                style={styles.miniSave}
              >
                {saving === item.id ? <ActivityIndicator size="small" color={colors.onPrimary} /> : <Ionicons name="add" size={16} color={colors.onPrimary} />}
              </PressableScale>
            )}
          </View>
        ))}
      </ScrollView>
    );
  };

  const themes = feed?.themes ?? [];
  const friends = feed?.friends ?? [];
  const taste = feed?.taste ?? [];

  return (
    <View style={[styles.screen, { paddingTop: top }]}>
      <View style={styles.header}>
        <ExploreBack onPress={onClose} label="지도로 돌아가기" />
        <View style={styles.headerText}>
          <Text accessibilityRole="header" style={styles.title} kind="display">둘러보기</Text>
          <Text style={styles.subtitle}>오늘 어디 갈까요?</Text>
        </View>
          {/* 오른쪽 빈 자리는 제목을 가운데 두기 위한 것이므로 버튼처럼 보이지 않게 투명하게 둔다. */}
          <View style={styles.spacer} />
      </View>

      {error ? <View style={styles.errorWrap}><ErrorNotice message={error} onRetry={() => void load()} /></View> : null}

      <ScrollView
        contentContainerStyle={styles.content}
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
        {/* #54: AI 코스를 첫 화면의 가장 큰 입구로. */}
        <PressableScale accessibilityRole="button" accessibilityLabel="AI 코스 추천 열기" onPress={onOpenCourse} style={styles.courseCard}>
          <View style={styles.courseMark}><Ionicons name="sparkles" size={20} color={colors.coralDark} /></View>
          <View style={styles.courseText}>
            <Text style={styles.courseTitle}>AI 코스 추천</Text>
            <Text style={styles.courseDetail}>“성수에서 3시간 데이트” 한 줄이면 코스 2~3개</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.coralDark} />
        </PressableScale>

        {loading && !feed ? (
          <View style={styles.loading}><ActivityIndicator color={colors.accent} /></View>
        ) : null}

        {themes.length ? (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>이번 달 테마</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.horizontal}>
              {themes.map((theme) => (
                <PressableScale
                  key={theme.id}
                  accessibilityRole="button"
                  accessibilityLabel={`${theme.title} 테마 열기`}
                  onPress={() => onOpenTheme(theme.id)}
                  style={[styles.themeCard, theme.seasonal ? styles.themeCardOn : null]}
                >
                  <Text style={styles.themeEmoji} allowFontScaling={false}>{theme.emoji}</Text>
                  <Text style={styles.themeTitle}>{theme.title}</Text>
                  <Text style={styles.themeSub} numberOfLines={2}>{theme.subtitle}</Text>
                </PressableScale>
              ))}
            </ScrollView>
          </View>
        ) : null}

        {friends.length ? (
          <View style={styles.section}>
            <View style={styles.sectionHead}>
              <Text style={styles.sectionTitle}>친구 지도</Text>
              <Text style={styles.sectionCount}>{feed?.friend_count ?? friends.length}명</Text>
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.horizontal}>
              {friends.map((friend) => (
                <PressableScale
                  key={friend.slug}
                  accessibilityRole="button"
                  accessibilityLabel={`${friend.title} 열기`}
                  onPress={() => onOpenCollection(friend.slug)}
                  style={styles.friendCard}
                >
                  <Text style={styles.friendOwner} numberOfLines={1}>{friend.owner_name ?? '친구'}의 지도</Text>
                  <Text style={styles.friendTitle} numberOfLines={2}>{friend.title}</Text>
                  <Text style={styles.friendMeta}>{friend.place_count}곳</Text>
                </PressableScale>
              ))}
            </ScrollView>
          </View>
        ) : (
          <PressableScale accessibilityRole="button" accessibilityLabel="친구 지도 안내" onPress={onRankings} style={styles.friendHint}>
            <Ionicons name="people-outline" size={17} color={colors.inkSoft} />
            <Text style={styles.friendHintText}>공유 링크를 연 사람을 따라가면 친구 지도가 여기 모여요.</Text>
          </PressableScale>
        )}

        {taste.length ? (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>또 갈래요 취향</Text>
            <View style={styles.tasteList}>
              {taste.slice(0, 3).map((item) => (
                <PressableScale
                  key={item.place.id}
                  accessibilityRole="button"
                  accessibilityLabel={`${item.place.name} 열기`}
                  onPress={() => onSelectPlace(item.place)}
                  style={styles.tasteRow}
                >
                  <View style={styles.tasteMark}><Ionicons name="heart" size={13} color={colors.coralDark} /></View>
                  <View style={styles.tasteText}>
                    <Text style={styles.placeName} numberOfLines={1}>{item.place.name}</Text>
                    <Text style={styles.tasteReason} numberOfLines={1}>{item.reason}</Text>
                  </View>
                  <Ionicons name="chevron-forward" size={15} color={colors.inkFaint} />
                </PressableScale>
              ))}
            </View>
          </View>
        ) : null}

        <View style={styles.section}>
          <View style={styles.sectionHead}>
            <Text style={styles.sectionTitle}>요즘 많이 담긴 곳</Text>
            <PressableScale accessibilityRole="button" accessibilityLabel="핫플 전체 보기" onPress={onRankings}>
              <Text style={styles.sectionLink}>전체</Text>
            </PressableScale>
          </View>
          {renderDiscovery(feed?.hot ?? [], loading && !feed ? undefined : '아직 순위가 쌓이는 중이에요.')}
        </View>

        {feed?.nearby?.length ? (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>이 근처에서 담긴 곳</Text>
            {renderDiscovery(feed.nearby)}
          </View>
        ) : null}

        {feed?.new?.length ? (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>새로 담긴 곳</Text>
            {renderDiscovery(feed.new)}
          </View>
        ) : null}

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>더 찾아보기</Text>
          {quickRows.map(({ label, detail, icon, open }) => (
            <PressableScale key={label} accessibilityRole="button" accessibilityLabel={label} accessibilityHint={detail} onPress={open} style={styles.row}>
              <View style={styles.mark}><Ionicons name={icon} size={20} color={colors.accentDark} /></View>
              <View style={styles.rowText}>
                <Text style={styles.rowLabel}>{label}</Text>
                <Text style={styles.rowDetail}>{detail}</Text>
              </View>
              <Ionicons name="chevron-forward" size={17} color={colors.inkFaint} />
            </PressableScale>
          ))}
        </View>
      </ScrollView>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.screen, marginBottom: spacing.sm },
  headerText: { flex: 1, alignItems: 'center', gap: 1 },
  back: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.card },
  // 빈 헤더 자리: 배경·테두리 없이 폭만 맞춘다(눌리지 않는 원형 버튼처럼 보이던 문제).
  spacer: { width: 44, height: 44 },
  title: { ...typography.title, color: colors.ink },
  subtitle: { ...typography.micro, color: colors.inkSoft, fontWeight: '500' },
  errorWrap: { paddingHorizontal: spacing.screen },
  content: { gap: spacing.lg, paddingHorizontal: spacing.screen, paddingTop: spacing.xs, paddingBottom: spacing.xxl },
  loading: { paddingVertical: spacing.lg, alignItems: 'center' },
  courseCard: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.md,
    backgroundColor: colors.coralSoft, borderRadius: radius.lg, padding: spacing.lg,
    borderWidth: StyleSheet.hairlineWidth, borderColor: colors.coral,
  },
  courseMark: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface },
  courseText: { flex: 1, gap: 2 },
  courseTitle: { ...typography.subtitle, color: colors.coralDark },
  courseDetail: { ...typography.micro, color: colors.inkSoft, fontWeight: '500' },
  section: { gap: spacing.sm },
  sectionHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  sectionTitle: { ...typography.subtitle, color: colors.ink },
  sectionCount: { ...typography.micro, color: colors.inkSoft, fontWeight: '600' },
  sectionLink: { ...typography.micro, color: colors.accentDark, fontWeight: '800' },
  horizontal: { gap: spacing.sm, paddingRight: spacing.screen },
  themeCard: {
    width: 150, minHeight: 108, padding: spacing.md, gap: 4, ...surfaces.raised,
  },
  themeCardOn: { backgroundColor: colors.peanutSoft, borderColor: colors.peanut },
  themeEmoji: { fontSize: 22 },
  themeTitle: { ...typography.small, color: colors.ink, fontWeight: '800' },
  themeSub: { ...typography.micro, color: colors.inkSoft, fontWeight: '500' },
  friendCard: {
    width: 190, borderRadius: radius.lg, padding: spacing.md, gap: 3,
    backgroundColor: colors.mintSoft,
  },
  friendOwner: { ...typography.micro, color: colors.mintDeep, fontWeight: '800' },
  friendTitle: { ...typography.small, color: colors.ink, fontWeight: '700' },
  friendMeta: { ...typography.micro, color: colors.inkSoft, fontWeight: '500' },
  friendHint: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, padding: spacing.md, ...surfaces.raised },
  friendHintText: { ...typography.micro, color: colors.inkSoft, fontWeight: '500', flex: 1 },
  tasteList: { gap: spacing.xs },
  tasteRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, padding: spacing.md, ...surfaces.raised },
  tasteMark: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.coralSoft },
  tasteText: { flex: 1, gap: 1 },
  tasteReason: { ...typography.micro, color: colors.coralDark, fontWeight: '600' },
  placeCard: {
    width: 160, padding: spacing.md, gap: 4, ...surfaces.raised,
  },
  // 오른쪽 위 담기(+) 버튼(26px) 아래로 이름이 들어가지 않게 오른쪽 여백을 둔다.
  placeCardBody: { gap: 2, paddingRight: 34 },
  placeName: { ...typography.small, color: colors.ink, fontWeight: '800' },
  placeMeta: { ...typography.micro, color: colors.inkSoft, fontWeight: '500' },
  placeReason: { ...typography.micro, color: colors.coralDark, fontWeight: '600', marginTop: 2 },
  savedMark: { ...typography.micro, color: colors.inkFaint, fontWeight: '700' },
  miniSave: {
    position: 'absolute', right: spacing.sm, top: spacing.sm,
    width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center',
    backgroundColor: colors.accent,
  },
  emptyLine: { ...typography.micro, color: colors.inkFaint, fontWeight: '500' },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.lg, marginTop: spacing.xs, ...surfaces.raised },
  mark: { width: 40, height: 40, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.peanutSoft },
  rowText: { flex: 1, gap: 2 },
  rowLabel: { ...typography.subtitle, color: colors.ink },
  rowDetail: { ...typography.small, color: colors.inkSoft },
});
