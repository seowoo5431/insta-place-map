import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import MapView, { Marker, Polyline } from 'react-native-maps';
import { Ionicons } from '@expo/vector-icons';
import * as Location from 'expo-location';

import type { ApiClient } from '../api/client';
import { ApiError, toUserMessage } from '../api/client';
import type {
  Course,
  CourseRecommendResponse,
  CourseThemeLabel,
  Place,
  RouteMode,
  RoutePlan,
  RouteStartPoint,
} from '../api/types';
import { categoryIcon } from '../components/PlaceCard';
import { Button } from '../components/Button';
import { PressableScale } from '../components/PressableScale';
import { Stagger } from '../components/Stagger';
import { colors, radius, shadow, spacing, touchSize, typography } from '../theme';import { openRouteLink } from '../utils/mapLinks';
import { useAndroidBack } from '../hooks/useAndroidBack';
import { PeanutCharacter } from '../components/PeanutCharacter';
import { useMotionPreference } from '../hooks/useMotionPreference';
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
  polylineCoordinates,
  routeHeadline,
  routeSelectionNotice,
} from '../utils/routePlan';

export interface RoutePlannerScreenProps {
  api: ApiClient;
  /** 장소 목록을 새로 읽을 때 쓰는 신호(저장·수정이 일어나면 오른다). */
  revision: number;
  onClose: () => void;
  /** 결과에서 장소를 눌렀을 때 상세를 연다(없으면 아무 것도 하지 않는다). */
  onOpenPlace?: (place: Place) => void;
  /** AI 코스를 내 지도에 담은 뒤 목록을 새로 읽게 한다. */
  onSaved?: () => void;
}

type PlannerTab = 'mine' | 'ai';

/** AI 코스 테마 칩. 서버 모델의 라벨과 같다. */
const THEME_CHIPS: { label: CourseThemeLabel; icon: keyof typeof Ionicons.glyphMap }[] = [
  { label: '데이트', icon: 'heart-outline' },
  { label: '카페투어', icon: 'cafe-outline' },
  { label: '맛집탐방', icon: 'restaurant-outline' },
  { label: '저녁술집', icon: 'wine-outline' },
  { label: '혼자산책', icon: 'walk-outline' },
];

const THEME_TONE: Record<string, { background: string; text: string }> = {
  date: { background: colors.coralSoft, text: colors.coralDark },
  cafe: { background: colors.peanutSoft, text: colors.peanutDeep },
  food: { background: colors.mintSoft, text: colors.mintDeep },
  drinks: { background: colors.grapeSoft, text: colors.grape },
  walk: { background: colors.surfaceMuted, text: colors.inkSoft },
};

const SEOUL = { latitude: 37.5563, longitude: 126.97, latitudeDelta: 0.08, longitudeDelta: 0.08 };

