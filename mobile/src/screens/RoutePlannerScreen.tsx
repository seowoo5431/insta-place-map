import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Constants from 'expo-constants';
import { Ionicons } from '@expo/vector-icons';
import * as Location from 'expo-location';

import type { ApiClient } from '../api/client';
import { ApiError, toUserMessage } from '../api/client';
import type {
  Course,
  CourseRecommendResponse,
  CourseThemeLabel,
  Place,
  PlaceRouteLinks,
  RouteStartPoint,
} from '../api/types';
import { categoryIcon } from '../components/PlaceCard';
import { Button } from '../components/Button';
import { PressableScale } from '../components/PressableScale';
import { courseActivityPlan, liveActivityMessage, startLiveActivity } from '../services/liveActivity';
import { Stagger } from '../components/Stagger';
import { FadeView, Pop } from '../components/FadeView';
import { RouteOrderList } from '../components/RouteOrderList';
import { RouteSchematicMap } from '../components/RouteSchematicMap';
import { radius, shadow, spacing, touchSize, typography } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import { openRouteLink, routeLegLinks } from '../utils/mapLinks';
import { openWithRouteProvider, rememberRouteProvider } from '../services/routePreference';
import { naverBounds, useNaverMap } from '../components/useNaverMap';
import { useAndroidBack } from '../hooks/useAndroidBack';
import { useMotionSettings } from '../hooks/useMotionSettings';
import { useRouteLineReveal } from '../hooks/useRouteLineReveal';
import { fitRegionToPoints } from '../utils/mapCluster';
import { hapticLight } from '../services/haptics';
import { confirmAction } from '../utils/confirmAction';
import {
  CURRENT_LOCATION_LABEL,
  ROUTE_MAX_STOPS,
  ROUTE_MODES,
  buildRouteInput,
  canPlanRoute,
  formatDistance,
  formatDuration,
  legLabel,
  moveRouteItem,
  polylineCoordinates,
  routeInOrder,
  routeSelectionNotice,
  type CourseTravelMode,
  type DisplayRoutePlan,
} from '../utils/routePlan';

export interface RoutePlannerScreenProps {
  api: ApiClient;
  /** 장소 목록을 새로 읽을 때 쓰는 신호(저장·수정이 일어나면 오른다). */
  revision: number;
  initialPlaces: readonly Place[];
  draft: RoutePlannerDraft | null;
  /** 처음 열 때 보여 줄 탭. AI 코스 입구(#54)는 'ai'로 연다. */
  initialTab?: PlannerTab;
  onDraftChange: (draft: RoutePlannerDraft | null) => void;
  active?: boolean;
  onClose: () => void;
  /** 결과에서 장소를 눌렀을 때 상세를 연다(없으면 아무 것도 하지 않는다). */
  onOpenPlace?: (place: Place) => void;
  /** AI 코스를 내 지도에 담은 뒤 목록을 새로 읽게 한다. */
  onSaved?: () => void;
}

type PlannerTab = 'mine' | 'ai';

export interface RoutePlannerDraft {
  places: Place[];
  tab: PlannerTab;
  mode: CourseTravelMode;
  useCurrentLocation: boolean;
  prompt: string;
  themeChip: CourseThemeLabel | null;
}

/** AI 코스 테마 칩. 서버 모델의 라벨과 같다. */
const THEME_CHIPS: { label: CourseThemeLabel; icon: keyof typeof Ionicons.glyphMap }[] = [
  { label: '데이트', icon: 'heart-outline' },
  { label: '카페투어', icon: 'cafe-outline' },
  { label: '맛집탐방', icon: 'restaurant-outline' },
  { label: '저녁술집', icon: 'wine-outline' },
  { label: '혼자산책', icon: 'walk-outline' },
];

function themeTone(key: string, colors: ThemeColors): { background: string; text: string } {
  if (key === 'date') return { background: colors.coralSoft, text: colors.coralDark };
  if (key === 'cafe') return { background: colors.peanutSoft, text: colors.peanutDeep };
  if (key === 'food') return { background: colors.mintSoft, text: colors.mintDeep };
  if (key === 'drinks') return { background: colors.grapeSoft, text: colors.grape };
  return { background: colors.surfaceMuted, text: colors.inkSoft };
}

const SEOUL = { latitude: 37.5563, longitude: 126.97, latitudeDelta: 0.08, longitudeDelta: 0.08 };

/** `2.4km · 도보 18분`처럼 코스 한 줄. */
function courseMeta(course: Pick<Course, 'total' | 'mode_label'>, transit: boolean): string {
  if (transit) return `${course.total.stop_count}곳 · ${formatDistance(course.total.distance_m)} · 대중교통`;
  return `${course.total.stop_count}곳 · ${formatDistance(course.total.distance_m)} · ${course.mode_label} ${formatDuration(
    course.total.duration_min,
  )}`;
}

/**
 * 동선 짜기 — 두 가지 입구.
 *
 * 1) **내 핀으로 짜기**: 저장한 곳 2~12곳을 고르면 서버가 최적 순서(최근접 이웃 + 2-opt)를 계산한다.
 * 2) **AI 추천 코스**: "오늘 대전 둔산동 데이트 코스 짜줘" 한 줄이나 테마 칩 한 번으로
 *    서로 다른 테마의 코스 2~3개를 받는다(내 저장 장소 + 카카오 검색).
 *    카드를 누르면 지도에 순서 핀과 연결선이 펼쳐지고, 없는 장소는 한 번에 담을 수 있다.
 */
