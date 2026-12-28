import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SearchSession } from '../utils/searchSession';
import {
  Platform,
  ActivityIndicator,
  Animated,
  KeyboardAvoidingView,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import type { NaverMapViewRef } from '@mj-studio/react-native-naver-map';
import { naverBounds, useNaverMap } from './useNaverMap';
import { Ionicons } from '@expo/vector-icons';

import type { ApiClient } from '../api/client';
import { toUserMessage } from '../api/client';
import type { Place, PlaceSearchItem } from '../api/types';
import { Button } from './Button';
import { Field } from './Field';
import { PressableScale } from './PressableScale';
import { useSheetAnimation } from '../hooks/useSheetAnimation';
import { confirmAction } from '../utils/confirmAction';
import { radius, spacing, typography, fontFamily } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import { hasUsableCoordinates, MAP_SETUP_NOTICE } from '../utils/mapAvailability';
import { locationDraftChanged } from '../utils/locationFix';
import { readCoordinate } from '../utils/saveFlow';
import { getCurrentLocation } from '../services/currentLocation';
import { AppDialogLayer } from './AppDialog';
import { AppText as Text } from './AppText';

export interface LocationFixSheetProps {
  visible: boolean;
  covered?: boolean;
  api: ApiClient;
  place: Place;
  onClose: () => void;
  onSaved: (place: Place) => void;
}

interface PendingLocation {
  lat: number;
  lng: number;
  address: string | null;
  /** 검색으로 고른 가게 이름(없으면 기존 이름을 그대로 둔다). */
  name: string | null;
}

const DEFAULT_DELTA = 0.012;
/** 좌표도 현재 위치도 없을 때 지도를 여는 중심(서울시청). 빈 화면보다 낫다. */
const DEFAULT_CENTER = { lat: 37.5665, lng: 126.978 };

/**
 * 잘못된 위치·주소 직접 수정 (핀맵 리뷰 불만 1순위).
 *
 * 두 가지 방법을 함께 둔다.
 * 1) 가게명·주소로 다시 검색해 후보를 고른다(`/api/places/search`).
 * 2) 지도를 눌러 좌표를 직접 옮긴다.
 * 저장하면 `PATCH /api/places/{id}`로 좌표(`coord_accuracy=manual`)·주소·이름이 영구 반영된다.
 */
export function LocationFixSheet({ visible, covered = false, api, place, onClose, onSaved }: LocationFixSheetProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const presented = visible && !covered;
  const [query, setQuery] = useState('');
  const [session] = useState(() => new SearchSession<PlaceSearchItem>());
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<PlaceSearchItem[]>([]);
  const [searchMessage, setSearchMessage] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingLocation | null>(null);
  const [name, setName] = useState(place.name);
  const [address, setAddress] = useState(place.address ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [latText, setLatText] = useState('');
  const [lngText, setLngText] = useState('');
  /**
   * 5차 C(5): 좌표가 없는 장소는 시트를 열자마자 지도부터 보여 준다.
   * 핀이 없으므로 중심만 잡아 두고(현재 위치 → 없으면 서울시청), 사용자가 지도를 눌러 찍는다.
   */
  const [mapCenter, setMapCenter] = useState<{ lat: number; lng: number } | null>(null);
  const mapRef = useRef<NaverMapViewRef | null>(null);
  const naver = useNaverMap();

  // 시트를 열 때마다 지금 저장된 값에서 시작한다.
  useEffect(() => {
    session.reset();
    setSearching(false);
    if (!visible) return;
    setQuery('');
    setResults([]);
    setSearchMessage(null);
    setName(place.name);
    setAddress(place.address ?? '');
    setLatText(place.lat === null ? '' : String(place.lat));
    setLngText(place.lng === null ? '' : String(place.lng));
    setError(null);
    if (hasUsableCoordinates(place)) {
      setPending({ lat: place.lat, lng: place.lng, address: place.address, name: null });
      setMapCenter({ lat: place.lat, lng: place.lng });
      return undefined;
    }
    // 좌표가 없으면 지도(동네·현재 위치 중심)부터 연다 — 검색을 한 번 더 시키지 않는다.
    setPending(null);
    setMapCenter(null);
    let cancelled = false;
    void getCurrentLocation().then(({ location }) => {
      if (!cancelled) setMapCenter(location ?? DEFAULT_CENTER);
    });
    return () => {
      cancelled = true;
    };
  }, [place.address, place.id, place.lat, place.lng, place.name, visible, session]);

  // 중심을 나중에 찾았으면 지도를 그쪽으로 옮긴다(핀을 찍기 전에는 마커 없음).
  useEffect(() => {
    if (pending || !mapCenter) return;
    mapRef.current?.animateRegionTo({
      ...naverBounds({
        latitude: mapCenter.lat,
        longitude: mapCenter.lng,
        latitudeDelta: DEFAULT_DELTA,
        longitudeDelta: DEFAULT_DELTA,
      }),
      duration: 200,
    });
  }, [mapCenter, pending]);

  // 핀을 옮겼거나 이름을 고쳤는지. 바뀐 게 있으면 닫을 때 한 번 묻는다.
  const dirty = useMemo(
    () => locationDraftChanged(place, { name, address, latText, lngText }),
    [address, latText, lngText, name, place],
  );

  const requestClose = useCallback(() => {
    if (!dirty) {
      onClose();
      return;
    }
    confirmAction({
      title: '바꾼 위치를 버릴까요?',
      message: '고친 위치·이름·주소가 저장되지 않아요.',
      confirmLabel: '나가기',
      onConfirm: onClose,
    });
  }, [dirty, onClose]);

  const { rendered, backdropStyle, sheetStyle, panHandlers } = useSheetAnimation(presented, { onClose: requestClose });

  const editQuery = (value: string) => {
    session.reset();
    setQuery(value);
    setResults([]);
    setSearchMessage(null);
    setSearching(false);
  };

  const search = useCallback(async () => {
    const text = query.trim();
    if (!text || searching) {
      if (!text) setSearchMessage('가게명이나 주소를 입력해 주세요.');
      return;
    }
    const finish = session.begin();
    if (!finish) return;
    setResults([]);
    setSearching(true);
    setSearchMessage(null);
    setError(null);
    try {
      const response = await api.searchPlaces(text, 5);
      if (!finish(response.items)) return;
      setResults(response.items);
      if (response.items.length === 0) setSearchMessage('맞는 곳을 찾지 못했어요. 주소를 더 자세히 넣어 보세요.');
    } catch (err) {
      if (!finish([])) return;
      setResults([]);
      setSearchMessage(toUserMessage(err));
    }
    setSearching(false);
  }, [api, query, searching, session]);

  const chooseResult = useCallback((item: PlaceSearchItem) => {
    if (!session.contains(item)) return;
    if (!hasUsableCoordinates(item)) {
      setSearchMessage('이 후보는 위치가 없어 고를 수 없어요.');
      return;
    }
    setPending({ lat: item.lat, lng: item.lng, address: item.road_address ?? item.address ?? null, name: item.name });
    setName(item.name);
    setAddress(item.road_address ?? item.address ?? '');
    setLatText(String(item.lat));
    setLngText(String(item.lng));
    mapRef.current?.animateRegionTo({ ...naverBounds({ latitude: item.lat, longitude: item.lng, latitudeDelta: DEFAULT_DELTA, longitudeDelta: DEFAULT_DELTA }), duration: 200 });
    session.reset();
    setResults([]);
    setQuery('');
    setSearchMessage('지도에서 위치를 한 번 더 확인해 주세요.');
  }, [session]);

  const movePin = useCallback((lat: number, lng: number) => {
    setPending((current) => ({ lat, lng, address: current?.address ?? null, name: current?.name ?? null }));
    setLatText(String(lat));
    setLngText(String(lng));
  }, []);

  const changeCoordinate = useCallback((field: 'lat' | 'lng', value: string) => {
    const nextLat = field === 'lat' ? value : latText;
    const nextLng = field === 'lng' ? value : lngText;
    setLatText(nextLat);
    setLngText(nextLng);
    const reading = readCoordinate(nextLat, nextLng);
    setPending((current) => reading.state === 'ok'
      ? { lat: reading.lat as number, lng: reading.lng as number, address: current?.address ?? null, name: current?.name ?? null }
      : null);
    setError(reading.message);
  }, [latText, lngText]);

  const save = useCallback(async () => {
    if (saving) return;
    if (!pending) {
      setError('먼저 지도에서 위치를 골라 주세요.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const updated = await api.updatePlace(place.id, {
        name: name.trim() || place.name,
        address: address.trim() || null,
        lat: pending.lat,
        lng: pending.lng,
        coord_accuracy: 'manual',
      });
      onSaved(updated);
      onClose();
    } catch (err) {
      setError(toUserMessage(err));
    } finally {
      setSaving(false);
    }
  }, [address, name, onClose, onSaved, pending, place.id, place.name, saving]);

  return (
    <Modal visible={rendered} transparent animationType="none" onRequestClose={requestClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.root}>
        <Animated.View style={[styles.backdrop, backdropStyle]}>
          <Pressable style={styles.backdropPress} onPress={requestClose} accessibilityLabel="위치 수정 닫기" />
        </Animated.View>
        <Animated.View style={[styles.sheet, sheetStyle]}>
          <View style={styles.handle} {...panHandlers} />
          <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
            <View style={styles.head}>
              <View style={styles.headText}>
                <Text kind="display" style={styles.title}>위치 수정</Text>
              </View>
              <PressableScale hitSlop={8} accessibilityRole="button" accessibilityLabel="위치 수정 닫기" onPress={requestClose} style={styles.close}>
                <Ionicons name="close" size={20} color={colors.inkSoft} />
              </PressableScale>
            </View>

            <View style={styles.searchRow}>
              <TextInput
                value={query}
                onChangeText={editQuery}
                placeholder="가게명 또는 주소"
                placeholderTextColor={colors.inkFaint}
                style={styles.searchInput}
                returnKeyType="search"
                onSubmitEditing={() => void search()}
                accessibilityLabel="위치 검색어"
              />
              <PressableScale
                accessibilityRole="button"
                accessibilityLabel={searching ? '위치 찾는 중' : '위치 검색'}
                accessibilityState={{ busy: searching, disabled: searching }}
                disabled={searching}
                onPress={() => void search()}
                style={styles.searchButton}
              >
                {searching ? (
                  <ActivityIndicator size="small" color={colors.onPrimary} />
                ) : (
                  <Ionicons name="search" size={20} color={colors.onPrimary} />
                )}
              </PressableScale>
            </View>
            {searching ? <Text kind="tight" style={styles.hint}>위치를 찾는 중이에요.</Text> : null}
            {searchMessage ? <Text kind="tight" style={styles.hint}>{searchMessage}</Text> : null}

            {results.length > 0 ? (
              <View style={styles.resultList}>
                {results.map((item, index) => (
                  <PressableScale
                    key={`${item.name}-${index}`}
                    accessibilityRole="button"
                    accessibilityLabel={`${item.name} 위치로 고르기`}
                    onPress={() => chooseResult(item)}
                    intensity="card"
                    style={styles.resultRow}
                  >
                    <Ionicons name="location-outline" size={16} color={colors.inkSoft} />
                    <View style={styles.resultText}>
                      <Text style={styles.resultName} numberOfLines={1}>
                        {item.name}
                      </Text>
                      <Text kind="tight" style={styles.resultAddress} numberOfLines={1}>
                        {item.road_address || item.address || '주소 없음'}
                      </Text>
                    </View>
                    <Text kind="tight" style={styles.resultSource}>{item.source}</Text>
                  </PressableScale>
                ))}
              </View>
            ) : null}

            {naver && (pending || mapCenter) ? (
              <View style={styles.mapWrap}>
                <naver.NaverMapView
                  locale="ko"
                  ref={mapRef}
                  style={styles.map}
                  initialRegion={naverBounds({
                    latitude: (pending ?? mapCenter ?? DEFAULT_CENTER).lat,
                    longitude: (pending ?? mapCenter ?? DEFAULT_CENTER).lng,
                    latitudeDelta: DEFAULT_DELTA,
                    longitudeDelta: DEFAULT_DELTA,
                  })}
                  onTapMap={({ latitude, longitude }) => movePin(latitude, longitude)}
                >
                  {pending ? <naver.NaverMapMarkerOverlay latitude={pending.lat} longitude={pending.lng} /> : null}
                </naver.NaverMapView>
                <View style={styles.mapHint}>
                  <Ionicons name="hand-left-outline" size={16} color={colors.inkSoft} />
                  <Text kind="tight" style={styles.mapHintText}>
                    {pending ? '지도를 눌러 핀을 맞춰요' : '지도를 눌러 위치를 찍어요'}
                  </Text>
                </View>
                <Text kind="tight" style={styles.coord}>
                  {pending
                    ? `현재 고른 위치 ${pending.lat.toFixed(6)}, ${pending.lng.toFixed(6)}`
                    : '핀 없음'}
                </Text>
              </View>
            ) : (
              <View style={styles.emptyMap}>
                <Ionicons name="map-outline" size={20} color={colors.inkFaint} />
                <Text kind="tight" style={styles.emptyMapText}>
                  {naver ? '지도 찾는 중…' : MAP_SETUP_NOTICE}
                </Text>
              </View>
            )}

            {!naver ? (
              <>
                <Field label="위도" value={latText} onChangeText={(value) => changeCoordinate('lat', value)} placeholder="예: 37.5665" maxLength={24} />
                <Field label="경도" value={lngText} onChangeText={(value) => changeCoordinate('lng', value)} placeholder="예: 126.9780" maxLength={24} />
              </>
            ) : null}
            <Field label="가게명" value={name} onChangeText={setName} maxLength={60} />
            <Field label="주소" value={address} onChangeText={setAddress} maxLength={120} placeholder="서울 성동구 아차산로9길 8" />

            {error ? <Text style={styles.error}>{error}</Text> : null}
            <Button label="이 위치로 저장" onPress={() => void save()} loading={saving} disabled={!pending || saving} />
            <Text kind="tight" style={styles.note}>내 지도와 공유 지도에 함께 반영돼요</Text>
          </ScrollView>
        </Animated.View>
      </KeyboardAvoidingView>
      {/* 모달 안 오버레이 호스트: 이 창이 떠 있는 동안 확인 카드·한 줄 안내를 여기서 그린다(2026-12-15). */}
      {rendered ? <AppDialogLayer /> : null}
    </Modal>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  root: { flex: 1, justifyContent: 'flex-end' },
  backdrop: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: colors.overlay },
  backdropPress: { flex: 1 },
  sheet: {
    maxHeight: '92%',
    backgroundColor: colors.bg,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    paddingTop: spacing.sm,
  },
  handle: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: 2, borderCurve: 'continuous',
    backgroundColor: colors.lineStrong,
    marginBottom: spacing.sm,
  },
  body: { padding: spacing.lg, paddingBottom: spacing.xxl, gap: spacing.md },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  headText: { flex: 1, gap: 2 },
  title: { ...typography.title, color: colors.ink },
  subtitle: { ...typography.small, color: colors.inkSoft, lineHeight: 19 },
  close: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  searchInput: {
    flex: 1,
    // 7차 B: 웹(react-native-web)은 flex 항목 기본 min-width:auto 때문에 입력칸이 줄지 않아
    // 같은 줄의 버튼을 밀어낸다. 네이티브에는 영향이 없고, 웹에서도 줄 안에서 끝난다.
    minWidth: 0,
    minHeight: 48,
    paddingHorizontal: spacing.md,
    borderRadius: radius.control, borderCurve: 'continuous',
    backgroundColor: colors.card,
    fontSize: 15,
    color: colors.ink,
  },
  searchButton: {
    width: 48,
    height: 48,
    borderRadius: radius.control, borderCurve: 'continuous',
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hint: { ...typography.caption, color: colors.inkSoft, fontFamily: fontFamily.regular },
  resultList: { borderRadius: radius.control, borderCurve: 'continuous', backgroundColor: colors.card, overflow: 'hidden' },
  resultRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    minHeight: 48,
  },
  resultText: { flex: 1, minWidth: 0 },
  resultName: { ...typography.small, color: colors.ink, fontFamily: fontFamily.bold },
  resultAddress: { ...typography.caption, color: colors.inkFaint, fontFamily: fontFamily.regular },
  resultSource: { ...typography.caption, color: colors.inkFaint, fontFamily: fontFamily.regular },
  mapWrap: { borderRadius: radius.control, borderCurve: 'continuous', overflow: 'hidden', backgroundColor: colors.card },
  map: { height: 220 },
  mapHint: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: spacing.sm, paddingTop: 8 },
  mapHintText: { ...typography.caption, color: colors.inkSoft, fontFamily: fontFamily.regular },
  coord: { ...typography.caption, color: colors.inkFaint, fontFamily: fontFamily.regular, padding: spacing.sm },
  emptyMap: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    height: 120,
    borderRadius: radius.control, borderCurve: 'continuous',
    backgroundColor: colors.surfaceMuted,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.line,
  },
  emptyMapText: { ...typography.caption, color: colors.inkFaint, fontFamily: fontFamily.regular },
  error: { ...typography.small, color: colors.danger },
  note: { ...typography.caption, color: colors.inkFaint, fontFamily: fontFamily.regular, textAlign: 'center' },
});
