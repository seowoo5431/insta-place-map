import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  LayoutAnimation,
  Linking,
  PanResponder,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  UIManager,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';

import { toUserMessage, type ApiClient } from '../api/client';
import type { Category, MapFolder, MapFolderItem, MetaResponse, Place, PlaceStatus } from '../api/types';
import { categoryIcon, PlaceCard } from '../components/PlaceCard';
import { PlaceMap } from '../components/PlaceMap';
import { PeanutCharacter } from '../components/PeanutCharacter';
import { PressableScale } from '../components/PressableScale';
import { FadeView } from '../components/FadeView';
import { Stagger } from '../components/Stagger';
import { usePlaces } from '../hooks/usePlaces';
import { useMotionPreference } from '../hooks/useMotionPreference';
import { useAndroidBack } from '../hooks/useAndroidBack';
import { characterSize, colors, radius, shadow, spacing, touchSize, typography } from '../theme';
import { openRouteLink, routeLinksFor } from '../utils/mapLinks';
import { cardMemo, photoUri, primaryPhoto } from '../utils/photos';
import { SORT_LABELS, distanceBadge, mapCenter, sortByDistance, type LatLng, type PlaceSort } from '../utils/nearSort';
import {
  SHEET_SWIPE_THRESHOLD,
  mapControlsBottom,
  nextSheetForSwipe,
  nextSheetForTap,
  sheetIsMinimal,
  sheetShowsList,
  sheetShowsPreview,
  sheetToggleLabel,
  type SheetMode,
} from '../utils/homeSheet';
import { getCurrentLocation } from '../services/currentLocation';
import { hapticLight } from '../services/haptics';

export interface HomeScreenProps {
  api: ApiClient;
  meta: MetaResponse | null;
  revision: number;
  onSelectPlace: (place: Place) => void;
  /** 공유 시트로 장소 저장(기존 흐름). */
  onOpenShare: () => void;
  onPasteLink?: () => void;
  /** 내 지도 공유하기(issue #11). */
  onShareMap: () => void;
  onOpenFolders: () => void;
  /** 근처 알림 설정(issue #12). */
  onOpenReminders: () => void;
  /** 저장한 곳 2곳 이상으로 동선 짜기(핀맵 보완). */
  onOpenRoute: () => void;
  /** 계정 관리·로그아웃·계정 삭제(issue #4). */
  onOpenAccount: () => void;
  /** 사용법(3컷 온보딩) 다시 보기. */
  onOpenGuide: () => void;
  /** 캡처(스크린샷) 여러 장을 한 번에 담기(Central Save + 피드맵). */
  onOpenCapture: () => void;
  /** 근처 알림이 켜져 있으면 종 아이콘에 점을 표시한다. */
  remindersEnabled?: boolean;
  /** 파티·모임(초대 코드로 같이 고르기). */
  onOpenParty?: () => void;
  onOpenAnalysisInbox?: () => void;
  analysisResultCount?: number;
  focusPlaceId?: string | null;
  onFocusHandled?: () => void;
}

// 땅콩이 건네는 짧은 팁. 누를 때마다 다음 말로 바뀐다(장소가 있을 때 늘 곁에 있다).
const PEANUT_TIPS = [
  '오늘 1곳 더 담아볼까요?',
  '동선 짜기로 코스도 한 번에!',
  '방문한 곳은 체크해 보세요 🥜',
];

/** 지도 화면의 필터 칩: 전체 · 가고 싶은 곳 · 다녀온 곳 · 6종 카테고리. */
const CATEGORY_FILTERS: { key: Category; label: string }[] = [
  { key: '맛집', label: '맛집' },
  { key: '카페', label: '카페' },
  { key: '술집', label: '술집' },
  { key: '쇼핑', label: '쇼핑' },
  { key: '숙소', label: '숙소' },
];