/** `2.4km · 도보 18분`처럼 코스 한 줄. */
function courseMeta(course: Pick<Course, 'total' | 'mode_label'>): string {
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
export function RoutePlannerScreen({ api, revision, onClose, onOpenPlace, onSaved }: RoutePlannerScreenProps) {
  const insets = useSafeAreaInsets();
  const motion = useMotionPreference();
  const [tab, setTab] = useState<PlannerTab>('mine');
  const [places, setPlaces] = useState<Place[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<string[]>([]);
  const [mode, setMode] = useState<RouteMode>('walk');
  const [useCurrentLocation, setUseCurrentLocation] = useState(true);
  const [start, setStart] = useState<RouteStartPoint | null>(null);
  const [locating, setLocating] = useState(false);
  const [plan, setPlan] = useState<RoutePlan | null>(null);
  const [planning, setPlanning] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  // AI 코스 추천
  const [prompt, setPrompt] = useState('');
  const [themeChip, setThemeChip] = useState<CourseThemeLabel | null>(null);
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
    let cancelled = false;
    setLoading(true);
    void api
      .listPlaces({ limit: 300 })
      .then((response) => {
        if (cancelled) return;
        setPlaces(response.items.filter((place) => place.has_coords));
      })
      .catch((error) => {
        if (!cancelled) setMessage(toUserMessage(error));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [api, revision]);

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

  const toggle = useCallback((placeId: string) => {
    setPlan(null);
    setSelected((current) => {
      if (current.includes(placeId)) return current.filter((id) => id !== placeId);
      if (current.length >= ROUTE_MAX_STOPS) return current;
      return [...current, placeId];
    });
  }, []);

  const planRoute = useCallback(async () => {
    if (planning || !canPlanRoute(selected.length)) return;
    planAbort.current?.abort();
    const controller = new AbortController();
    planAbort.current = controller;
    setPlanning(true);
    setMessage(null);
    try {
      const result = await api.planRoute(
        buildRouteInput(selected, { start: useCurrentLocation ? start : null, mode }),
        { signal: controller.signal },
      );
      setPlan(result);
      hapticLight('success');
    } catch (error) {
      // 내가 끊었거나 화면을 닫아서 생긴 오류는 조용히 넘긴다.
      if (!(error instanceof ApiError && error.code === 'aborted')) setMessage(toUserMessage(error));
    } finally {
      if (planAbort.current === controller) {
        planAbort.current = null;
        setPlanning(false);
      }
    }
  }, [api, mode, planning, selected, start, useCurrentLocation]);

  const selectedPlaces = useMemo(
    () => selected.map((id) => places.find((place) => place.id === id)).filter((place): place is Place => Boolean(place)),
    [places, selected],
  );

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
          mode,
          limit: 3,
        }, { signal: controller.signal });
        setRecommendation(result);
        setActiveCourseId(result.courses[0]?.id ?? null);
        hapticLight(result.courses.length > 0 ? 'success' : 'warning');
        if (result.courses.length === 0) setMessage(result.warnings[0] ?? '이 동네 코스를 찾지 못했어요.');
      } catch (error) {
        if (!(error instanceof ApiError && error.code === 'aborted')) setMessage(toUserMessage(error));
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
   * 화면 닫기: 고른 장소나 만든 코스가 있으면 한 번 확인한다(실수로 닫아 작업을 잃지 않게).
   * 기기 뒤로가기·헤더 뒤로가기 모두 이 문을 지난다.
   */
  const requestClose = useCallback(() => {
    const hasWork = selected.length > 0 || Boolean(plan) || Boolean(activeCourseId);
    if (!hasWork) {
      closeScreen();
      return;
    }
    confirmAction({
      title: '만든 동선을 닫을까요?',
      message: '고른 장소와 계산한 동선은 저장되지 않아요.',
      confirmLabel: '닫기',
      cancelLabel: '계속 짜기',
      destructive: false,
      onConfirm: closeScreen,
    });
  }, [activeCourseId, closeScreen, plan, selected.length]);

  // 안드로이드 기기 뒤로가기도 헤더 '뒤로'와 같은 문(확인 포함)을 지난다.
  useAndroidBack(requestClose);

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

  const notice = routeSelectionNotice(selected.length);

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
              : `저장한 곳 ${selected.length}곳 고름`}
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
              style={[styles.segment, on ? styles.segmentOn : null]}
            >
              <Ionicons name={item.icon} size={15} color={on ? colors.onPrimary : colors.inkSoft} />
              <Text style={[styles.segmentText, on ? styles.segmentTextOn : null]}>{item.label}</Text>
            </PressableScale>
          );
        })}
      </View>

      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.body, { paddingBottom: insets.bottom + 120 }]}>
        <View style={styles.mapCard}>
          <MapView style={styles.map} region={region} toolbarEnabled={false} showsUserLocation={useCurrentLocation}>
            {tab === 'ai' && activeCourse
              ? activeCourse.stops.map((stop) => (
                  <Marker
                    key={`${stop.order}-${stop.name}`}
                    coordinate={{ latitude: stop.lat, longitude: stop.lng }}
                    anchor={{ x: 0.5, y: 1 }}
                    title={`${stop.order}. ${stop.name}`}
                  >
                    <View style={[styles.orderPin, stop.is_saved ? null : styles.orderPinNew]}>
                      <Text style={styles.orderPinText}>{stop.order}</Text>
                    </View>
                  </Marker>
                ))
              : tab === 'mine' && plan
                ? plan.stops.map((stop) => (
                    <Marker
                      key={`${stop.place_id}-${stop.order}`}
                      coordinate={{ latitude: stop.lat, longitude: stop.lng }}
                      anchor={{ x: 0.5, y: 1 }}
                      title={`${stop.order}. ${stop.name}`}
                    >
                      <View style={styles.orderPin}>
                        <Text style={styles.orderPinText}>{stop.order}</Text>
                      </View>
                    </Marker>
                  ))
                : tab === 'mine'
                  ? selectedPlaces.map((place, index) => (
                      <Marker
                        key={place.id}
                        coordinate={{ latitude: place.lat as number, longitude: place.lng as number }}
                        anchor={{ x: 0.5, y: 1 }}
                        title={place.name}
                      >
                        <View style={[styles.orderPin, styles.orderPinIdle]}>
                          <Text style={styles.orderPinText}>{index + 1}</Text>
                        </View>
                      </Marker>
                    ))
                  : null}
            {tab === 'ai' && activeCourse ? (
              <Polyline
                coordinates={polylineCoordinates({ polyline: activeCourse.polyline })}
                strokeColor={colors.coralDark}
                strokeWidth={4}
                lineJoin="round"
                lineCap="round"
              />
            ) : tab === 'mine' && plan ? (
              <Polyline
                coordinates={polylineCoordinates(plan)}
                strokeColor={colors.coralDark}
                strokeWidth={4}
                lineJoin="round"
                lineCap="round"
              />
            ) : null}
          </MapView>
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

        {tab === 'mine' ? (
          <>
            <View style={styles.optionCard}>
              <Text style={styles.sectionTitle}>출발지</Text>
              <View style={styles.optionRow}>
                <PressableScale hitSlop={{ top: 4, bottom: 4 }}
                  accessibilityRole="button"
                  accessibilityState={{ selected: useCurrentLocation }}
                  onPress={() => setUseCurrentLocation(true)}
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
                  onPress={() => setUseCurrentLocation(false)}
                  style={[styles.optionChip, !useCurrentLocation ? styles.optionChipOn : null]}
                >
                  <Ionicons name="flag" size={13} color={!useCurrentLocation ? colors.onPrimary : colors.inkSoft} />
                  <Text style={[styles.optionText, !useCurrentLocation ? styles.optionTextOn : null]}>
                    첫 번째 고른 곳
                  </Text>
                </PressableScale>
              </View>

              <Text style={styles.sectionTitle}>이동 수단</Text>
              <View style={styles.optionRow}>
                {ROUTE_MODES.map((item) => {
                  const on = mode === item.key;
                  return (
                    <PressableScale hitSlop={{ top: 4, bottom: 4 }}
                      key={item.key}
                      accessibilityRole="button"
                      accessibilityState={{ selected: on }}
                      onPress={() => {
                        setMode(item.key);
                        setPlan(null);
                      }}
                      style={[styles.optionChip, on ? styles.optionChipOn : null]}
                    >
                      <Ionicons name={item.icon} size={13} color={on ? colors.onPrimary : colors.inkSoft} />
                      <Text style={[styles.optionText, on ? styles.optionTextOn : null]}>{item.label}</Text>
                    </PressableScale>
                  );
                })}
              </View>
            </View>

            <View style={styles.listCard}>
              <View style={styles.listHead}>
                <Text style={styles.sectionTitle}>장소 고르기</Text>
                <Text style={styles.listCount}>{places.length}곳</Text>
              </View>
              {loading ? (
                <View style={styles.loadingBox}>
                  <ActivityIndicator color={colors.accent} />
                </View>
              ) : places.length === 0 ? (
                <Text style={styles.emptyText}>좌표가 있는 저장 장소가 없어요. 먼저 장소를 담아 주세요.</Text>
              ) : (
                places.map((place) => {
                  const order = selected.indexOf(place.id);
                  const on = order >= 0;
                  return (
                    <Pressable
                      key={place.id}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: on }}
                      accessibilityLabel={`${place.name} 동선에 넣기`}
                      onPress={() => toggle(place.id)}
                      style={({ pressed }) => [styles.placeRow, pressed ? styles.placePressed : null]}
                    >
                      <View style={[styles.check, on ? styles.checkOn : null]}>
                        {on ? <Text style={styles.checkText}>{order + 1}</Text> : null}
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

            {planning ? (
              <View style={styles.peanutCard}>
                <PeanutCharacter state="searching" size={72} animated={motion.animated} />
                <View style={styles.peanutText}>
                  <Text style={styles.peanutTitle}>{'가장 짧은 순서를 찾고 있어요'}</Text>
                  <Text style={styles.peanutBody}>거리와 시간을 저울질해 동선을 정리하는 중이에요.</Text>
                </View>
              </View>
            ) : null}

            {plan ? (
              <View style={styles.resultCard}>
                <View style={styles.resultHead}>
                  <View style={styles.resultHeadText}>
                    <Text style={styles.sectionTitle}>추천 동선</Text>
                    <Text style={styles.headline}>{routeHeadline(plan)}</Text>
                  </View>
                  <PeanutCharacter state="planting" size={64} animated={motion.animated} />
                </View>
                <Text style={styles.hint}>
                  {plan.mode_hint} · {plan.optimized ? '고른 순서보다 짧게 순서를 바꿨어요.' : '고른 순서가 이미 가까워요.'}
                </Text>
                {plan.stops.map((stop) => (
                  <View key={stop.place_id} style={styles.stopRow}>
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
                              stop.segment_from_prev.duration_min,
                            )}
                      </Text>
                      <View style={styles.stopLinks}>
                        {stop.route_links ? (
                          <>
                            <Pressable hitSlop={{ top: 8, bottom: 8 }}
                              accessibilityRole="link"
                              accessibilityLabel={`${stop.name} 카카오맵 길찾기`}
                              onPress={() =>
                                stop.route_links &&
                                void openRouteLink(stop.route_links.kakao, {
                                  canOpenURL: (url) => Linking.canOpenURL(url),
                                  openURL: (url) => Linking.openURL(url),
                                }).catch(() => setMessage('지도 앱을 열지 못했어요.'))
                              }
                              style={styles.linkButton}
                            >
                              <Text style={styles.linkText}>카카오맵</Text>
                            </Pressable>
                            <Pressable hitSlop={{ top: 8, bottom: 8 }}
                              accessibilityRole="link"
                              accessibilityLabel={`${stop.name} 네이버지도 길찾기`}
                              onPress={() =>
                                stop.route_links &&
                                void openRouteLink(stop.route_links.naver, {
                                  canOpenURL: (url) => Linking.canOpenURL(url),
                                  openURL: (url) => Linking.openURL(url),
                                }).catch(() => setMessage('지도 앱을 열지 못했어요.'))
                              }
                              style={styles.linkButton}
                            >
                              <Text style={styles.linkText}>네이버지도</Text>
                            </Pressable>
                          </>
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
                ))}
                <Text style={styles.warning}>{plan.warning}</Text>
              </View>
            ) : null}
          </>
        ) : (
          <>
            <View style={styles.aiCard}>
              <View style={styles.aiHead}>
                <PeanutCharacter state="idle" size={44} animated={motion.animated} />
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
                <PeanutCharacter state="searching" size={72} animated={motion.animated} />
                <View style={styles.peanutText}>
                  <Text style={styles.peanutTitle}>동네와 취향을 읽고 있어요</Text>
                  <Text style={styles.peanutBody}>저장한 곳과 주변 장소를 모아 서로 다른 코스를 짜는 중이에요.</Text>
                </View>
              </View>
            ) : null}

            {recommendation?.courses.map((course, index) => {
              const active = course.id === activeCourseId;
              const tone = THEME_TONE[course.theme] ?? THEME_TONE.walk!;
              return (
                <Stagger key={course.id} index={index}>
                  <PressableScale
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    accessibilityLabel={`${course.title}, ${courseMeta(course)}`}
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
                      <Text style={styles.courseMeta}>{courseMeta(course)}</Text>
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
                <PeanutCharacter state="idle" size={characterInline} animated={motion.animated} />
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
                  <PeanutCharacter state="planting" size={56} animated={motion.animated} />
                </View>
                {activeCourse.stops.map((stop) => (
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
                        {stop.links ? (
                          <>
                            <Pressable hitSlop={{ top: 8, bottom: 8 }}
                              accessibilityRole="link"
                              accessibilityLabel={`${stop.name} 카카오맵`}
                              onPress={() =>
                                void openRouteLink(stop.links!.kakao, {
                                  canOpenURL: (url) => Linking.canOpenURL(url),
                                  openURL: (url) => Linking.openURL(url),
                                }).catch(() => setMessage('지도 앱을 열지 못했어요.'))
                              }
                              style={styles.linkButton}
                            >
                              <Text style={styles.linkText}>카카오맵</Text>
                            </Pressable>
                            <Pressable hitSlop={{ top: 8, bottom: 8 }}
                              accessibilityRole="link"
                              accessibilityLabel={`${stop.name} 네이버지도`}
                              onPress={() =>
                                void openRouteLink(stop.links!.naver, {
                                  canOpenURL: (url) => Linking.canOpenURL(url),
                                  openURL: (url) => Linking.openURL(url),
                                }).catch(() => setMessage('지도 앱을 열지 못했어요.'))
                              }
                              style={styles.linkButton}
                            >
                              <Text style={styles.linkText}>네이버지도</Text>
                            </Pressable>
                          </>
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
                ))}

                {activeCourse.total.new_count > 0 ? (
                  <Button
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
                  {recommendation?.warning ?? '직선 거리와 평균 속도로 계산한 어림값이에요.'}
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
            label={plan ? '동선 다시 계산' : '동선 만들기'}
            onPress={() => void planRoute()}
            loading={planning}
            disabled={!canPlanRoute(selected.length) || planning}
            icon="git-branch-outline"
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

const characterInline = 64;

const styles = StyleSheet.create({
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
  title: { ...typography.subtitle, color: colors.ink },
  subtitle: { ...typography.micro, color: colors.inkFaint, fontWeight: '400' },
  segmentWrap: {
    flexDirection: 'row',
    gap: 4,
    marginHorizontal: spacing.lg,
    marginBottom: spacing.sm,
    padding: 4,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceMuted,
  },
  segment: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    minHeight: 38,
    borderRadius: radius.pill,
    backgroundColor: 'transparent',
  },
  segmentOn: { backgroundColor: colors.primary, ...shadow.card },
  segmentText: { ...typography.small, color: colors.inkSoft, fontWeight: '600' },
  segmentTextOn: { color: colors.onPrimary, fontWeight: '700' },
  body: { padding: spacing.lg, gap: spacing.md },
  peanutCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.peanutSoft,
  },
  peanutText: { flex: 1, gap: 3 },
  peanutTitle: { ...typography.subtitle, color: colors.ink },
  peanutBody: { ...typography.small, color: colors.inkSoft, lineHeight: 19 },
  resultHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  resultHeadText: { flex: 1, gap: 2 },
  mapCard: {
    height: 240,
    borderRadius: radius.lg,
    overflow: 'hidden',
    backgroundColor: colors.surfaceMuted,
  },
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
    backgroundColor: 'rgba(255,255,255,0.86)',
  },
  mapEmptyText: { ...typography.small, color: colors.inkSoft },
  orderPin: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: colors.coralDark,
    borderWidth: 2,
    borderColor: colors.white,
    alignItems: 'center',
    justifyContent: 'center',
    ...shadow.card,
  },
  orderPinIdle: { backgroundColor: colors.inkSoft },
  orderPinNew: { backgroundColor: colors.peanutDeep },
  orderPinText: { ...typography.small, color: colors.white, fontWeight: '800' },
  optionCard: { backgroundColor: colors.card, borderRadius: radius.lg, padding: spacing.lg, gap: spacing.sm },
  sectionTitle: { ...typography.subtitle, color: colors.ink },
  optionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: spacing.xs },
  optionChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    minHeight: 36,
  },
  optionChipOn: { backgroundColor: colors.primary },
  optionText: { ...typography.small, color: colors.inkSoft, fontWeight: '600' },
  optionTextOn: { color: colors.onPrimary, fontWeight: '700' },
  listCard: { backgroundColor: colors.card, borderRadius: radius.lg, padding: spacing.lg, gap: spacing.xs },
  listHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  listCount: { ...typography.micro, color: colors.inkFaint, fontWeight: '400' },
  loadingBox: { paddingVertical: spacing.xl, alignItems: 'center' },
  emptyText: { ...typography.small, color: colors.inkSoft, paddingVertical: spacing.md },
  placeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: 9,
    minHeight: touchSize,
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
  checkOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  checkText: { ...typography.micro, color: colors.onPrimary, fontWeight: '800' },
  placeText: { flex: 1, minWidth: 0 },
  placeName: { ...typography.small, color: colors.ink, fontWeight: '700' },
  placeMeta: { ...typography.micro, color: colors.inkFaint, fontWeight: '400' },
  placeNote: { ...typography.micro, color: colors.inkSoft, fontWeight: '400', maxWidth: 90 },
  resultCard: { backgroundColor: colors.card, borderRadius: radius.lg, padding: spacing.lg, gap: spacing.sm },
  headline: { ...typography.title, color: colors.ink },
  hint: { ...typography.micro, color: colors.inkSoft, fontWeight: '400' },
  stopRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm, paddingTop: spacing.sm },
  stopOrder: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: colors.coralDark,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stopOrderNew: { backgroundColor: colors.peanutDeep },
  stopOrderText: { ...typography.micro, color: colors.white, fontWeight: '800' },
  stopBody: { flex: 1, gap: 2 },
  stopNameRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  stopName: { ...typography.small, color: colors.ink, fontWeight: '700', flexShrink: 1 },
  stopMeta: { ...typography.micro, color: colors.inkSoft, fontWeight: '400' },
  stopBadge: {
    ...typography.micro,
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
    backgroundColor: colors.surface,
    minHeight: 26,
    justifyContent: 'center',
  },
  linkText: { ...typography.micro, color: colors.ink, fontWeight: '600' },
  warning: { ...typography.micro, color: colors.inkFaint, fontWeight: '400', marginTop: spacing.xs },
  error: { ...typography.small, color: colors.danger },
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
  footerHint: { ...typography.micro, color: colors.inkFaint, fontWeight: '400', textAlign: 'center' },
  // --- AI 추천 코스 ---
  aiCard: {
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  aiHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  aiHeadText: { flex: 1, gap: 2 },
  aiHint: { ...typography.micro, color: colors.inkSoft, fontWeight: '400' },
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
  chipLabel: { ...typography.micro, color: colors.inkFaint, fontWeight: '600', marginTop: 4 },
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
  themeChipText: { ...typography.small, color: colors.inkSoft, fontWeight: '600' },
  themeChipTextOn: { color: colors.peanutDeep, fontWeight: '700' },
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
  regionChipText: { ...typography.micro, color: colors.inkSoft, fontWeight: '600' },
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
  themeBadgeText: { ...typography.micro, fontWeight: '700' },
  courseTitle: { ...typography.subtitle, color: colors.ink, flex: 1 },
  courseDescription: { ...typography.small, color: colors.inkSoft, lineHeight: 19 },
  courseStops: { ...typography.micro, color: colors.inkFaint, fontWeight: '500' },
  courseMetaRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  courseMeta: { ...typography.micro, color: colors.inkSoft, fontWeight: '600' },
  courseNew: { ...typography.micro, color: colors.peanutDeep, fontWeight: '700' },
  courseSaved: { ...typography.micro, color: colors.mintDeep, fontWeight: '700' },
  emptyBox: {
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.xl,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.card,
  },
  emptyTitle: { ...typography.subtitle, color: colors.ink },
  emptyBody: { ...typography.small, color: colors.inkSoft, textAlign: 'center', lineHeight: 19 },
  allSaved: { ...typography.small, color: colors.mintDeep, fontWeight: '600', textAlign: 'center' },
  addResult: { ...typography.small, color: colors.inkSoft, textAlign: 'center' },
  noteCard: {
    backgroundColor: colors.surfaceMuted,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: 3,
  },
  noteText: { ...typography.micro, color: colors.inkSoft, fontWeight: '400', lineHeight: 16 },
});