export function RoutePlannerScreen({ api, revision, initialPlaces, draft, initialTab, onDraftChange, active = true, onClose, onOpenPlace, onSaved }: RoutePlannerScreenProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const motion = useMotionSettings();
  const appName = Platform.OS === 'ios' ? Constants.expoConfig?.ios?.bundleIdentifier : Constants.expoConfig?.android?.package;
  const [tab, setTab] = useState<PlannerTab>(draft?.tab ?? initialTab ?? 'mine');
  const [places, setPlaces] = useState<Place[]>(() => initialPlaces.filter((place) => place.has_coords));
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<string[]>(() => places.map((place) => place.id));
  const [placeQuery, setPlaceQuery] = useState('');
  const [unvisitedOnly, setUnvisitedOnly] = useState(false);
  const [mode, setMode] = useState<CourseTravelMode>(draft?.mode ?? 'walk');
  const [useCurrentLocation, setUseCurrentLocation] = useState(draft?.useCurrentLocation ?? true);
  const [start, setStart] = useState<RouteStartPoint | null>(null);
  const [locating, setLocating] = useState(false);
  const [plan, setPlan] = useState<DisplayRoutePlan | null>(null);
  const [planning, setPlanning] = useState(false);
  const [manualOrder, setManualOrder] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  // AI 코스 추천
  const [prompt, setPrompt] = useState(draft?.prompt ?? '');
  const [themeChip, setThemeChip] = useState<CourseThemeLabel | null>(draft?.themeChip ?? null);
  const [recommending, setRecommending] = useState(false);
  const [recommendation, setRecommendation] = useState<CourseRecommendResponse | null>(null);
  const [activeCourseId, setActiveCourseId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [addResult, setAddResult] = useState<string | null>(null);
  // 진행 중인 요청: 화면을 닫거나 새로 요청하면 이전 요청을 중단한다(서버·배터리 낭비 방지).
  const planAbort = useRef<AbortController | null>(null);
  const recommendAbort = useRef<AbortController | null>(null);

  /** 사용자가 기다리지 않도록 요청을 끊는다. `aborted` 오류는 화면에 띄우지 않는다. */
  const abortAll = useCallback(() => {
    planAbort.current?.abort();
    planAbort.current = null;
    recommendAbort.current?.abort();
    recommendAbort.current = null;
  }, []);

  useEffect(() => abortAll, [abortAll]);

  const closeScreen = useCallback(() => {
    abortAll();
    onClose();
  }, [abortAll, onClose]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    void api
      .listPlaces({ limit: 300 }, { signal: controller.signal })
      .then(async (response) => {
        const entries = new Map(response.items.map((place) => [place.id, place]));
        const missing = initialPlaces.filter((place) => !entries.has(place.id));
        const verified = await Promise.allSettled(missing.map(({ id }) => api.getPlace(id, { signal: controller.signal })));
        if (controller.signal.aborted) return;
        verified.forEach((result, index) => {
          if (result.status === 'fulfilled') entries.set(result.value.id, result.value);
          else if (!(result.reason instanceof ApiError && result.reason.status === 404)) {
            const previous = missing[index];
            if (previous) entries.set(previous.id, previous);
          }
        });
        const usable = [...entries.values()].filter((place) => place.has_coords);
        const ids = new Set(usable.map(({ id }) => id));
        setPlaces(usable);
        setSelected((current) => current.filter((id) => ids.has(id)));
      })
      .catch((error) => {
        if (!controller.signal.aborted) setMessage(toUserMessage(error));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [api, initialPlaces, revision]);

  /** 현재 위치를 출발지로 잡는다. 권한이 없으면 첫 장소 출발로 되돌린다. */
  const locate = useCallback(async () => {
    setLocating(true);
    setMessage(null);
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (!permission.granted) {
        setUseCurrentLocation(false);
        setMessage('위치 권한이 없어 고른 첫 장소에서 출발할게요.');
        return;
      }
      const position = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      setStart({
        lat: position.coords.latitude,
        lng: position.coords.longitude,
        label: CURRENT_LOCATION_LABEL,
      });
    } catch {
      setUseCurrentLocation(false);
      setMessage('현재 위치를 확인하지 못했어요. 고른 첫 장소에서 출발할게요.');
    } finally {
      setLocating(false);
    }
  }, []);

  useEffect(() => {
    if (useCurrentLocation && !start) void locate();
    if (!useCurrentLocation) setStart(null);
  }, [locate, start, useCurrentLocation]);

  const resetPlan = useCallback(() => {
    planAbort.current?.abort();
    planAbort.current = null;
    setPlanning(false);
    setPlan(null);
    setManualOrder(false);
  }, []);

  useEffect(() => {
    if (loading) return;
    const byId = new Map(places.map((place) => [place.id, place]));
    const available = selected.filter((id) => byId.has(id));
    if (available.length !== selected.length) setSelected(available);
    if (available.length !== selected.length || plan?.stops.some((stop) => {
      const place = byId.get(stop.place_id);
      return !place || place.lat !== stop.lat || place.lng !== stop.lng;
    })) resetPlan();
  }, [loading, places, plan, resetPlan, selected]);

  const placeResults = useMemo(() => {
    const words = placeQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return places.filter((place) => {
      if (unvisitedOnly && (place.visited || place.status === 'visited')) return false;
      const fields = [place.name, place.region, place.address, place.station, place.note, ...place.tags];
      return words.every((word) => fields.some((value) => value?.toLowerCase().includes(word)));
    });
  }, [placeQuery, places, unvisitedOnly]);

  const toggle = useCallback((placeId: string) => {
    if (selected.length >= ROUTE_MAX_STOPS && !selected.includes(placeId)) return;
    resetPlan();
    setSelected((current) => {
      if (current.includes(placeId)) return current.filter((id) => id !== placeId);
      if (current.length >= ROUTE_MAX_STOPS) return current;
      return [...current, placeId];
    });
  }, [resetPlan, selected]);

  const planRoute = useCallback(async (keepOrder = false) => {
    if (planning || !canPlanRoute(selected.length)) return;
    planAbort.current?.abort();
    const controller = new AbortController();
    planAbort.current = controller;
    setPlanning(true);
    setMessage(null);
    try {
      const result = await api.planRoute(
        buildRouteInput(selected, { start: useCurrentLocation ? start : null, mode: mode === 'transit' ? 'walk' : mode }),
        { signal: controller.signal },
      );
      if (planAbort.current !== controller) return;
      const stopsById = new Map(result.stops.map((stop) => [stop.place_id, stop]));
      const ordered = keepOrder
        ? selected.flatMap((id) => {
            const stop = stopsById.get(id);
            return stop ? [stop] : [];
          })
        : result.stops;
      setPlan(routeInOrder(mode === 'transit' ? {
        ...result, mode, mode_label: '대중교통', mode_hint: '버스·지하철은 구간별로 확인해요.',
      } : result, ordered, appName));
      setManualOrder(keepOrder);
      hapticLight('success');
    } catch (error) {
      // 내가 끊었거나 화면을 닫아서 생긴 오류는 조용히 넘긴다.
      if (planAbort.current === controller && !(error instanceof ApiError && error.code === 'aborted')) {
        setMessage(toUserMessage(error));
      }
    } finally {
      if (planAbort.current === controller) {
        planAbort.current = null;
        setPlanning(false);
      }
    }
  }, [api, appName, mode, planning, selected, start, useCurrentLocation]);

  const selectedPlaces = useMemo(
    () => selected.map((id) => places.find((place) => place.id === id)).filter((place): place is Place => Boolean(place)),
    [places, selected],
  );

  useEffect(() => {
    const hasDraft = selectedPlaces.length > 0 || prompt.trim() || themeChip || mode !== 'walk' || !useCurrentLocation;
    onDraftChange(hasDraft ? { places: selectedPlaces, tab, mode, useCurrentLocation, prompt, themeChip } : null);
  }, [mode, onDraftChange, prompt, selectedPlaces, tab, themeChip, useCurrentLocation]);

  const moveSelected = (from: number, to: number) => {
    if (from === to) return;
    resetPlan();
    setSelected(moveRouteItem(selectedPlaces, from, to).map((place) => place.id));
  };

  const moveStop = (from: number, to: number) => {
    if (!plan || from === to || planning) return;
    const reordered = moveRouteItem(plan.stops, from, to);
    setSelected(reordered.map((stop) => stop.place_id));
    setPlan(routeInOrder(plan, reordered, appName));
    setManualOrder(true);
  };

  /** 저장한 곳에서 자주 나온 동네 3개 — AI 입력의 빠른 칩. */
  const regionChips = useMemo(() => {
    const counts = new Map<string, number>();
    for (const place of places) {
      const region = (place.region || '').trim();
      if (!region) continue;
      counts.set(region, (counts.get(region) ?? 0) + 1);
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([region]) => region);
  }, [places]);

  const recommend = useCallback(
    async (options?: { theme?: CourseThemeLabel | null; promptText?: string; region?: string }) => {
      if (recommending) return;
      const theme = options?.theme !== undefined ? options.theme : themeChip;
      const fallback = options?.region
        ? `${options.region} ${theme ?? '데이트'} 코스 짜줘`
        : `오늘 ${theme ?? '데이트'} 코스 짜줘`;
      const text = (options?.promptText ?? prompt).trim() || fallback;
      if (!options?.promptText && text !== prompt) setPrompt(text);
      recommendAbort.current?.abort();
      const controller = new AbortController();
      recommendAbort.current = controller;
      setRecommending(true);
      setMessage(null);
      setAddResult(null);
      setRecommendation(null);
      setActiveCourseId(null);
      try {
        const result = await api.recommendCourses({
          prompt: text,
          theme,
          lat: useCurrentLocation ? start?.lat ?? null : null,
          lng: useCurrentLocation ? start?.lng ?? null : null,
          mode: mode === 'transit' ? 'walk' : mode,
          limit: 3,
        }, { signal: controller.signal });
        if (recommendAbort.current !== controller) return;
        setRecommendation(result);
        setActiveCourseId(result.courses[0]?.id ?? null);
        hapticLight(result.courses.length > 0 ? 'success' : 'warning');
        if (result.courses.length === 0) setMessage(result.warnings[0] ?? '이 동네 코스를 찾지 못했어요.');
      } catch (error) {
        if (recommendAbort.current === controller && !(error instanceof ApiError && error.code === 'aborted')) {
          setMessage(toUserMessage(error));
        }
      } finally {
        if (recommendAbort.current === controller) {
          recommendAbort.current = null;
          setRecommending(false);
        }
      }
    },
    [api, mode, prompt, recommending, start, themeChip, useCurrentLocation],
  );

  /**
   * 입력은 저장 탭에서 이어서 편집할 수 있다. 계산 결과를 닫기 전에는 안내한다.
   */
  const requestClose = useCallback(() => {
    if (!plan && !activeCourseId) {
      closeScreen();
      return;
    }
    confirmAction({
      title: '만든 동선을 닫을까요?',
      message: '고른 장소와 입력 조건은 저장 탭에서 이어서 편집할 수 있어요. 계산 결과는 다시 만들 수 있어요.',
      confirmLabel: '닫기',
      cancelLabel: '계속 짜기',
      destructive: false,
      onConfirm: closeScreen,
    });
  }, [activeCourseId, closeScreen, plan]);

  // 안드로이드 기기 뒤로가기도 헤더 '뒤로'와 같은 문(확인 포함)을 지난다.
  useAndroidBack(requestClose, active);

  const activeCourse = useMemo(
    () => recommendation?.courses.find((course) => course.id === activeCourseId) ?? null,
    [activeCourseId, recommendation],
  );

  const coursePoints = useMemo(
    () =>
      activeCourse
        ? activeCourse.stops.map((stop) => ({ id: `${stop.order}`, latitude: stop.lat, longitude: stop.lng }))
        : [],
    [activeCourse],
  );

  const region = useMemo(() => {
    if (tab === 'ai') {
      const fit = fitRegionToPoints(coursePoints, { padding: 1.5, minDelta: 0.006, singleDelta: 0.012 });
      if (fit) return fit;
      if (recommendation?.center) {
        return {
          latitude: recommendation.center.lat,
          longitude: recommendation.center.lng,
          latitudeDelta: 0.03,
          longitudeDelta: 0.03,
        };
      }
      return SEOUL;
    }
    const points = plan ? polylineCoordinates(plan) : selectedPlaces.map((place) => ({ latitude: place.lat as number, longitude: place.lng as number }));
    const fit = fitRegionToPoints(
      points.map((point, index) => ({ id: String(index), ...point })),
      { padding: 1.6, minDelta: 0.02 },
    );
    return fit ?? SEOUL;
  }, [coursePoints, plan, recommendation, selectedPlaces, tab]);

  /** 코스에 없는(내 지도에 없는) 장소를 한 번에 담는다. 이미 있는 곳은 서버가 건너뛴다. */
  const addCourseToMap = useCallback(async () => {
    if (!activeCourse || adding) return;
    const fresh = activeCourse.stops.filter((stop) => !stop.is_saved);
    if (fresh.length === 0) return;
    setAdding(true);
    setAddResult(null);
    try {
      const response = await api.createPlacesBatch(
        fresh.map((stop) => ({
          place: {
            name: stop.name,
            region: stop.region ?? recommendation?.region_short ?? null,
            address: stop.address,
            category: stop.category,
            lat: stop.lat,
            lng: stop.lng,
            coord_accuracy: 'exact',
            source_url: stop.source_url,
            source_platform: stop.source === 'kakao' ? 'kakao_map' : stop.source === 'naver' ? 'naver_map' : null,
          },
        })),
      );
      setAddResult(
        response.count > 0
          ? `${response.count}곳을 내 지도에 담았어요${response.skipped_count ? ` (이미 있던 ${response.skipped_count}곳은 건너뜀)` : ''}.`
          : '이미 모두 내 지도에 있어요.',
      );
      hapticLight('success');
      const courseId = activeCourse.id;
      setRecommendation((current) =>
        current
          ? {
              ...current,
              courses: current.courses.map((course) =>
                course.id !== courseId
                  ? course
                  : {
                      ...course,
                      stops: course.stops.map((stop) => ({ ...stop, is_saved: true })),
                      total: { ...course.total, saved_count: course.total.stop_count, new_count: 0 },
                    },
              ),
            }
          : current,
      );
      onSaved?.();
    } catch (error) {
      setMessage(toUserMessage(error));
    } finally {
      setAdding(false);
    }
  }, [activeCourse, adding, api, onSaved, recommendation?.region_short]);

  const openStopDirections = (links: PlaceRouteLinks | null | undefined, transit = false) => {
    if (!links) return;
    if (transit) {
      void openRouteLink(links.naver, Linking).catch(() => setMessage('네이버지도를 열지 못했어요.'));
      return;
    }
    void openWithRouteProvider(async (provider) => {
      const link = links[provider];
      if (!link) return;
      try {
        await openRouteLink(link, Linking, Platform.OS);
        await rememberRouteProvider(provider);
      } catch {
        setMessage('지도 앱을 열지 못했어요.');
      }
    });
  };

  const notice = routeSelectionNotice(selected.length);
  const naver = useNaverMap();
  const mapPlaces = tab === 'ai'
    ? (activeCourse?.stops ?? []).map((stop) => ({ ...stop, id: String(stop.order) }))
    : plan ? plan.stops.map((stop) => ({ ...stop, id: stop.place_id })) : selectedPlaces;
  const schematicPins = mapPlaces.flatMap((place) =>
    place.lat === null || place.lng === null ? [] : [{
      id: place.id, title: place.name, coordinate: { latitude: place.lat, longitude: place.lng },
    }],
  );
  const mapRoute = tab === 'ai' ? activeCourse : plan;
  const mapLine = useMemo(() => mapRoute ? polylineCoordinates(mapRoute) : [], [mapRoute]);
  const visibleLine = useRouteLineReveal(mapLine, active && motion.animated && (tab !== 'mine' || !manualOrder));
  const travelModePicker = (
    <View style={styles.optionRow}>
      {ROUTE_MODES.map((item) => {
        const selectedMode = mode === item.key;
        return (
          <PressableScale key={item.key} accessibilityRole="button" accessibilityState={{ selected: selectedMode }}
            onPress={() => {
              if (selectedMode) return;
              resetPlan();
              recommendAbort.current?.abort();
              recommendAbort.current = null;
              setRecommending(false);
              setRecommendation(null);
              setActiveCourseId(null);
              setAddResult(null);
              setMessage(null);
              setMode(item.key);
            }}
            style={[styles.optionChip, selectedMode ? styles.optionChipOn : null]}>
            <Ionicons name={item.icon} size={13} color={selectedMode ? colors.onPrimary : colors.inkSoft} />
            <Text style={[styles.optionText, selectedMode ? styles.optionTextOn : null]}>{item.label}</Text>
          </PressableScale>
        );
      })}
    </View>
  );

  const liveStops = tab === 'ai'
    ? (activeCourse?.stops ?? []).map((stop) => ({ name: stop.name, region: stop.region ?? null }))
    : selectedPlaces.map((stop) => ({ name: stop.name, region: stop.region ?? null }));
  const liveTitle = tab === 'ai' ? activeCourse?.title ?? null : null;

  return (
    <View style={styles.screen}>
      <View style={[styles.header, { paddingTop: insets.top + spacing.sm }]}>
        <PressableScale hitSlop={8} accessibilityRole="button" accessibilityLabel="뒤로" onPress={requestClose} style={styles.back}>
          <Ionicons name="chevron-back" size={22} color={colors.ink} />
        </PressableScale>
        <View style={styles.headerText}>
          <Text style={styles.title}>코스 짜기</Text>
          <Text style={styles.subtitle}>
            {tab === 'ai'
              ? recommendation
                ? `${recommendation.region ?? '내 주변'} · 코스 ${recommendation.count}개`
                : '한 줄로 물으면 코스가 나와요'
              : '저장한 장소로 방문 순서를 정해요'}
          </Text>
        </View>
        <View style={styles.back} />
      </View>

      {/* 입구 두 개: 내 핀으로 짜기 | AI 추천 코스 */}
      <View style={styles.segmentWrap}>
        {(
          [
            { key: 'mine', label: '내 핀으로 짜기', icon: 'git-branch-outline' as const },
            { key: 'ai', label: 'AI 추천 코스', icon: 'sparkles-outline' as const },
          ] as const
        ).map((item) => {
          const on = tab === item.key;
          return (
            <PressableScale hitSlop={{ top: 4, bottom: 4 }}
              key={item.key}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              onPress={() => {
                if (tab === item.key) return;
                hapticLight('select');
                setTab(item.key);
                setMessage(null);
              }}
              containerStyle={styles.segmentSlot}
              style={[styles.segment, on ? styles.segmentOn : null]}
            >
              <Ionicons name={item.icon} size={15} color={on ? colors.ink : colors.inkSoft} />
              <Text style={[styles.segmentText, on ? styles.segmentTextOn : null]}>{item.label}</Text>
            </PressableScale>
          );
        })}
      </View>

      <ScrollView scrollEnabled={!dragging} keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.body, { paddingBottom: insets.bottom + 120 }]}>
        <View style={styles.optionCard}>
          <Text style={styles.sectionTitle}>이동 수단</Text>
          {travelModePicker}
        </View>
        <View style={[styles.mapCard, (tab === 'mine' ? selectedPlaces.length === 0 : !activeCourse) ? styles.mapCompact : null]}>
          {naver ? (
            <naver.NaverMapView locale="ko" style={styles.map} region={naverBounds(region)}
              locationOverlay={useCurrentLocation && start ? {
                isVisible: true, position: { latitude: start.lat, longitude: start.lng },
              } : undefined}>
              {visibleLine.length > 1 ? (
                <naver.NaverMapPolylineOverlay coords={visibleLine} color={colors.coralDark} width={4} />
              ) : null}
              {schematicPins.map((pin, index) => (
                <naver.NaverMapMarkerOverlay key={pin.id} {...pin.coordinate}
                  width={styles.orderPin.width} height={styles.orderPin.height}
                  anchor={{ x: 0.5, y: 1 }} caption={{ text: pin.title }}>
                  <View collapsable={false} style={styles.orderPin}>
                    <Text style={styles.orderPinText}>{index + 1}</Text>
                  </View>
                </naver.NaverMapMarkerOverlay>
              ))}
            </naver.NaverMapView>
          ) : (
            <RouteSchematicMap region={region} pins={schematicPins}
              line={visibleLine} />
          )}
          {tab === 'mine' && selectedPlaces.length === 0 ? (
            <View style={styles.mapEmpty}>
              <Ionicons name="git-branch-outline" size={18} color={colors.inkSoft} />
              <Text style={styles.mapEmptyText}>아래에서 장소를 고르면 지도에 순서대로 찍혀요.</Text>
            </View>
          ) : null}
          {tab === 'ai' && !activeCourse ? (
            <View style={styles.mapEmpty}>
              <Ionicons name="sparkles-outline" size={18} color={colors.inkSoft} />
              <Text style={styles.mapEmptyText}>코스를 고르면 지도에 순서 핀과 연결선이 펼쳐져요.</Text>
            </View>
          ) : null}
        </View>

        {/* 잠금화면·다이나믹 아일랜드 라이브 활동(#53): 오늘 코스를 잠금화면에 남긴다. */}
        {liveStops.length > 0 ? (
          <Button icon="phone-portrait-outline" label="잠금화면에 코스 띄우기" variant="ghost"
            onPress={() => {
              void startLiveActivity(courseActivityPlan({ title: liveTitle, stops: liveStops }))
                .then((result) => setMessage(liveActivityMessage(result)));
            }} />
        ) : null}
        {tab === 'mine' && plan ? (
          <FadeView style={styles.estimateCard} replayKey={`${plan.mode}:${plan.total.duration_min}:${plan.total.distance_m}`}>
            <View style={styles.estimateIcon}><Ionicons name="time-outline" size={19} color={colors.peanutDeep} /></View>
            <View style={styles.estimateText} accessibilityLiveRegion="polite">
              <Text style={styles.estimateLabel}>{plan.mode === 'transit' ? '이동 수단' : '예상 이동 시간'}</Text>
              <Text style={styles.headline}>{plan.mode_label}{plan.mode === 'transit' ? '' : ` ${formatDuration(plan.total.duration_min)}`}</Text>
              <Text style={styles.hint}>{plan.total.stop_count}곳 · 직선 거리 {formatDistance(plan.total.distance_m)}</Text>
              <Text style={styles.hint}>{plan.mode === 'transit' ? '노선·환승·시간은 구간별 길찾기에서 확인해요.' : '직선 거리와 이동 수단별 평균 속도로 계산했어요.'}</Text>
            </View>
          </FadeView>
        ) : null}

        {tab === 'mine' ? (
          <>
            <View style={styles.optionCard}>
              <Text style={styles.sectionTitle}>출발지</Text>
              <View style={styles.optionRow}>
                <PressableScale hitSlop={{ top: 4, bottom: 4 }}
                  accessibilityRole="button"
                  accessibilityState={{ selected: useCurrentLocation }}
                  onPress={() => {
                    if (!useCurrentLocation) resetPlan();
                    setUseCurrentLocation(true);
                  }}
                  style={[styles.optionChip, useCurrentLocation ? styles.optionChipOn : null]}
                >
                  <Ionicons name="navigate" size={13} color={useCurrentLocation ? colors.onPrimary : colors.inkSoft} />
                  <Text style={[styles.optionText, useCurrentLocation ? styles.optionTextOn : null]}>
                    {locating ? '위치 확인 중…' : CURRENT_LOCATION_LABEL}
                  </Text>
                </PressableScale>
                <PressableScale hitSlop={{ top: 4, bottom: 4 }}
                  accessibilityRole="button"
                  accessibilityState={{ selected: !useCurrentLocation }}
                  onPress={() => {
                    if (useCurrentLocation) resetPlan();
                    setUseCurrentLocation(false);
                  }}
                  style={[styles.optionChip, !useCurrentLocation ? styles.optionChipOn : null]}
                >
                  <Ionicons name="flag" size={13} color={!useCurrentLocation ? colors.onPrimary : colors.inkSoft} />
                  <Text style={[styles.optionText, !useCurrentLocation ? styles.optionTextOn : null]}>
                    첫 번째 고른 곳
                  </Text>
                </PressableScale>
              </View>

            </View>

            <View style={styles.listCard}>
              <View style={styles.listHead}>
                <Text style={styles.sectionTitle}>장소 고르기</Text>
                <Text accessibilityLiveRegion="polite" style={styles.listCount}>{selected.length}곳 선택</Text>
              </View>
              <View style={styles.placeSearchRow}>
                <Ionicons name="search-outline" size={18} color={colors.inkSoft} />
                <TextInput value={placeQuery} onChangeText={setPlaceQuery} placeholder="장소, 동네, 태그 검색"
                  placeholderTextColor={colors.inkFaint} accessibilityLabel="동선에 넣을 저장 장소 검색"
                  autoCorrect={false} returnKeyType="search" style={styles.placeSearchInput} />
                {placeQuery ? (
                  <Pressable hitSlop={10} accessibilityRole="button" accessibilityLabel="검색어 지우기" onPress={() => setPlaceQuery('')}>
                    <Ionicons name="close-circle" size={18} color={colors.inkSoft} />
                  </Pressable>
                ) : null}
              </View>
              <View style={styles.optionRow}>
                {[false, true].map((filter) => (
                  <PressableScale key={String(filter)} accessibilityRole="button" accessibilityState={{ selected: unvisitedOnly === filter }}
                    onPress={() => setUnvisitedOnly(filter)}
                    style={[styles.optionChip, unvisitedOnly === filter ? styles.optionChipOn : null]}>
                    <Text style={[styles.optionText, unvisitedOnly === filter ? styles.optionTextOn : null]}>{filter ? '가고 싶은 곳' : '전체'}</Text>
                  </PressableScale>
                ))}
              </View>
              {selected.length >= ROUTE_MAX_STOPS ? (
                <Text accessibilityLiveRegion="polite" style={styles.hint}>최대 {ROUTE_MAX_STOPS}곳을 골랐어요. 한 곳을 빼면 다른 장소를 넣을 수 있어요.</Text>
              ) : null}
              {loading ? (
                <View style={styles.loadingBox}>
                  <ActivityIndicator color={colors.accent} />
                </View>
              ) : places.length === 0 ? (
                <Text style={styles.emptyText}>좌표가 있는 저장 장소가 없어요. 먼저 장소를 담아 주세요.</Text>
              ) : placeResults.length === 0 ? (
                <Text style={styles.emptyText}>{placeQuery.trim() ? '검색 조건에 맞는 장소가 없어요.' : '가고 싶은 곳으로 표시한 장소가 없어요.'}</Text>
              ) : (
                placeResults.map((place) => {
                  const order = selected.indexOf(place.id);
                  const on = order >= 0;
                  const atLimit = !on && selected.length >= ROUTE_MAX_STOPS;
                  return (
                    <Pressable
                      key={place.id}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: on, disabled: atLimit }}
                      accessibilityLabel={`${place.name} 동선에 넣기`}
                      disabled={atLimit}
                      onPress={() => toggle(place.id)}
                      style={({ pressed }) => [styles.placeRow, pressed || atLimit ? styles.placePressed : null]}
                    >
                      <View style={[styles.check, on ? styles.checkOn : null]}>
                        {on ? <Pop trigger={order}><Text style={styles.checkText}>{order + 1}</Text></Pop> : null}
                      </View>
                      <Ionicons name={categoryIcon(place.category)} size={15} color={colors.inkSoft} />
                      <View style={styles.placeText}>
                        <Text style={styles.placeName} numberOfLines={1}>
                          {place.name}
                        </Text>
                        <Text style={styles.placeMeta} numberOfLines={1}>
                          {[place.region, place.address].filter(Boolean).join(' · ') || place.coord_label}
                        </Text>
                      </View>
                      {pairNote(place) ? <Text style={styles.placeNote}>{pairNote(place)}</Text> : null}
                    </Pressable>
                  );
                })
              )}
            </View>

            {!plan && selectedPlaces.length > 1 ? (
              <View style={styles.resultCard}>
                <Text style={styles.sectionTitle}>고른 방문 순서</Text>
                <RouteOrderList items={selectedPlaces} itemKey={(place) => place.id} itemName={(place) => place.name}
                  onMove={moveSelected} onDragging={setDragging}>
                  {(place, index) => (
                    <View style={styles.stopRow}>
                      <View style={styles.stopOrder}><Text style={styles.stopOrderText}>{index + 1}</Text></View>
                      <Text style={[styles.stopName, styles.stopBody]} numberOfLines={1}>{place.name}</Text>
                    </View>
                  )}
                </RouteOrderList>
                <Pressable accessibilityRole="button" disabled={planning} onPress={() => void planRoute(true)} style={styles.linkButton}>
                  <Text style={styles.linkText}>고른 순서로 동선 만들기</Text>
                </Pressable>
              </View>
            ) : null}

            {planning ? (
              <View style={styles.peanutCard}>
                <View style={styles.statusMark}>
                  <ActivityIndicator size="small" color={colors.accent} />
                </View>
                <View style={styles.peanutText}>
                  <Text style={styles.peanutTitle}>{'가장 짧은 순서를 찾고 있어요'}</Text>
                  <Text style={styles.peanutBody}>거리와 시간을 저울질해 동선을 정리하는 중이에요.</Text>
                </View>
              </View>
            ) : null}

            {plan ? (
              <FadeView style={styles.resultCard}>
                <Text style={styles.sectionTitle}>{manualOrder ? '내 방문 순서' : '추천 동선'}</Text>
                <Text style={styles.hint}>
                  {plan.mode_hint} · {manualOrder ? '정한 순서로 이동해요.' : plan.optimized ? '고른 순서보다 짧게 순서를 바꿨어요.' : '고른 순서가 이미 가까워요.'}
                </Text>
                <RouteOrderList items={plan.stops} itemKey={(stop) => stop.place_id} itemName={(stop) => stop.name}
                  onMove={moveStop} onDragging={setDragging}>
                  {(stop) => (
                  <View style={styles.stopRow}>
                    <View style={styles.stopOrder}>
                      <Text style={styles.stopOrderText}>{stop.order}</Text>
                    </View>
                    <View style={styles.stopBody}>
                      <Text style={styles.stopName} numberOfLines={1}>
                        {stop.name}
                      </Text>
                      <Text style={styles.stopMeta}>
                        {stop.order === 1 && !plan.start
                          ? '여기서 출발'
                          : legLabel(
                              stop.order === 1 ? null : stop.order - 1,
                              stop.order,
                              stop.segment_from_prev.distance_m,
                              plan.mode === 'transit' ? null : stop.segment_from_prev.duration_min,
                            )}
                      </Text>
                      <View style={styles.stopLinks}>
                        {stop.route_links ? (
                          <Pressable hitSlop={{ top: 8, bottom: 8 }}
                            accessibilityRole="link"
                            accessibilityLabel={`${stop.name} ${plan.mode === 'transit' ? '버스·지하철 경로 보기' : '길찾기'}`}
                            onPress={() => openStopDirections(stop.route_links, plan.mode === 'transit')}
                            style={styles.linkButton}
                          >
                            <Text style={styles.linkText}>{plan.mode === 'transit' ? '버스·지하철 경로 보기' : '길찾기'}</Text>
                          </Pressable>
                        ) : null}
                        {onOpenPlace ? (
                          <Pressable hitSlop={{ top: 8, bottom: 8 }}
                            accessibilityRole="button"
                            accessibilityLabel={`${stop.name} 상세 보기`}
                            onPress={() => {
                              const found = places.find((place) => place.id === stop.place_id);
                              if (found) onOpenPlace(found);
                            }}
                            style={styles.linkButton}
                          >
                            <Text style={styles.linkText}>상세</Text>
                          </Pressable>
                        ) : null}
                      </View>
                    </View>
                  </View>
                  )}
                </RouteOrderList>
                <Text style={styles.warning}>{plan.warning}</Text>
              </FadeView>
            ) : null}
          </>
        ) : (
          <>
            <View style={styles.aiCard}>
              <View style={styles.aiHead}>
                <View style={[styles.statusMark, styles.statusMarkSoft]}>
                  <Ionicons name="sparkles" size={18} color={colors.accentDark} accessible={false} />
                </View>
                <View style={styles.aiHeadText}>
                  <Text style={styles.sectionTitle}>어디로, 어떤 하루로?</Text>
                  <Text style={styles.aiHint}>동네와 분위기를 한 줄로 적어 주세요.</Text>
                </View>
              </View>
              <View style={styles.promptRow}>
                <TextInput
                  value={prompt}
                  onChangeText={setPrompt}
                  placeholder="예: 오늘 대전 둔산동 데이트 코스 짜줘"
                  placeholderTextColor={colors.inkFaint}
                  style={styles.promptInput}
                  returnKeyType="search"
                  onSubmitEditing={() => void recommend()}
                  accessibilityLabel="코스 추천 요청"
                  maxLength={200}
                />
                <PressableScale
                  accessibilityRole="button"
                  accessibilityLabel="코스 추천 받기"
                  accessibilityState={{ busy: recommending }}
                  onPress={() => void recommend()}
                  disabled={recommending}
                  style={[styles.promptButton, recommending ? styles.promptButtonOff : null]}
                >
                  {recommending ? (
                    <ActivityIndicator size="small" color={colors.onPrimary} />
                  ) : (
                    <Ionicons name="sparkles" size={18} color={colors.onPrimary} />
                  )}
                </PressableScale>
              </View>

              <Text style={styles.chipLabel}>테마 한 번으로</Text>
              <View style={styles.optionRow}>
                {THEME_CHIPS.map((chip) => {
                  const on = themeChip === chip.label;
                  return (
                    <PressableScale hitSlop={{ top: 4, bottom: 4 }}
                      key={chip.label}
                      accessibilityRole="button"
                      accessibilityState={{ selected: on }}
                      onPress={() => {
                        hapticLight('select');
                        setThemeChip(chip.label);
                        void recommend({ theme: chip.label });
                      }}
                      style={[styles.themeChip, on ? styles.themeChipOn : null]}
                    >
                      <Ionicons name={chip.icon} size={13} color={on ? colors.peanutDeep : colors.inkSoft} />
                      <Text style={[styles.themeChipText, on ? styles.themeChipTextOn : null]}>{chip.label}</Text>
                    </PressableScale>
                  );
                })}
              </View>

              {regionChips.length > 0 ? (
                <>
                  <Text style={styles.chipLabel}>자주 담은 동네</Text>
                  <View style={styles.optionRow}>
                    {regionChips.map((regionName) => (
                      <PressableScale hitSlop={{ top: 5, bottom: 5 }}
                        key={regionName}
                        accessibilityRole="button"
                        accessibilityLabel={`${regionName} 코스 추천`}
                        onPress={() => {
                          hapticLight('select');
                          void recommend({
                            region: regionName,
                            theme: themeChip,
                            promptText: `${regionName} ${themeChip ?? '데이트'} 코스 짜줘`,
                          });
                        }}
                        style={styles.regionChip}
                      >
                        <Ionicons name="location-outline" size={13} color={colors.inkSoft} />
                        <Text style={styles.regionChipText}>{regionName}</Text>
                      </PressableScale>
                    ))}
                  </View>
                </>
              ) : null}
            </View>

            {recommending ? (
              <View style={styles.peanutCard}>
                <View style={styles.statusMark}>
                  <ActivityIndicator size="small" color={colors.accent} />
                </View>
                <View style={styles.peanutText}>
                  <Text style={styles.peanutTitle}>동네와 취향을 읽고 있어요</Text>
                  <Text style={styles.peanutBody}>저장한 곳과 주변 장소를 모아 서로 다른 코스를 짜는 중이에요.</Text>
                </View>
              </View>
            ) : null}

            {recommendation?.courses.map((course, index) => {
              const active = course.id === activeCourseId;
              const tone = themeTone(course.theme, colors);
              return (
                <Stagger key={course.id} index={index}>
                  <PressableScale
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    accessibilityLabel={`${course.title}, ${courseMeta(course, mode === 'transit')}`}
                    onPress={() => {
                      hapticLight('tap');
                      setActiveCourseId(course.id);
                      setAddResult(null);
                    }}
                    style={[styles.courseCard, active ? styles.courseCardOn : null]}
                  >
                    <View style={styles.courseHead}>
                      <View style={[styles.themeBadge, { backgroundColor: tone.background }]}>
                        <Text style={[styles.themeBadgeText, { color: tone.text }]}>{course.theme_label}</Text>
                      </View>
                      <Text style={styles.courseTitle} numberOfLines={1}>
                        {course.title}
                      </Text>
                      <Ionicons
                        name={active ? 'checkmark-circle' : 'ellipse-outline'}
                        size={19}
                        color={active ? colors.ink : colors.inkFaint}
                      />
                    </View>
                    <Text style={styles.courseDescription} numberOfLines={2}>
                      {course.description}
                    </Text>
                    <Text style={styles.courseStops} numberOfLines={1}>
                      {course.stops.map((stop) => stop.name).join(' → ')}
                    </Text>
                    <View style={styles.courseMetaRow}>
                      <Text style={styles.courseMeta}>{courseMeta(course, mode === 'transit')}</Text>
                      {course.total.new_count > 0 ? (
                        <Text style={styles.courseNew}>새 장소 {course.total.new_count}</Text>
                      ) : (
                        <Text style={styles.courseSaved}>내 지도에서만</Text>
                      )}
                    </View>
                  </PressableScale>
                </Stagger>
              );
            })}

            {recommendation && recommendation.courses.length === 0 && !recommending ? (
              <View style={styles.emptyBox}>
                <View style={[styles.statusMark, styles.statusMarkSoft]}>
                  <Ionicons name="map-outline" size={20} color={colors.inkSoft} accessible={false} />
                </View>
                <Text style={styles.emptyTitle}>코스를 찾지 못했어요</Text>
                <Text style={styles.emptyBody}>
                  {recommendation.warnings[0] ?? '동네 이름을 넣어 다시 물어봐 주세요.'}
                </Text>
              </View>
            ) : null}

            {activeCourse ? (
              <View style={styles.resultCard}>
                <View style={styles.resultHead}>
                  <View style={styles.resultHeadText}>
                    <Text style={styles.sectionTitle}>{activeCourse.title}</Text>
                    <Text style={styles.hint}>{activeCourse.description}</Text>
                  </View>
                  <Ionicons name="checkmark-circle" size={26} color={colors.mintDeep} accessible={false} />
                </View>
                {activeCourse.stops.map((stop, index) => {
                  const previous = activeCourse.stops[index - 1];
                  const links = previous ? routeLegLinks(previous, stop, mode, appName) : stop.links;
                  return (
                  <View key={`${stop.order}-${stop.name}`} style={styles.stopRow}>
                    <View style={[styles.stopOrder, stop.is_saved ? null : styles.stopOrderNew]}>
                      <Text style={styles.stopOrderText}>{stop.order}</Text>
                    </View>
                    <View style={styles.stopBody}>
                      <View style={styles.stopNameRow}>
                        <Text style={styles.stopName} numberOfLines={1}>
                          {stop.name}
                        </Text>
                        <Text style={[styles.stopBadge, stop.is_saved ? styles.stopBadgeSaved : styles.stopBadgeNew]}>
                          {stop.is_saved ? '내 지도' : '새 장소'}
                        </Text>
                      </View>
                      <Text style={styles.stopMeta} numberOfLines={1}>
                        {[stop.category, stop.address].filter(Boolean).join(' · ')}
                      </Text>
                      <View style={styles.stopLinks}>
                        {links ? (
                          <Pressable hitSlop={{ top: 8, bottom: 8 }}
                            accessibilityRole="link"
                            accessibilityLabel={`${stop.name} ${mode === 'transit' ? '버스·지하철 경로 보기' : '길찾기'}`}
                            onPress={() => openStopDirections(links, mode === 'transit')}
                            style={styles.linkButton}
                          >
                            <Text style={styles.linkText}>{mode === 'transit' ? '버스·지하철 경로 보기' : '길찾기'}</Text>
                          </Pressable>
                        ) : null}
                        {stop.is_saved && stop.place_id && onOpenPlace ? (
                          <Pressable hitSlop={{ top: 8, bottom: 8 }}
                            accessibilityRole="button"
                            accessibilityLabel={`${stop.name} 상세 보기`}
                            onPress={() => {
                              const found = places.find((place) => place.id === stop.place_id);
                              if (found) onOpenPlace(found);
                            }}
                            style={styles.linkButton}
                          >
                            <Text style={styles.linkText}>상세</Text>
                          </Pressable>
                        ) : null}
                      </View>
                    </View>
                  </View>
                  );
                })}

                {activeCourse.total.new_count > 0 ? (
                  <Button
                    labelStyle={styles.buttonLabel}
                    label={`이 코스 내 지도에 한꺼번에 담기 (${activeCourse.total.new_count}곳)`}
                    onPress={() => void addCourseToMap()}
                    loading={adding}
                    disabled={adding}
                    icon="download-outline"
                  />
                ) : (
                  <Text style={styles.allSaved}>이 코스는 모두 내 지도에 있어요.</Text>
                )}
                {addResult ? <Text style={styles.addResult}>{addResult}</Text> : null}
                <Text style={styles.warning}>
                  {mode === 'transit' ? '방문 순서는 거리 기준이에요. 노선·환승·시간은 구간별 길찾기에서 확인해요.'
                    : recommendation?.warning ?? '직선 거리와 평균 속도로 계산한 어림값이에요.'}
                </Text>
              </View>
            ) : null}

            {recommendation && recommendation.warnings.length > 0 ? (
              <View style={styles.noteCard}>
                {recommendation.warnings.slice(0, 2).map((warningText) => (
                  <Text key={warningText} style={styles.noteText}>
                    · {warningText}
                  </Text>
                ))}
              </View>
            ) : null}
          </>
        )}

        {message ? <Text style={styles.error}>{message}</Text> : null}
      </ScrollView>

      {tab === 'mine' ? (
        <View style={[styles.footer, { paddingBottom: insets.bottom + spacing.md }]}>
          {notice ? <Text style={styles.footerHint}>{notice}</Text> : null}
          <Button
            label={plan ? '다시 추천' : '동선 추천받기'}
            labelStyle={styles.buttonLabel}
            onPress={() => void planRoute()}
            loading={planning}
            disabled={!canPlanRoute(selected.length) || planning}
          />
        </View>
      ) : null}
    </View>
  );
}