export function HomeScreen({
  api,
  meta,
  revision,
  onSelectPlace,
  onOpenShare,
  onPasteLink,
  onShareMap,
  onOpenFolders,
  onOpenReminders,
  onOpenRoute,
  onOpenAccount,
  onOpenGuide,
  onOpenCapture,
  onOpenParty,
  onOpenAnalysisInbox,
  analysisResultCount = 0,
  focusPlaceId = null,
  onFocusHandled,
  remindersEnabled = false,
}: HomeScreenProps) {
  const insets = useSafeAreaInsets();
  // 빈 화면의 캐릭터도 기기 설정·앱 토글에 맞춰 살아 움직인다.
  const motion = useMotionPreference();

  // 안드로이드에서도 시트 펼치기 같은 레이아웃 변화를 부드럽게 잇는다(지원되는 빌드에서만).
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const manager = UIManager as unknown as { setLayoutAnimationEnabledExperimental?: (enabled: boolean) => void };
    manager.setLayoutAnimationEnabledExperimental?.(true);
  }, []);
  const [status, setStatus] = useState<PlaceStatus | null>(null);
  const [category, setCategory] = useState<Category | null>(null);
  // 자유 태그 칩: 누르면 그 태그로 바로 필터(통합 검색과 같은 목록에서 찾는다).
  const [tag, setTag] = useState<string | null>(null);
  // 정렬: 최신순 | 가까운 순(피드맵). 가까운 순은 현재 위치, 없으면 지도 중심 좌표를 쓴다.
  const [sort, setSort] = useState<PlaceSort>('recent');
  const [origin, setOrigin] = useState<LatLng | null>(null);
  const [locating, setLocating] = useState(false);
  const [locationNote, setLocationNote] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState<'map' | 'list'>('map');
  const [sheet, setSheet] = useState<SheetMode>('peek');
  // 드래그 콜백은 오래 살아 있으므로 최신 단계를 ref로도 들고 있는다.
  const sheetRef = useRef<SheetMode>('peek');
  const [moreOpen, setMoreOpen] = useState(false);
  // 지도에서 고른 핀의 미리보기 카드(핀맵 스타일).
  const [preview, setPreview] = useState<Place | null>(null);
  // 시트 안의 미니 땅콩: 누르면 살짝 튀며 팁을 건넨다(2.4초 뒤 사라진다).
  const [tipIndex, setTipIndex] = useState(0);
  const [tipVisible, setTipVisible] = useState(false);
  const tipTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showTip = useCallback(() => {
    setTipIndex((value) => value + 1);
    setTipVisible(true);
    if (tipTimer.current) clearTimeout(tipTimer.current);
    tipTimer.current = setTimeout(() => setTipVisible(false), 2400);
  }, []);

  useEffect(
    () => () => {
      if (tipTimer.current) clearTimeout(tipTimer.current);
    },
    [],
  );

  const tip = PEANUT_TIPS[tipIndex % PEANUT_TIPS.length];

  const [folderId, setFolderId] = useState<string | null>(null);
  const [folders, setFolders] = useState<MapFolder<MapFolderItem>[]>([]);
  const [folder, setFolder] = useState<MapFolder | null>(null);
  const [folderError, setFolderError] = useState<string | null>(null);
  const [folderLoading, setFolderLoading] = useState(false);
  const [folderRetry, setFolderRetry] = useState(0);

  useEffect(() => {
    let active = true;
    void api.listFolders().then(({ items }) => {
      if (!active) return;
      setFolders(items);
      setFolderId((current) => items.some((item) => item.id === current) ? current : null);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [api, revision]);

  useEffect(() => {
    if (!folderId) return;
    let active = true;
    setFolderLoading(true);
    setFolderError(null);
    void api.getFolder(folderId).then((result) => {
      if (active) setFolder(result);
    }).catch((error: unknown) => {
      if (active) setFolderError(toUserMessage(error));
    }).finally(() => {
      if (active) setFolderLoading(false);
    });
    return () => { active = false; };
  }, [api, folderId, folderRetry, revision]);

  const filter = useMemo(
    () => ({ tag, status, category, q: query, sort, origin }),
    [tag, status, category, query, sort, origin],
  );
  const { places: fetched, loading: placesLoading, error: placesError, reload: reloadPlaces } = usePlaces(api, filter, revision);

  const loading = folderId ? folderLoading : placesLoading;
  const error = folderId ? folderError : placesError;
  const reload = folderId ? () => setFolderRetry((value) => value + 1) : reloadPlaces;

  // 폴더 상세는 홈 기본 목록의 200곳 밖에 있는 장소도 가져온다.
  const places = useMemo(() => {
    const search = query.trim().toLowerCase();
    const members = folder && folder.id === folderId ? folder.items : [];
    const shown = folderId ? members.filter((place) =>
      !search || [place.name, place.address, place.region, place.note, ...place.tags]
        .some((value) => value?.toLowerCase().includes(search))
    ) : fetched;
    return sort === 'near' ? sortByDistance(shown, origin ?? mapCenter(shown)) : shown;
  }, [fetched, folder, folderId, origin, query, sort]);

  // 상세에서 장소를 지우면 목록에서 사라진다. 남아 있던 미리보기 카드도 함께 닫아
  // 이미 없는 장소를 "상세"로 열지 않게 한다(수정한 별점·메모는 새 값으로 맞춘다).
  useEffect(() => {
    setPreview((current) => {
      if (!current) return current;
      const fresh = places.find((place) => place.id === current.id);
      return fresh ?? null;
    });
  }, [places]);

  // 태그 칩: 지금 목록에서 많이 쓴 태그를 최대 10개 + 지금 고른 태그.
  const tagChips = useMemo(() => {
    const counts = new Map<string, number>();
    for (const place of fetched) {
      for (const item of place.tags ?? []) counts.set(item, (counts.get(item) ?? 0) + 1);
    }
    const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([name]) => name);
    if (tag && !ranked.includes(tag)) ranked.unshift(tag);
    return ranked.slice(0, 10);
  }, [fetched, tag]);

  const toggleSort = useCallback(async () => {
    if (sort === 'near') {
      setSort('recent');
      return;
    }
    setSort('near');
    if (origin || locating) return;
    setLocating(true);
    const result = await getCurrentLocation();
    setLocating(false);
    if (result.location) {
      setOrigin(result.location);
      setLocationNote(null);
    } else {
      setLocationNote(
        result.permission === 'denied'
          ? '위치를 허용하지 않아 지도 중심으로 가까운 순을 보여 드려요.'
          : '현재 위치를 받지 못해 지도 중심으로 가까운 순을 보여 드려요.',
      );
    }
  }, [locating, origin, sort]);

  const pinned = places.filter((place) => place.has_coords);
  const unpinned = places.filter((place) => !place.has_coords);
  const total = meta?.stats.total ?? places.length;
  const expanded = mode === 'list' || sheetShowsList(sheet);
  const minimal = mode === 'map' && sheetIsMinimal(sheet);

  /**
   * 안드로이드 뒤로가기: 앱을 끄기 전에 홈 안에서 열린 것부터 닫는다.
   * `false`를 돌려주면 App 의 핸들러가 이어받아 앱을 나간다.
   */
  useAndroidBack(() => {
    if (moreOpen) {
      setMoreOpen(false);
      return true;
    }
    if (preview) {
      setPreview(null);
      return true;
    }
    if (mode === 'map' && sheet !== 'min') {
      sheetRef.current = 'min';
      setSheet('min');
      return true;
    }
    return false;
  });

  const statusChips: { key: PlaceStatus | null; label: string }[] = [
    { key: null, label: '전체' },
    { key: 'before', label: '가고 싶은' },
    { key: 'visited', label: '다녀온' },
  ];

  const chips = [
    ...statusChips.map((chip) => ({
      key: `status:${chip.key ?? 'all'}`,
      label: chip.label,
      on: status === chip.key && !category && !folderId,
      apply: () => {
        setFolderId(null);
        setCategory(null);
        setTag(null);
        setStatus(chip.key);
      },
    })),
    ...CATEGORY_FILTERS.map((item) => ({
      key: `category:${item.key}`,
      label: item.label,
      on: category === item.key,
      apply: () => {
        setFolderId(null);
        setStatus(null);
        setTag(null);
        setCategory(category === item.key ? null : item.key);
      },
    })),
    ...folders.slice(0, 8).map((item) => ({
      key: `folder:${item.id}`,
      label: `📁 ${item.emoji ?? ''}${item.title}`,
      on: folderId === item.id,
      apply: () => {
        setStatus(null);
        setCategory(null);
        setTag(null);
        setFolderId(folderId === item.id ? null : item.id);
      },
    })),
  ];

  /** 목록 펼치기·접기처럼 영역 높이가 바뀔 때 부드럽게 잇는다(동작 줄이기면 즉시). */
  const animateLayout = useCallback(() => {
    if (motion.animated) LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
  }, [motion.animated]);

  /** 시트 단계를 바꾼다(같은 단계면 아무 일도 없다). */
  const changeSheet = useCallback(
    (next: SheetMode) => {
      if (next === sheetRef.current) return;
      hapticLight('select');
      animateLayout();
      sheetRef.current = next;
      setSheet(next);
    },
    [animateLayout],
  );

  const handledFocus = useRef<string | null>(null);
  useEffect(() => {
    if (!focusPlaceId) return;
    setStatus(null); setCategory(null); setTag(null); setQuery(''); setFolderId(null); setMode('map');
  }, [focusPlaceId]);
  useEffect(() => {
    if (!focusPlaceId || handledFocus.current === focusPlaceId) return;
    const place = places.find((item) => item.id === focusPlaceId);
    if (!place) return;
    handledFocus.current = focusPlaceId;
    setPreview(place); changeSheet('peek'); onFocusHandled?.();
  }, [changeSheet, focusPlaceId, onFocusHandled, places]);

  /** 손잡이·헤더 탭: open → peek → min → peek … 로 접고 편다. */
  const toggleSheet = useCallback(() => {
    changeSheet(nextSheetForTap(sheetRef.current));
  }, [changeSheet]);

  /**
   * 손가락 드래그: 아래로 밀면 open → peek → min, 위로 밀면 min → peek → open.
   * 28px보다 작은 움직임은 탭으로 보고 상태를 바꾸지 않는다(드래그와 탭이 싸우지 않게).
   */
  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_event, gesture) =>
          Math.abs(gesture.dy) > 6 && Math.abs(gesture.dy) > Math.abs(gesture.dx),
        onPanResponderRelease: (_event, gesture) => {
          const next = nextSheetForSwipe(sheetRef.current, gesture.dy, SHEET_SWIPE_THRESHOLD);
          if (next !== sheetRef.current) changeSheet(next);
        },
        onPanResponderTerminate: () => undefined,
      }),
    [changeSheet],
  );

  /** 부차 기능은 접어 둔다 — 홈에는 주 행동 하나만 보이게. */
  const secondaryActions = [
    {
      key: 'route',
      icon: 'git-branch-outline' as const,
      label: '동선 짜기',
      onPress: onOpenRoute,
    },
    {
      key: 'reminders',
      icon: 'notifications-outline' as const,
      label: '알림',
      onPress: onOpenReminders,
    },
    { key: 'capture', icon: 'images-outline' as const, label: '캡처로 담기', onPress: onOpenCapture },
    { key: 'folders', icon: 'folder-open-outline' as const, label: '폴더', onPress: onOpenFolders },
    { key: 'guide', icon: 'help-circle-outline' as const, label: '사용법', onPress: onOpenGuide },
    { key: 'account', icon: 'person-outline' as const, label: '계정', onPress: onOpenAccount },
    { key: 'reload', icon: 'refresh-outline' as const, label: '새로고침', onPress: reload },
  ];

  return (
    <View style={styles.screen}>
      <PlaceMap
        places={mode === 'map' ? pinned : places}
        selectedId={preview?.id ?? null}
        photoBaseUrl={api.baseUrl}
        autoFitKey={`${status ?? 'all'}:${category ?? 'all'}:${tag ?? ''}:${folder?.id === folderId ? folderId : ''}`}
        onSelect={(place) => {
          setPreview(place);
          changeSheet('peek');
        }}
        controlsBottom={mapControlsBottom(sheet, insets.bottom)}
        onPressBackground={() => {
          // 지도 빈 곳 탭: 떠 있던 핀 미리보기 카드를 먼저 닫고, 없으면 시트를 접는다.
          if (preview) {
            setPreview(null);
            return;
          }
          if (mode === 'map' && sheet !== 'min') changeSheet('min');
        }}
      />

      {/* 지도 위: 검색 알약 + 조용한 필터 한 줄. 그 밖의 버튼은 접었다. */}
      <View style={[styles.topLayer, { paddingTop: insets.top + spacing.sm }]} pointerEvents="box-none">
        <View style={styles.searchPill}>
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel="땅콩이 팁 보기"
            onPress={showTip}
            scaleTo={0.9}
            animated={motion.animated}
            style={styles.pillPeanut}
          >
            <PeanutCharacter state="idle" size={38} animated={motion.animated} />
          </PressableScale>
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
          {onOpenAnalysisInbox ? (
            <PressableScale accessibilityRole="button"
              accessibilityLabel={`분석 결과함, 확인할 결과 ${analysisResultCount}개`}
              onPress={onOpenAnalysisInbox} style={styles.pillIcon}>
              <Ionicons name="file-tray-full-outline" size={18} color={analysisResultCount ? colors.accentDark : colors.inkSoft} />
              <Text style={{ ...typography.micro, color: analysisResultCount ? colors.accentDark : colors.inkSoft }}>
                {analysisResultCount ? `결과 ${analysisResultCount > 9 ? '9+' : analysisResultCount}` : '결과함'}
              </Text>
            </PressableScale>
          ) : null}
          {query ? (
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel="검색어 지우기"
              onPress={() => setQuery('')}
              style={styles.pillIcon}
            >
              <Ionicons name="close" size={18} color={colors.inkSoft} />
            </PressableScale>
          ) : (
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel="내 땅콩 지도 공유하기"
              onPress={onShareMap}
              style={styles.pillIcon}
            >
              <Ionicons name="share-outline" size={19} color={colors.inkSoft} />
            </PressableScale>
          )}
        </View>

        {tipVisible ? (
          <FadeView replayKey={tipIndex} rise={4} style={styles.tipBubble} animated={motion.animated}>
            <Text style={styles.tipText}>{tip}</Text>
          </FadeView>
        ) : null}

        <ScrollView keyboardShouldPersistTaps="handled"
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chipRow}
          style={styles.chipScroll}
        >
          {chips.map((chip) => (
            <PressableScale
              key={chip.key}
              accessibilityRole="button"
              accessibilityState={{ selected: chip.on }}
              onPress={() => {
                hapticLight('select');
                chip.apply();
              }}
              hitSlop={{ top: 4, bottom: 4 }}
              style={[styles.chip, chip.on ? styles.chipOn : null]}
            >
              <Text style={[styles.chipText, chip.on ? styles.chipTextOn : null]}>{chip.label}</Text>
            </PressableScale>
          ))}
        </ScrollView>

        {onPasteLink ? (
          <PressableScale onPress={onPasteLink} accessibilityRole="button" accessibilityLabel="복사한 링크 붙여넣고 자동 분석"
            containerStyle={{ alignSelf: 'flex-end' }}
            style={{ height: 44, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, borderRadius: radius.pill, backgroundColor: colors.surface, ...shadow.card }}>
            <Ionicons name="clipboard-outline" size={17} color={colors.inkSoft} />
            <Text style={{ ...typography.small, color: colors.ink }}>링크 붙여넣기</Text>
          </PressableScale>
        ) : null}

        {/* 자유 태그 칩: 탭하면 그 태그로 바로 필터(한 번 더 누르면 해제). */}
        {tagChips.length > 0 ? (
          <ScrollView keyboardShouldPersistTaps="handled"
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.chipRow}
            style={styles.chipScroll}
          >
            {tagChips.map((item) => {
              const on = tag === item;
              return (
                <PressableScale
                  key={`tag:${item}`}
                  accessibilityRole="button"
                  accessibilityLabel={`${item} 태그로 찾기`}
                  accessibilityState={{ selected: on }}
                  onPress={() => {
                    hapticLight('select');
                    setFolderId(null);
                    setTag(on ? null : item);
                    setStatus(null);
                    setCategory(null);
                  }}
                  hitSlop={{ top: 4, bottom: 4 }}
                  style={[styles.tagChip, on ? styles.tagChipOn : null]}
                >
                  <Text style={[styles.tagChipText, on ? styles.tagChipTextOn : null]}>#{item}</Text>
                </PressableScale>
              );
            })}
          </ScrollView>
        ) : null}
      </View>

      {error ? (
        <FadeView style={[styles.errorBanner, { top: insets.top + 178 }]}>
          <Text style={styles.errorText} numberOfLines={2}>
            {error}
          </Text>
          <PressableScale accessibilityRole="button" onPress={reload} style={styles.retry}>
            <Text style={styles.retryText}>다시</Text>
          </PressableScale>
        </FadeView>
      ) : null}

      {/* 하단 시트: 3단계(min·peek·open). 드래그·탭·지도 빈 곳 탭으로 접고 편다. */}
      <View
        style={[
          styles.sheet,
          { paddingBottom: insets.bottom + spacing.sm },
          expanded ? styles.sheetOpen : null,
          minimal ? styles.sheetMin : null,
        ]}
      >
        <View {...panResponder.panHandlers}>
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel={sheetToggleLabel(sheet)}
            onPress={toggleSheet}
            hitSlop={{ top: 8, bottom: 8 }}
            style={styles.handleArea}
          >
            <View style={styles.handle} />
          </PressableScale>
        </View>

        {minimal ? (
          <View style={styles.minRow}>
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel={`저장 ${places.length}곳 미리보기 펼치기`}
              onPress={toggleSheet}
              style={styles.minCount}
            >
              <Text style={styles.sheetTitle}>저장 {places.length}</Text>
              <Ionicons name="chevron-up" size={16} color={colors.inkFaint} />
            </PressableScale>
            <PressableScale hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="땅콩 담기"
              onPress={onOpenShare}
              style={styles.minAdd}
            >
              <Ionicons name="add" size={16} color={colors.onPrimary} />
              <Text style={styles.minAddText}>담기</Text>
            </PressableScale>
          </View>
        ) : (
        <View style={styles.sheetHead} {...panResponder.panHandlers}>
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel={sheetToggleLabel(sheet)}
            onPress={toggleSheet}
            style={styles.sheetTitleWrap}
          >
            <Text style={styles.sheetTitle}>저장 {places.length}</Text>
            <Ionicons name={expanded ? 'chevron-down' : 'chevron-up'} size={16} color={colors.inkFaint} />
          </PressableScale>
          <View style={styles.headActions}>
            {onOpenParty ? (
              <PressableScale
                accessibilityRole="button"
                accessibilityLabel="파티·모임 열기"
                onPress={onOpenParty}
                style={styles.routePill}
              >
                <Ionicons name="people-outline" size={14} color={colors.ink} />
                <Text style={styles.routePillText}>파티</Text>
              </PressableScale>
            ) : null}
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel={`정렬: ${SORT_LABELS[sort]} (누르면 ${sort === 'near' ? '최신순' : '가까운 순'}으로)`}
              accessibilityState={{ selected: sort === 'near' }}
              onPress={() => void toggleSort()}
              style={[styles.sortPill, sort === 'near' ? styles.sortPillOn : null]}
            >
              <Ionicons
                name={sort === 'near' ? 'navigate' : 'time-outline'}
                size={13}
                color={sort === 'near' ? colors.peanutDeep : colors.inkSoft}
              />
              <Text style={[styles.sortPillText, sort === 'near' ? styles.sortPillTextOn : null]}>
                {locating ? '위치 확인 중' : SORT_LABELS[sort]}
              </Text>
            </PressableScale>
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel="저장한 곳으로 동선 짜기"
              onPress={onOpenRoute}
              style={styles.routePill}
            >
              <Ionicons name="git-branch-outline" size={14} color={colors.ink} />
              <Text style={styles.routePillText}>동선</Text>
            </PressableScale>
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel={mode === 'list' ? '지도로 보기' : '목록으로 보기'}
              onPress={() => {
                hapticLight('select');
                animateLayout();
                setMode(mode === 'list' ? 'map' : 'list');
              }}
              style={styles.iconButton}
            >
              <Ionicons name={mode === 'list' ? 'map-outline' : 'list-outline'} size={19} color={colors.inkSoft} />
            </PressableScale>
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel={moreOpen ? '더보기 접기' : '더보기'}
              accessibilityState={{ expanded: moreOpen }}
              onPress={() => {
                hapticLight('tap');
                animateLayout();
                setMoreOpen((open) => !open);
              }}
              style={[styles.iconButton, moreOpen ? styles.iconButtonOn : null]}
            >
              <Ionicons name={moreOpen ? 'close' : 'ellipsis-horizontal'} size={19} color={colors.inkSoft} />
            </PressableScale>
          </View>
        </View>
        )}

        {sort === 'near' && locationNote ? (
          <Text style={styles.locationNote}>{locationNote}</Text>
        ) : null}
        {tag ? (
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel={`${tag} 태그 필터 해제`}
            onPress={() => setTag(null)}
            style={styles.activeTagRow}
          >
            <Text style={styles.activeTagText}>#{tag} 태그로 찾는 중</Text>
            <Ionicons name="close" size={12} color={colors.inkSoft} />
          </PressableScale>
        ) : null}

        {moreOpen ? (
          <FadeView style={styles.moreRow} rise={4}>
            {secondaryActions.map((action) => (
              <PressableScale hitSlop={8}
                key={action.key}
                accessibilityRole="button"
                accessibilityLabel={action.label}
                onPress={() => {
                  setMoreOpen(false);
                  action.onPress();
                }}
                style={styles.moreButton}
              >
                <Ionicons name={action.icon} size={16} color={colors.inkSoft} />
                <Text style={styles.moreLabel}>{action.label}</Text>
                {action.key === 'reminders' && remindersEnabled ? <View style={styles.dot} /> : null}
              </PressableScale>
            ))}
          </FadeView>
        ) : null}

        {minimal ? null : loading && places.length === 0 ? (
          <View style={styles.loadingBox}>
            <ActivityIndicator color={colors.accent} />
            <Text style={styles.loadingText}>불러오는 중</Text>
          </View>
        ) : places.length === 0 ? (
          <View style={styles.emptyBox}>
            <PeanutCharacter state="idle" size={characterSize.inline} animated={motion.animated} />
            <Text style={styles.emptyTitle}>아직 담은 땅이 없어요</Text>
            <Text style={styles.emptyBody}>원하는 땅에 첫 콩을 찍어 보세요!</Text>
            <PressableScale accessibilityRole="button" onPress={onOpenShare} style={styles.emptyCta}>
              <Ionicons name="add" size={18} color={colors.onPrimary} />
              <Text style={styles.emptyCtaText}>땅콩 담기</Text>
            </PressableScale>
            <PressableScale accessibilityRole="button" onPress={onOpenCapture} style={styles.emptyCtaSecond}>
              <Ionicons name="images-outline" size={16} color={colors.ink} />
              <Text style={styles.emptyCtaSecondText}>캡처로 담기</Text>
            </PressableScale>
          </View>
        ) : expanded ? (
          <ScrollView keyboardShouldPersistTaps="handled" style={styles.listScroll} contentContainerStyle={styles.listContent} showsVerticalScrollIndicator={false}>
            {places.map((place, index) => (
              <Stagger key={place.id} index={index}>
                <PlaceCard place={place} baseUrl={api.baseUrl} onPress={() => onSelectPlace(place)} />
              </Stagger>
            ))}
            {unpinned.length > 0 ? (
              <Text style={styles.footerNote}>좌표가 없는 {unpinned.length}곳은 목록에만 보여요.</Text>
            ) : null}
          </ScrollView>
        ) : preview && sheetShowsPreview(sheet) ? (
          <PinPreviewCard
            place={preview}
            baseUrl={api.baseUrl}
            onClose={() => setPreview(null)}
            onDetail={() => onSelectPlace(preview)}
            onRoute={() => {
              const links = preview.route_links ?? routeLinksFor(preview);
              if (!links) return;
              void openRouteLink(links.kakao, {
                canOpenURL: (url) => Linking.canOpenURL(url),
                openURL: (url) => Linking.openURL(url),
              }).catch(() => undefined);
              void api.trackOutbound(preview.id, 'kakao_route').catch(() => undefined);
            }}
          />
        ) : (
          <View style={styles.peekRow}>
            {places.slice(0, 2).map((place, index) => (
              <Stagger key={place.id} index={index} step={40} style={styles.peekSlot}>
                <PressableScale
                  accessibilityRole="button"
                  accessibilityLabel={`${place.name} 상세 보기`}
                  onPress={() => onSelectPlace(place)}
                  style={styles.peekItem}
                >
                <View style={styles.peekMark}>
                  <Ionicons name={categoryIcon(place.category)} size={15} color={colors.inkSoft} />
                </View>
                <View style={styles.peekBody}>
                  <Text style={styles.peekName} numberOfLines={1}>
                    {place.name}
                  </Text>
                  <Text style={styles.peekMeta} numberOfLines={1}>
                    {[distanceBadge(place), place.region, place.category].filter(Boolean).join(' · ')}
                  </Text>
                </View>
              </PressableScale>
              </Stagger>
            ))}
            {places.length > 2 ? (
              <PressableScale
                accessibilityRole="button"
                onPress={() => changeSheet('open')}
                style={styles.peekMore}
              >
                <Text style={styles.peekMoreText}>+{places.length - 2}</Text>
              </PressableScale>
            ) : null}
            {!folderId && total > places.length ? <Text style={styles.peekTotal}>전체 {total}곳</Text> : null}
          </View>
        )}
      </View>
    </View>
  );
}

