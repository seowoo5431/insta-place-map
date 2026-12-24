import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Keyboard, Platform, StyleSheet, TextInput, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';

import type { ApiClient } from '../api/client';
import type { RoutePlace } from '../utils/routePlanner';
import { ROUTE_MAX_STOPS } from '../utils/routePlanner';
import { distanceMeters } from '../utils/nearSort';
import { primaryPhoto, photoUri } from '../utils/photos';
import { normalizeSearchText, SEARCH_LABELS } from '../utils/placeSearch';
import {
  excludeSavedSearchResults,
  routeAddDistanceLabel,
  routePlaceFromSearchItem,
  routePlaceMatchesQuery,
} from '../utils/routeStops';
import { useKeyboardHeight } from '../hooks/useKeyboardHeight';
import { AppImage } from './AppImage';
import { AppText as Text } from './AppText';
import { categoryIcon } from './PlaceCard';
import { PressableScale } from './PressableScale';
import { radius, shadow, spacing, typography, fontFamily } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';

export interface RouteAddCandidate {
  place: RoutePlace;
  /** 이미 동선에 담겨 있는가. */
  added: boolean;
}

export interface RouteAddPickerProps {
  /** 검색 API(`/api/places/search`) — 저장하지 않은 가게도 동선에 담는다. */
  api: Pick<ApiClient, 'searchPlaces'>;
  /** 위 목록의 이름(예: `이 폴더`·`지금 목록`). */
  title: string;
  primary: RouteAddCandidate[];
  /** 저장한 다른 곳(뒤에서 한 번 불러온다). */
  others: RouteAddCandidate[];
  loading: boolean;
  /** 동선의 마지막 장소 — 각 후보까지의 거리를 보여 준다. */
  lastStop: RoutePlace | null;
  /** 동선에 담긴 수(머리말 `3/6`). */
  count: number;
  /** 지금 동선에 담긴 경유지 id — 검색 결과에 `+` 대신 체크를 그린다. */
  addedIds: readonly string[];
  notice: string | null;
  baseUrl: string;
  onAdd: (place: RoutePlace) => void;
  onClose: () => void;
  /** 화면 아래에서 시트 윗선까지의 거리(px). 키보드가 올라오면 그만큼 더 커진다. */
  onSheetInsetChange?: (inset: number) => void;
}

/**
 * 동선에 가게 끼워 넣기(2026-12-15, 2026-12-21 검색·지도 탭 추가).
 *
 * - 지금 보고 있던 목록(폴더·지도)의 남은 장소를 **바로** 보여 주고, 누르면 그 자리에서
 *   동선에 끼어든다(이동이 가장 짧아지는 자리, 외부 요청 없음).
 * - 위 검색창에 입력하면 내 저장 장소를 바로 거르고, `/api/places/search`로 저장하지
 *   않은 가게도 찾아 `+` 한 번으로 동선에 담는다(저장소에는 넣지 않는 임시 경유지).
 * - 시트 바깥은 막지 않는다(`pointerEvents="box-none"`). 위쪽에 남는 지도를 눌러
 *   위치를 고르면 화면(`RouteScreen`)이 '여기를 동선에 추가' 배너를 띄운다.
 */