/** 카드에 함께 보여 줄 한줄 메모(너무 길면 줄인다). */
function pairNote(place: Place): string | null {
  const note = (place.note || '').trim();
  return note ? (note.length > 18 ? `${note.slice(0, 18)}…` : note) : null;
}


const regular = { fontWeight: '400' as const };
const medium = { fontWeight: '500' as const };
const strong = { fontWeight: '600' as const };
const type = {
  ...typography,
  title: { fontSize: 21, lineHeight: 29, letterSpacing: -0.25 },
  subtitle: { fontSize: 17, lineHeight: 24, letterSpacing: -0.15 },
  small: { fontSize: 14, lineHeight: 21 },
  micro: { fontSize: 12, lineHeight: 18 },
};

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.sm,
  },
  back: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  headerText: { flex: 1, alignItems: 'center', gap: 1 },
  title: { ...type.subtitle, ...strong, color: colors.ink },
  subtitle: { ...type.micro, ...regular, color: colors.inkFaint },
  segmentWrap: {
    flexDirection: 'row',
    gap: 4,
    marginHorizontal: spacing.lg,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  segmentSlot: { flex: 1 },
  segment: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    minHeight: 44,
    borderBottomWidth: 2,
    borderBottomColor: 'transparent',
  },
  segmentOn: { borderBottomColor: colors.peanut },
  segmentText: { ...type.small, ...medium, color: colors.inkSoft },
  segmentTextOn: { color: colors.ink, ...strong },
  body: { padding: spacing.lg, gap: spacing.lg },
  statusMark: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.peanutSoft,
  },
  statusMarkSoft: { backgroundColor: colors.card },
  peanutCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.peanutSoft,
  },
  peanutText: { flex: 1, gap: 3 },
  peanutTitle: { ...type.subtitle, ...strong, color: colors.ink },
  peanutBody: { ...type.small, ...regular, color: colors.inkSoft, lineHeight: 19 },
  resultHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  resultHeadText: { flex: 1, gap: 2 },
  mapCard: {
    height: 212,
    borderRadius: radius.lg,
    overflow: 'hidden',
    backgroundColor: colors.surfaceMuted,
  },
  mapCompact: { height: 112 },
  map: { flex: 1 },
  mapEmpty: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    // 야간 팔레트에서도 지도 위 안내가 읽히게 테마 면을 쓴다(투명도는 살짝).
    backgroundColor: colors.surface,
    opacity: 0.94,
  },
  mapEmptyText: { ...type.small, ...regular, color: colors.inkSoft },
  orderPin: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: colors.coralDark,
    borderWidth: 2,
    borderColor: colors.onPrimary,
    alignItems: 'center',
    justifyContent: 'center',
    ...shadow.card,
  },
  orderPinText: { ...type.small, ...strong, color: colors.onPrimary },
  optionCard: { gap: spacing.sm, paddingBottom: spacing.sm, borderBottomWidth: 1, borderBottomColor: colors.line },
  sectionTitle: { ...type.subtitle, ...strong, color: colors.ink },
  optionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: spacing.xs },
  optionChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceMuted,
    minHeight: 36,
  },
  optionChipOn: { backgroundColor: colors.peanutSoft },
  optionText: { ...type.small, ...medium, color: colors.inkSoft },
  optionTextOn: { color: colors.peanutDeep, ...strong },
  listCard: { gap: spacing.sm },
  listHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  placeSearchRow: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, borderRadius: radius.md, backgroundColor: colors.surfaceMuted },
  placeSearchInput: { ...type.body, ...regular, flex: 1, minWidth: 0, color: colors.ink, paddingVertical: 0 },
  estimateCard: { flexDirection: 'row', gap: spacing.md, alignItems: 'center', paddingHorizontal: spacing.sm, paddingBottom: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.line },
  estimateIcon: { width: 40, height: 40, borderRadius: radius.pill, backgroundColor: colors.peanutSoft, alignItems: 'center', justifyContent: 'center' },
  estimateText: { flex: 1, gap: 2 },
  estimateLabel: { ...type.micro, ...regular, color: colors.inkSoft },
  listCount: { ...type.micro, ...regular, color: colors.inkFaint },
  loadingBox: { paddingVertical: spacing.xl, alignItems: 'center' },
  emptyText: { ...type.small, ...regular, color: colors.inkSoft, paddingVertical: spacing.md },
  placeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: 9,
    minHeight: touchSize,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  placePressed: { opacity: 0.75 },
  check: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: colors.lineStrong,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
  },
  checkOn: { backgroundColor: colors.peanutSoft, borderColor: colors.peanutSoft },
  checkText: { ...type.micro, ...strong, color: colors.peanutDeep },
  placeText: { flex: 1, minWidth: 0 },
  placeName: { ...type.small, ...medium, color: colors.ink },
  placeMeta: { ...type.micro, ...regular, color: colors.inkFaint },
  placeNote: { ...type.micro, ...regular, color: colors.inkSoft, maxWidth: 90 },
  resultCard: { gap: spacing.sm },
  headline: { ...type.title, ...strong, color: colors.ink, fontSize: 24, lineHeight: 32 },
  buttonLabel: { ...type.body, ...medium },
  hint: { ...type.micro, ...regular, color: colors.inkSoft },
  stopRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm, paddingVertical: spacing.sm, borderBottomWidth: 1, borderBottomColor: colors.line },
  stopOrder: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: colors.coralSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stopOrderNew: { backgroundColor: colors.peanutSoft },
  stopOrderText: { ...type.micro, ...strong, color: colors.coralDark },
  stopBody: { flex: 1, gap: 2 },
  stopNameRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  stopName: { ...type.small, ...medium, color: colors.ink, flexShrink: 1 },
  stopMeta: { ...type.micro, ...regular, color: colors.inkSoft },
  stopBadge: {
    ...type.micro, ...regular,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 6,
    overflow: 'hidden',
  },
  stopBadgeSaved: { color: colors.mintDeep, backgroundColor: colors.mintSoft },
  stopBadgeNew: { color: colors.peanutDeep, backgroundColor: colors.peanutSoft },
  stopLinks: { flexDirection: 'row', gap: 6, marginTop: 2 },
  linkButton: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceMuted,
    minHeight: 26,
    justifyContent: 'center',
  },
  linkText: { ...type.micro, ...medium, color: colors.ink },
  warning: { ...type.micro, ...regular, color: colors.inkFaint, marginTop: spacing.xs },
  error: { ...type.small, ...regular, color: colors.danger },
  footer: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    gap: 6,
    backgroundColor: colors.bg,
    borderTopWidth: 1,
    borderTopColor: colors.line,
  },
  footerHint: { ...type.micro, ...regular, color: colors.inkFaint, textAlign: 'center' },
  // --- AI 추천 코스 ---
  aiCard: {
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  aiHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  aiHeadText: { flex: 1, gap: 2 },
  aiHint: { ...type.micro, ...regular, color: colors.inkSoft },
  promptRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: 2 },
  promptInput: {
    flex: 1,
    minHeight: 48,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    fontSize: 15,
    color: colors.ink,
  },
  promptButton: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  promptButtonOff: { opacity: 0.6 },
  chipLabel: { ...type.micro, ...strong, color: colors.inkFaint, marginTop: 4 },
  themeChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    minHeight: 36,
  },
  themeChipOn: { backgroundColor: colors.peanutSoft },
  themeChipText: { ...type.small, ...strong, color: colors.inkSoft },
  themeChipTextOn: { color: colors.peanutDeep, ...strong },
  regionChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    minHeight: 34,
  },
  regionChipText: { ...type.micro, ...strong, color: colors.inkSoft },
  courseCard: {
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: 6,
    borderWidth: 1.5,
    borderColor: 'transparent',
  },
  courseCardOn: { borderColor: colors.ink, backgroundColor: colors.surface },
  courseHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  themeBadge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: radius.pill },
  themeBadgeText: { ...type.micro, ...strong },
  courseTitle: { ...type.subtitle, ...strong, color: colors.ink, flex: 1 },
  courseDescription: { ...type.small, ...regular, color: colors.inkSoft, lineHeight: 19 },
  courseStops: { ...type.micro, ...regular, color: colors.inkFaint },
  courseMetaRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  courseMeta: { ...type.micro, ...strong, color: colors.inkSoft },
  courseNew: { ...type.micro, ...strong, color: colors.peanutDeep },
  courseSaved: { ...type.micro, ...strong, color: colors.mintDeep },
  emptyBox: {
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.xl,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.card,
  },
  emptyTitle: { ...type.subtitle, ...strong, color: colors.ink },
  emptyBody: { ...type.small, ...regular, color: colors.inkSoft, textAlign: 'center', lineHeight: 19 },
  allSaved: { ...type.small, ...strong, color: colors.mintDeep, textAlign: 'center' },
  addResult: { ...type.small, ...regular, color: colors.inkSoft, textAlign: 'center' },
  noteCard: {
    backgroundColor: colors.surfaceMuted,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: 3,
  },
  noteText: { ...type.micro, ...regular, color: colors.inkSoft, lineHeight: 16 },
});