/**
 * 지도에서 고른 핀의 미리보기 카드(핀맵 스타일).
 *
 * 사진 썸네일 + 이름 + 카테고리 + 한줄 메모를 한눈에 보여 주고, 바로 길찾기·상세로 이어진다.
 */
function PinPreviewCard({
  place,
  baseUrl,
  onClose,
  onDetail,
  onRoute,
}: {
  place: Place;
  baseUrl: string;
  onClose: () => void;
  onDetail: () => void;
  onRoute: () => void;
}) {
  const photo = primaryPhoto(place.photos);
  const memo = cardMemo(place.note, place.summary);
  const canRoute = Boolean(place.route_links ?? routeLinksFor(place));

  return (
    <FadeView style={styles.preview} rise={6}>
      <View style={styles.previewHead}>
        {photo && baseUrl ? (
          <Image
            source={{ uri: photoUri(baseUrl, photo) }}
            style={styles.previewPhoto}
            accessibilityLabel={photo.caption || `${place.name} 사진`}
          />
        ) : (
          <View style={styles.previewMark}>
            <Ionicons name={categoryIcon(place.category)} size={20} color={colors.inkSoft} />
          </View>
        )}
        <View style={styles.previewBody}>
          <View style={styles.previewTop}>
            <Text style={styles.previewName} numberOfLines={1}>
              {place.name}
            </Text>
            {place.status === 'visited' ? <Text style={styles.previewVisited}>다녀온 곳</Text> : null}
          </View>
          <Text style={styles.previewMeta} numberOfLines={1}>
            {[place.category, place.region].filter(Boolean).join(' · ')}
          </Text>
          {memo ? (
            <Text style={styles.previewMemo} numberOfLines={2}>
              {memo}
            </Text>
          ) : (
            <Text style={styles.previewMemoEmpty}>한줄 메모를 남겨 두면 여기서 바로 보여요.</Text>
          )}
        </View>
        <PressableScale accessibilityRole="button" accessibilityLabel="미리보기 닫기" onPress={onClose} style={styles.previewClose}>
          <Ionicons name="close" size={18} color={colors.inkFaint} />
        </PressableScale>
      </View>
      <View style={styles.previewActions}>
        <PressableScale hitSlop={{ top: 4, bottom: 4 }}
          accessibilityRole="button"
          accessibilityLabel={`${place.name} 길찾기`}
          disabled={!canRoute}
          onPress={onRoute}
          style={[styles.previewButton, !canRoute ? styles.previewButtonOff : null]}
        >
          <Ionicons name="navigate-outline" size={15} color={canRoute ? colors.ink : colors.inkFaint} />
          <Text style={[styles.previewButtonText, !canRoute ? styles.previewButtonTextOff : null]}>길찾기</Text>
        </PressableScale>
        <PressableScale hitSlop={{ top: 4, bottom: 4 }}
          accessibilityRole="button"
          accessibilityLabel={`${place.name} 상세 보기`}
          onPress={onDetail}
          style={[styles.previewButton, styles.previewButtonPrimary]}
        >
          <Text style={[styles.previewButtonText, styles.previewButtonTextPrimary]}>상세</Text>
          <Ionicons name="chevron-forward" size={15} color={colors.onPrimary} />
        </PressableScale>
      </View>
    </FadeView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.surfaceMuted },
  topLayer: {
    position: 'absolute',
    top: 0,
    left: spacing.screen,
    right: spacing.screen,
    gap: spacing.sm,
  },
  searchPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    height: 54,
    paddingLeft: 6,
    paddingRight: 4,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    ...shadow.floating,
  },
  pillMark: { width: 26, height: 26 },
  // 땅콩이가 숨쉴 때(1.07배·5px) 잘리지 않게 38px 캐릭터에 44px 여백을 준다.
  pillPeanut: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  tipBubble: {
    alignSelf: 'flex-start',
    maxWidth: '86%',
    marginTop: -2,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radius.lg,
    borderTopLeftRadius: 4,
    backgroundColor: colors.peanutSoft,
    ...shadow.card,
  },
  tipText: { ...typography.small, color: colors.peanutDeep, fontWeight: '700' },
  searchInput: { flex: 1, minWidth: 0, fontSize: 15, color: colors.ink, padding: 0 },
  pillIcon: {
    width: touchSize,
    height: touchSize,
    borderRadius: touchSize / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipScroll: { flexGrow: 0 },
  // 선택한 칩만 색을 갖는다. 나머지는 글자만 — 한 화면에 색이 넘치지 않게.
  chipRow: { gap: 6, paddingRight: spacing.lg, paddingVertical: 2 },
  chip: {
    minHeight: touchSize,
    justifyContent: 'center',
    paddingHorizontal: 14,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    ...shadow.card,
  },
  chipOn: { backgroundColor: colors.peanutSoft, shadowOpacity: 0 },
  chipText: { ...typography.small, color: colors.inkSoft },
  chipTextOn: { color: colors.peanutDeep, fontWeight: '700' },
  tagChip: {
    minHeight: touchSize,
    justifyContent: 'center',
    paddingHorizontal: 13,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    ...shadow.card,
  },
  tagChipOn: { backgroundColor: colors.ink, shadowOpacity: 0 },
  tagChipText: { ...typography.micro, color: colors.inkSoft, fontWeight: '600' },
  tagChipTextOn: { color: colors.onPrimary },
  sortPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    borderRadius: radius.pill,
    backgroundColor: colors.card,
    minHeight: touchSize,
  },
  sortPillOn: { backgroundColor: colors.peanutSoft },
  sortPillText: { ...typography.micro, color: colors.inkSoft, fontWeight: '700' },
  sortPillTextOn: { color: colors.peanutDeep },
  locationNote: {
    ...typography.micro,
    color: colors.inkFaint,
    fontWeight: '400',
    paddingHorizontal: spacing.screen,
    paddingBottom: spacing.sm,
  },
  activeTagRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    alignSelf: 'flex-start',
    marginHorizontal: spacing.screen,
    marginBottom: spacing.sm,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceMuted,
  },
  activeTagText: { ...typography.micro, color: colors.inkSoft, fontWeight: '700' },
  errorBanner: {
    position: 'absolute',
    left: spacing.screen,
    right: spacing.screen,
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
  retryText: { ...typography.small, color: colors.danger, fontWeight: '700' },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    paddingTop: 0,
    ...shadow.floating,
  },
  sheetOpen: { height: '62%' },
  // 지도만 크게: 본문을 접고 손잡이 + `저장 N` + `+ 담기` 한 줄만 남긴다.
  sheetMin: { paddingTop: 0 },
  minRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingHorizontal: spacing.screen,
    paddingBottom: spacing.xs,
  },
  minCount: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: touchSize },
  minAdd: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 36,
    paddingHorizontal: 14,
    borderRadius: radius.pill,
    backgroundColor: colors.primary,
  },
  minAddText: { ...typography.micro, color: colors.onPrimary, fontWeight: '700' },
  handleArea: { alignItems: 'center', justifyContent: 'center', minHeight: 24, paddingVertical: 8 },
  handle: { width: 40, height: 4, borderRadius: 2, backgroundColor: colors.lineStrong },
  sheetHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingHorizontal: spacing.screen,
    paddingBottom: spacing.sm,
  },
  sheetTitleWrap: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: touchSize },
  sheetTitle: { ...typography.heading, color: colors.ink },
  headActions: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  iconButton: {
    width: touchSize,
    height: touchSize,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.pill,
  },
  iconButtonOn: { backgroundColor: colors.surfaceMuted },
  routePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    borderRadius: radius.pill,
    backgroundColor: colors.card,
    minHeight: touchSize,
  },
  routePillText: { ...typography.micro, color: colors.ink, fontWeight: '700' },
  moreRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    paddingHorizontal: spacing.screen,
    paddingBottom: spacing.md,
  },
  moreButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceMuted,
    minHeight: 36,
  },
  moreLabel: { ...typography.micro, color: colors.inkSoft, fontWeight: '700' },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.coral },
  loadingBox: { alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.xl, minHeight: 96 },
  loadingText: { ...typography.small, color: colors.inkFaint },
  emptyBox: { alignItems: 'center', gap: spacing.md, paddingVertical: spacing.xl, minHeight: 120 },
  emptyTitle: { ...typography.subtitle, color: colors.ink },
  emptyBody: { ...typography.small, color: colors.inkSoft, textAlign: 'center' },
  emptyCta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: touchSize,
    paddingHorizontal: spacing.xl,
    borderRadius: radius.pill,
    backgroundColor: colors.primary,
  },
  emptyCtaText: { ...typography.subtitle, color: colors.onPrimary, fontWeight: '700' },
  emptyCtaSecond: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: touchSize,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
  },
  emptyCtaSecondText: { ...typography.small, color: colors.ink, fontWeight: '700' },
  listScroll: { flex: 1 },
  listContent: { paddingHorizontal: spacing.screen, paddingBottom: spacing.lg, gap: spacing.md },
  footerNote: { ...typography.micro, color: colors.inkFaint, fontWeight: '400', textAlign: 'center', marginTop: spacing.sm },
  peekRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, paddingBottom: spacing.sm },
  peekSlot: { flex: 1 },
  peekItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
    minHeight: touchSize,
  },
  peekMark: {
    width: 28,
    height: 28,
    borderRadius: 9,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  peekBody: { flex: 1, minWidth: 0 },
  peekName: { ...typography.small, color: colors.ink, fontWeight: '700' },
  peekMeta: { ...typography.micro, color: colors.inkFaint, fontWeight: '400' },
  peekMore: {
    width: touchSize,
    height: touchSize,
    borderRadius: touchSize / 2,
    backgroundColor: colors.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  peekMoreText: { ...typography.micro, color: colors.inkSoft, fontWeight: '700' },
  peekTotal: { ...typography.micro, color: colors.inkFaint, fontWeight: '400' },
  preview: {
    marginHorizontal: spacing.md,
    marginBottom: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: colors.surfaceMuted,
    gap: spacing.sm,
  },
  previewHead: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md },
  previewPhoto: { width: 64, height: 64, borderRadius: radius.md, backgroundColor: colors.surface },
  previewMark: {
    width: 64,
    height: 64,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewBody: { flex: 1, minWidth: 0, gap: 2 },
  previewTop: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  previewName: { ...typography.subtitle, color: colors.ink, flexShrink: 1 },
  previewVisited: {
    ...typography.micro,
    color: colors.mintDeep,
    backgroundColor: colors.mintSoft,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 6,
    overflow: 'hidden',
  },
  previewMeta: { ...typography.micro, color: colors.inkSoft, fontWeight: '500' },
  previewMemo: { ...typography.small, color: colors.ink, lineHeight: 18 },
  previewMemoEmpty: { ...typography.micro, color: colors.inkFaint, fontWeight: '400' },
  // 44×44 터치: 음수 여백을 주면 Pressable 이 36px 로 줄어 44px 가 깨진다.
  previewClose: { width: touchSize, height: touchSize, alignItems: 'center', justifyContent: 'center' },
  previewActions: { flexDirection: 'row', gap: spacing.sm },
  previewButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    minHeight: 42,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
  },
  previewButtonPrimary: { backgroundColor: colors.primary },
  previewButtonOff: { opacity: 0.55 },
  previewButtonText: { ...typography.small, color: colors.ink, fontWeight: '700' },
  previewButtonTextPrimary: { color: colors.onPrimary },
  previewButtonTextOff: { color: colors.inkFaint },
});
