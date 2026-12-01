import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import MapView, { Marker, Polyline } from 'react-native-maps';
import { Ionicons } from '@expo/vector-icons';
import * as Location from 'expo-location';

import type { ApiClient } from '../api/client';
import { toUserMessage } from '../api/client';
import type { Place, RouteMode, RoutePlan, RouteStartPoint } from '../api/types';
import { categoryIcon } from '../components/PlaceCard';
import { Button } from '../components/Button';
import { PressableScale } from '../components/PressableScale';
import { colors, radius, shadow, spacing, touchSize, typography } from '../theme';
import { openRouteLink } from '../utils/mapLinks';
import { useAndroidBack } from '../hooks/useAndroidBack';
import { PeanutCharacter } from '../components/PeanutCharacter';
import { useMotionPreference } from '../hooks/useMotionPreference';
import {
  CURRENT_LOCATION_LABEL,
  ROUTE_MAX_STOPS,
  ROUTE_MODES,
  buildRouteInput,
  canPlanRoute,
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
}

const SEOUL = { latitude: 37.5563, longitude: 126.97, latitudeDelta: 0.08, longitudeDelta: 0.08 };

/**
 * 자동 동선 짜기(핀맵 보완).
 *
 * 저장한 곳 중 2곳 이상을 고르고, 출발지(현재 위치 또는 고른 첫 장소)와 이동 수단을 정하면
 * 서버가 최적 방문 순서(최근접 이웃 + 2-opt)를 계산한다. 지도에는 순서 번호 핀과 연결선을,
 * 아래에는 구간별 거리·시간과 지도 앱 길찾기 버튼을 보여 준다.
 */
export function RoutePlannerScreen({ api, revision, onClose, onOpenPlace }: RoutePlannerScreenProps) {
  // 안드로이드 기기 뒤로가기는 헤더 '뒤로'와 같다(앱을 종료시키지 않는다).
  useAndroidBack(onClose);
  const insets = useSafeAreaInsets();
  const motion = useMotionPreference();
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
    setPlanning(true);
    setMessage(null);
    try {
      const result = await api.planRoute(
        buildRouteInput(selected, { start: useCurrentLocation ? start : null, mode }),
      );
      setPlan(result);
    } catch (error) {
      setMessage(toUserMessage(error));
    } finally {
      setPlanning(false);
    }
  }, [api, mode, planning, selected, start, useCurrentLocation]);

  const selectedPlaces = useMemo(
    () => selected.map((id) => places.find((place) => place.id === id)).filter((place): place is Place => Boolean(place)),
    [places, selected],
  );

  const region = useMemo(() => {
    const points = plan ? polylineCoordinates(plan) : selectedPlaces.map((place) => ({ latitude: place.lat as number, longitude: place.lng as number }));
    if (points.length === 0) return SEOUL;
    const lats = points.map((point) => point.latitude);
    const lngs = points.map((point) => point.longitude);
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const minLng = Math.min(...lngs);
    const maxLng = Math.max(...lngs);
    return {
      latitude: (minLat + maxLat) / 2,
      longitude: (minLng + maxLng) / 2,
      latitudeDelta: Math.max((maxLat - minLat) * 1.6, 0.02),
      longitudeDelta: Math.max((maxLng - minLng) * 1.6, 0.02),
    };
  }, [plan, selectedPlaces]);

  const notice = routeSelectionNotice(selected.length);

  return (
    <View style={styles.screen}>
      <View style={[styles.header, { paddingTop: insets.top + spacing.sm }]}>
        <PressableScale accessibilityRole="button" accessibilityLabel="뒤로" onPress={onClose} style={styles.back}>
          <Ionicons name="chevron-back" size={22} color={colors.ink} />
        </PressableScale>
        <View style={styles.headerText}>
          <Text style={styles.title}>동선 짜기</Text>
          <Text style={styles.subtitle}>저장한 곳 {selected.length}곳 고름</Text>
        </View>
        <View style={styles.back} />
      </View>

      <ScrollView contentContainerStyle={[styles.body, { paddingBottom: insets.bottom + 120 }]}>
        <View style={styles.mapCard}>
          <MapView style={styles.map} region={region} toolbarEnabled={false} showsUserLocation={useCurrentLocation}>
            {plan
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
              : selectedPlaces.map((place, index) => (
                  <Marker
                    key={place.id}
                    coordinate={{ latitude: place.lat as number, longitude: place.lng as number }}
                    anchor={{ x: 0.5, y: 1 }}
                    title={place.name}
                  >
                    <View style={[styles.orderPin, plan ? null : styles.orderPinIdle]}>
                      <Text style={styles.orderPinText}>{index + 1}</Text>
                    </View>
                  </Marker>
                ))}
            {plan ? (
              <Polyline
                coordinates={polylineCoordinates(plan)}
                strokeColor={colors.coralDark}
                strokeWidth={4}
                lineJoin="round"
                lineCap="round"
              />
            ) : null}
          </MapView>
          {selectedPlaces.length === 0 ? (
            <View style={styles.mapEmpty}>
              <Ionicons name="git-branch-outline" size={18} color={colors.inkSoft} />
              <Text style={styles.mapEmptyText}>아래에서 장소를 고르면 지도에 순서대로 찍혀요.</Text>
            </View>
          ) : null}
        </View>

        <View style={styles.optionCard}>
          <Text style={styles.sectionTitle}>출발지</Text>          <View style={styles.optionRow}>
            <PressableScale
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
            <PressableScale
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
                <PressableScale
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
                        <Pressable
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
                        <Pressable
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
                      <Pressable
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

        {message ? <Text style={styles.error}>{message}</Text> : null}
      </ScrollView>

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
    </View>
  );
}

/** 카드에 함께 보여 줄 한줄 메모(너무 길면 줄인다). */
function pairNote(place: Place): string | null {
  const note = (place.note || '').trim();
  return note ? (note.length > 18 ? `${note.slice(0, 18)}…` : note) : null;
}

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
  stopOrderText: { ...typography.micro, color: colors.white, fontWeight: '800' },
  stopBody: { flex: 1, gap: 2 },
  stopName: { ...typography.small, color: colors.ink, fontWeight: '700' },
  stopMeta: { ...typography.micro, color: colors.inkSoft, fontWeight: '400' },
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
});