export function RouteAddPicker({
  api,
  title,
  primary,
  others,
  loading,
  lastStop,
  count,
  addedIds,
  notice,
  baseUrl,
  onAdd,
  onClose,
  onSheetInsetChange,
}: RouteAddPickerProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const keyboardHeight = useKeyboardHeight();

  // 2026-12-21 실기기(IMG_9898): 글자를 칠 때마다 API 결과가 갈아끼워지며 한글 조합·입력이 끊겼다.
  // 입력칸은 draft만 들고, 키보드 검색 또는 `검색` 버튼을 눌렀을 때만 submittedQuery를 바꿔
  // API와 결과 목록이 움직이게 한다. 타이핑 중에는 검색 요청도 목록 갱신도 없다.
  const [draft, setDraft] = useState('');
  const [submittedQuery, setSubmittedQuery] = useState('');
  const [searchNonce, setSearchNonce] = useState(0);
  const [results, setResults] = useState<RoutePlace[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [measuredHeight, setMeasuredHeight] = useState(0);

  const draftQuery = normalizeSearchText(draft);
  const trimmedQuery = normalizeSearchText(submittedQuery);

  const clearSearch = () => {
    setDraft('');
    setSubmittedQuery('');
    setResults([]);
    setSearching(false);
    setSearchError(null);
  };

  const runSearch = () => {
    const next = normalizeSearchText(draft);
    if (!next) {
      clearSearch();
      return;
    }
    setSubmittedQuery(next);
    setSearchNonce((value) => value + 1);
    Keyboard.dismiss();
  };

  // 시트 윗선이 화면 어디인지 부모(지도 확대/축소 버튼)에 알려 준다.
  useEffect(() => {
    if (measuredHeight > 0) onSheetInsetChange?.(keyboardHeight + measuredHeight);
  }, [keyboardHeight, measuredHeight, onSheetInsetChange]);

  // 검색은 키보드 검색·`검색` 버튼으로 확정했을 때만 한 번 부른다. 검색어가 바뀌면 이전 요청은 취소한다.
  useEffect(() => {
    if (!trimmedQuery) {
      setResults([]);
      setSearching(false);
      setSearchError(null);
      return undefined;
    }
    const controller = new AbortController();
    setSearching(true);
    setSearchError(null);
    setResults([]);
    void api
      .searchPlaces(trimmedQuery, 6, {
        signal: controller.signal,
        origin: lastStop ? { lat: lastStop.lat, lng: lastStop.lng } : null,
      })
      .then((response) => {
        if (controller.signal.aborted) return;
        const mapped: RoutePlace[] = [];
        for (const item of response.items ?? []) {
          const place = routePlaceFromSearchItem(item);
          if (place) mapped.push(place);
        }
        setResults(mapped);
        setSearching(false);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setResults([]);
        setSearching(false);
        setSearchError('검색하지 못했어요. 잠시 뒤 다시 시도해 주세요.');
      });
    return () => {
      controller.abort();
    };
  }, [api, lastStop, searchNonce, trimmedQuery]);

  const savedPool = useMemo(() => {
    const seen = new Set<string>();
    const out: RouteAddCandidate[] = [];
    for (const candidate of [...primary, ...others]) {
      if (seen.has(candidate.place.id)) continue;
      seen.add(candidate.place.id);
      out.push(candidate);
    }
    return out;
  }, [others, primary]);

  const savedMatches = useMemo(
    () => (trimmedQuery ? savedPool.filter((candidate) => routePlaceMatchesQuery(candidate.place, trimmedQuery)) : []),
    [savedPool, trimmedQuery],
  );

  const addedSet = useMemo(() => new Set(addedIds), [addedIds]);
  const searchResults = useMemo(
    () => excludeSavedSearchResults(results, savedPool.map((candidate) => candidate.place)),
    [results, savedPool],
  );

  /**
   * 2026-12-23 성능: 목록을 FlatList 로 그린다.
   *
   * 예전에는 ScrollView 안에서 `others.map(...)` 로 저장한 곳 전부(수천 곳일 수 있다)를 한꺼번에
   * 만들었다. 이제 머리글·결과·빈 안내를 한 줄짜리 행으로 펀 뒤, 화면에 보이는 줄만 만든다.
   */
  const rows = useMemo<PickerRow[]>(() => {
    const out: PickerRow[] = [];
    if (trimmedQuery) {
      out.push({ key: 'section:saved', kind: 'section', label: '내 저장 장소' });
      if (savedMatches.length) {
        for (const candidate of savedMatches) {
          out.push({ key: `saved:${candidate.place.id}`, kind: 'candidate', candidate, showAddress: false });
        }
      } else {
        out.push({ key: 'empty:saved', kind: 'empty', text: '저장한 곳 없음' });
      }
      out.push({ key: 'section:search', kind: 'section', label: '검색 결과', busy: searching });
      if (searchResults.length) {
        for (const place of searchResults) {
          out.push({
            key: `search:${place.id}`, kind: 'candidate',
            candidate: { place, added: addedSet.has(place.id) }, showAddress: true,
          });
        }
      } else {
        out.push({
          key: 'empty:search', kind: 'empty',
          text: searching
            ? '찾는 중…'
            : searchError
              ? searchError
              : results.length > 0 && savedMatches.length > 0
                ? '모두 저장한 곳에 있어요'
                : SEARCH_LABELS.none,
        });
      }
    } else {
      out.push({ key: 'section:primary', kind: 'section', label: title });
      if (primary.length) {
        for (const candidate of primary) {
          out.push({ key: `primary:${candidate.place.id}`, kind: 'candidate', candidate, showAddress: false });
        }
      } else {
        out.push({ key: 'empty:primary', kind: 'empty', text: loading ? '불러오는 중…' : '다른 장소가 없어요' });
      }
      out.push({ key: 'section:others', kind: 'section', label: '저장한 다른 곳' });
      if (others.length) {
        for (const candidate of others) {
          out.push({ key: `others:${candidate.place.id}`, kind: 'candidate', candidate, showAddress: false });
        }
      } else {
        out.push({ key: 'empty:others', kind: 'empty', text: loading ? '불러오는 중…' : '다른 곳이 없어요' });
      }
    }
    return out;
  }, [addedSet, loading, others, primary, results.length, savedMatches, searchError, searchResults, searching, title, trimmedQuery]);

  const renderRow = useCallback(({ item }: { item: PickerRow }) => {
    if (item.kind === 'section') {
      return (
        <View style={styles.sectionRow}>
          <Text style={styles.section}>{item.label}</Text>
          {item.busy ? <ActivityIndicator size="small" color={colors.inkFaint} /> : null}
        </View>
      );
    }
    if (item.kind === 'empty') return <Text style={styles.empty}>{item.text}</Text>;
    return (
      <RouteAddRow candidate={item.candidate} showAddress={item.showAddress} baseUrl={baseUrl}
        lastStop={lastStop} onAdd={onAdd} />
    );
  }, [baseUrl, colors.inkFaint, lastStop, onAdd, styles]);

  const maxSheet = Math.min(
    520,
    Math.round(height * 0.66),
    Math.max(240, height - keyboardHeight - insets.top - 64),
  );

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      <View
        accessibilityViewIsModal
        style={[
          styles.sheet,
          {
            bottom: keyboardHeight,
            maxHeight: maxSheet,
            paddingBottom: keyboardHeight > 0 ? spacing.md : insets.bottom + spacing.md,
          },
        ]}
        onLayout={(event) => {
          const next = Math.round(event.nativeEvent.layout.height);
          setMeasuredHeight((current) => (Math.abs(current - next) < 1 ? current : next));
        }}
      >
        <View style={styles.head}>
          <Text accessibilityRole="header" style={styles.title}>가게 추가</Text>
          <Text kind="tight" style={styles.count}>{count}/{ROUTE_MAX_STOPS}</Text>
          <View style={styles.spacer} />
          <PressableScale accessibilityRole="button" accessibilityLabel="가게 추가 닫기" onPress={onClose} hitSlop={6} style={styles.close}>
            <Ionicons name="close" size={20} color={colors.inkSoft} />
          </PressableScale>
        </View>

        <View style={styles.searchRow}>
          <View style={[styles.searchBox, searching ? styles.searchBoxBusy : null]}>
            <Ionicons name="search" size={16} color={colors.inkFaint} />
            <TextInput
              value={draft}
              onChangeText={(value) => {
                setDraft(value);
                if (searchError) setSearchError(null);
                if (!normalizeSearchText(value)) {
                  setSubmittedQuery('');
                  setResults([]);
                  setSearching(false);
                }
              }}
              placeholder="가게 검색"
              placeholderTextColor={colors.inkFaint}
              style={styles.searchInput}
              autoCorrect={false}
              autoCapitalize="none"
              returnKeyType="search"
              onSubmitEditing={runSearch}
              accessibilityLabel="가게 검색"
            />
            {draft ? (
              <PressableScale
                accessibilityRole="button"
                accessibilityLabel="검색어 지우기"
                hitSlop={8}
                haptic={false}
                onPress={clearSearch}
                style={styles.searchClear}
              >
                <Ionicons name="close-circle" size={16} color={colors.inkFaint} />
              </PressableScale>
            ) : null}
          </View>
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel={searching ? '가게 찾는 중' : '가게 검색'}
            accessibilityState={{ busy: searching, disabled: !draftQuery || searching }}
            onPress={runSearch}
            disabled={!draftQuery || searching}
            style={[styles.searchButton, !draftQuery || searching ? styles.searchButtonOff : null]}
          >
            {searching ? (
              <ActivityIndicator size="small" color={colors.onPrimary} />
            ) : (
              <Text style={styles.searchButtonText}>검색</Text>
            )}
          </PressableScale>
        </View>
        {notice ? <Text accessibilityLiveRegion="polite" style={styles.notice}>{notice}</Text> : null}

        {/* 2026-12-21 서우 님 "스크롤이 밑으로 안내려가": 시트는 maxHeight 만 있고 ScrollView 에
            flexShrink 가 없어, 목록이 내용 높이만큼 늘어난 채 시트 밖으로 잘려 스크롤이 생기지 않았다.
            flexShrink:1 로 시트 높이 안에 가두어야 나머지 항목이 스크롤된다. */}
        <FlatList
          style={styles.scroll}
          keyboardShouldPersistTaps="handled"
          nestedScrollEnabled
          showsVerticalScrollIndicator
          contentContainerStyle={styles.list}
          data={rows}
          keyExtractor={pickerRowKey}
          renderItem={renderRow}
          initialNumToRender={12}
          maxToRenderPerBatch={12}
          windowSize={7}
          removeClippedSubviews={Platform.OS === 'android'}
        />
      </View>
    </View>
  );
}

type PickerRow =
  | { key: string; kind: 'section'; label: string; busy?: boolean }
  | { key: string; kind: 'empty'; text: string }
  | { key: string; kind: 'candidate'; candidate: RouteAddCandidate; showAddress: boolean };

const pickerRowKey = (row: PickerRow) => row.key;

/** 후보 한 줄(2026-12-23 성능 — memo). 목록이 다시 펀쳐져도 같은 후보·핸들러면 다시 그리지 않는다. */
const RouteAddRow = memo(function RouteAddRow({ candidate, showAddress, baseUrl, lastStop, onAdd }: {
  candidate: RouteAddCandidate;
  showAddress: boolean;
  baseUrl: string;
  lastStop: RoutePlace | null;
  onAdd: (place: RoutePlace) => void;
}) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { place, added } = candidate;
  const photo = primaryPhoto(place.photos);
  const distance = lastStop ? (routeAddDistanceLabel(Math.round(distanceMeters(lastStop, place))) || null) : null;
  const where = showAddress ? (place.address || place.region) : place.region;
  const meta = [[place.category, where].filter(Boolean).join(' · '), distance].filter(Boolean).join('  ·  ');
  const handlePress = useCallback(() => onAdd(place), [onAdd, place]);
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={added ? `${place.name}, 이미 동선에 있음` : `${place.name} 동선에 담기`}
      accessibilityState={{ selected: added }}
      disabled={added}
      onPress={handlePress}
      style={styles.row}
    >
      <View style={styles.thumb}>
        {photo ? (
          <AppImage uri={photoUri(baseUrl, photo, { width: 96 })} tintSeed={place.id} style={styles.thumbImage} />
        ) : (
          <Ionicons name={categoryIcon(place.category)} size={16} color={colors.inkFaint} />
        )}
      </View>
      <View style={styles.rowText}>
        <Text style={styles.rowName} numberOfLines={1}>{place.name}</Text>
        <Text style={styles.rowMeta} numberOfLines={1}>{meta}</Text>
      </View>
      <View style={[styles.addIcon, added ? styles.addIconOn : null]}>
        <Ionicons name={added ? 'checkmark' : 'add'} size={16} color={added ? colors.accentDark : colors.onPrimary} />
      </View>
    </PressableScale>
  );
});

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    paddingHorizontal: spacing.screen,
    paddingTop: spacing.md,
    ...shadow.md,
  },
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingBottom: spacing.sm },
  title: { ...typography.heading, fontFamily: fontFamily.bold, color: colors.ink },
  count: {
    fontVariant: ['tabular-nums'],
    ...typography.caption,
    color: colors.inkSoft,
  },
  spacer: { flex: 1 },
  close: {
    width: 40,
    height: 40,
    borderRadius: radius.control, borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
  },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  searchBox: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 48,
    borderRadius: radius.control, borderCurve: 'continuous',
    backgroundColor: colors.surfaceMuted,
    paddingHorizontal: 16,
  },
  searchBoxBusy: { opacity: 0.85 },
  searchButton: {
    minWidth: 56,
    height: 48,
    borderRadius: radius.control, borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
    backgroundColor: colors.primary,
  },
  searchButtonOff: { opacity: 0.42 },
  searchButtonText: { ...typography.body, fontSize: 13, fontFamily: fontFamily.bold, color: colors.onPrimary },
  searchInput: {
    flex: 1,
    minWidth: 0,
    ...typography.body,
    fontSize: 15,
    fontFamily: fontFamily.medium,
    color: colors.ink,
    paddingVertical: 0,
  },
  searchClear: { width: 24, height: 24, alignItems: 'center', justifyContent: 'center' },
  searchHint: { ...typography.caption, fontSize: 12, fontFamily: fontFamily.medium, color: colors.inkFaint, paddingTop: 8, paddingLeft: 8 },
  notice: { ...typography.small, color: colors.accentDark, paddingTop: spacing.xs },
  // 목록만 시트의 남은 높이 안에서 줄어들어야 스크롤이 생긴다(시트 자체는 내용에 맞춰 줄어든다).
  scroll: { flexShrink: 1, minHeight: 0 },
  // 마지막 항목(＋ 버튼 포함)이 시트 바닥 여백·안전영역 위로 여유 있게 올라오게 한다.
  list: { paddingBottom: spacing.xl, gap: 2 },
  sectionRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  section: { ...typography.caption, fontFamily: fontFamily.bold, color: colors.inkFaint, paddingTop: spacing.sm, paddingBottom: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 52 },
  // 검색은 확정했을 때만 결과를 바꾸므로 타이핑 중에는 목록이 흔들리지 않는다.
  thumb: {
    width: 40,
    height: 40,
    borderRadius: radius.chip, borderCurve: 'continuous',
    overflow: 'hidden',
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumbImage: { width: 40, height: 40 },
  rowText: { flex: 1, gap: 2 },
  rowName: { ...typography.body, fontSize: 15, fontFamily: fontFamily.medium, color: colors.ink, lineHeight: 20 },
  rowMeta: { ...typography.caption, fontFamily: fontFamily.regular, color: colors.inkFaint, lineHeight: 15 },
  addIcon: {
    width: 32,
    height: 32,
    borderRadius: radius.control, borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.ink,
  },
  addIconOn: { backgroundColor: colors.accentSoft },
  empty: { ...typography.small, color: colors.inkFaint, paddingVertical: spacing.xs },
});
