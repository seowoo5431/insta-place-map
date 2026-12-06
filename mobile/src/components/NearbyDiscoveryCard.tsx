import {  useCallback, useEffect, useRef, useState, useMemo } from 'react';
import { Alert, Image, Linking, Platform, StyleSheet, Text, View } from 'react-native';
import * as Location from 'expo-location';
import type { ApiClient } from '../api/client';
import type { NearbyEventsResponse, PlaceSearchItem } from '../api/types';
import { categoryForSearchItem, searchItemToPayload } from '../utils/placeSearch';
import { distanceMeters, formatDistance } from '../services/nearbyReminder';
import { openRouteLink, routeLinksFor } from '../utils/mapLinks';
import { openWithRouteProvider, rememberRouteProvider } from '../services/routePreference';
import { showToast } from '../services/appFeedback';
import { radius, spacing, typography } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import { Button } from './Button';

const FESTIVAL_LIST = 'https://korean.visitkorea.or.kr/kfes/list/wntyFstvlList.do';
type FoodSuggestion = { item: PlaceSearchItem; distance: number };
type DiscoveryKind = 'food' | 'events';
const keyOf = (item: PlaceSearchItem) => `${item.name}:${item.road_address || item.address || ''}`;

export function NearbyDiscoveryCard({ api, onSaved, preview = false, initialKind }: {
  api: ApiClient;
  onSaved: () => void;
  preview?: boolean;
  /** 처음 열 때 보여 줄 면. 없으면 미리보기는 행사, 본문은 주변 맛집. */
  initialKind?: DiscoveryKind;
}) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [kind, setKind] = useState<DiscoveryKind>(initialKind ?? (preview ? 'events' : 'food'));
  const [foods, setFoods] = useState<FoodSuggestion[] | null>(null);
  const [events, setEvents] = useState<NearbyEventsResponse | null>(null);
  const [failedImages, setFailedImages] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);
  const [saved, setSaved] = useState<string[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [showLocationSettings, setShowLocationSettings] = useState(false);
  const request = useRef<AbortController | null>(null);
  const discover = useCallback(async (target: DiscoveryKind, askPermission = true) => {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setMessage(null);
    setShowLocationSettings(false);
    try {
      const permission = askPermission
        ? await Location.requestForegroundPermissionsAsync()
        : await Location.getForegroundPermissionsAsync();
      if (controller.signal.aborted) return;
      if (!permission.granted) {
        if (!askPermission) return;
        setShowLocationSettings(!permission.canAskAgain);
        setMessage(permission.canAskAgain ? '위치를 허용하면 내 주변을 찾아볼 수 있어요.' : '앱 설정에서 위치를 허용해 주세요.');
        return;
      }
      const position = await Location.getLastKnownPositionAsync({ maxAge: 120000, requiredAccuracy: 300 }).catch(() => null)
        ?? await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced, mayShowUserSettingsDialog: askPermission });
      if (controller.signal.aborted) return;
      const { latitude, longitude } = position.coords;
      if (target === 'events') {
        const result = await api.nearbyEvents(Number(latitude.toFixed(3)), Number(longitude.toFixed(3)), { signal: controller.signal });
        if (!controller.signal.aborted) setEvents(result);
        return;
      }
      const [address] = await Location.reverseGeocodeAsync({ latitude, longitude });
      if (controller.signal.aborted) return;
      const region = [...new Set([address?.city, address?.subregion, address?.district].filter(Boolean))].join(' ');
      if (!region) {
        setMessage('현재 위치의 동네를 확인하지 못했어요.');
        return;
      }
      const { items } = await api.searchPlaces(`${region} 맛집`.slice(0, 80), 10, { signal: controller.signal });
      const unique = new Map<string, FoodSuggestion>();
      for (const item of items) {
        const category = categoryForSearchItem(item);
        if (item.precision !== 'exact' || item.lat === null || item.lng === null || (category !== '맛집' && category !== '카페')) continue;
        const distance = distanceMeters({ lat: latitude, lng: longitude }, { lat: item.lat, lng: item.lng });
        const key = keyOf(item);
        const previous = unique.get(key);
        if (distance <= 3000 && (!previous || distance < previous.distance)) unique.set(key, { item, distance });
      }
      if (!controller.signal.aborted) setFoods([...unique.values()].sort((a, b) => a.distance - b.distance).slice(0, 5));
    } catch {
      if (!controller.signal.aborted) setMessage('내 주변 정보를 불러오지 못했어요. 잠시 뒤 다시 확인해 주세요.');
    } finally {
      if (request.current === controller) request.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }, [api]);

  useEffect(() => {
    if (preview) void discover('events', false);
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [discover, preview]);

  const selectKind = (target: DiscoveryKind) => {
    setKind(target);
    if (!showLocationSettings) setMessage(null);
    const hasResults = target === 'food' ? foods !== null : events?.status === 'available';
    if (!hasResults) void discover(target);
  };

  const hasResults = kind === 'food' ? foods !== null : events !== null;

  const openDirections = (destination: { name: string; lat: number | null; lng: number | null }) => {
    const links = routeLinksFor(destination);
    if (links) void openWithRouteProvider(async (provider) => {
      const link = links[provider];
      if (!link) return;
      try {
        await openRouteLink(link, Linking, Platform.OS);
        void rememberRouteProvider(provider);
      } catch { showToast('지도를 열지 못했어요.', { tone: 'error' }); }
    });
  };

  const saveFood = async (item: PlaceSearchItem) => {
    const payload = searchItemToPayload(item);
    if (!payload || saving) return;
    const key = keyOf(item);
    setSaving(key);
    setMessage(null);
    try {
      const result = await api.createPlacesBatch([{ place: payload }], { skipExisting: true });
      if (!result.count && !result.skipped_count) {
        setMessage(result.failed[0]?.message ?? '장소를 담지 못했어요.');
        return;
      }
      setSaved((current) => [...current, key]);
      onSaved();
    } catch {
      setMessage('장소를 담지 못했어요. 다시 시도해 주세요.');
    } finally {
      setSaving(null);
    }
  };

  return (
    <View style={styles.card}>
      {!preview ? <Text style={styles.title}>가볼 만한 곳</Text> : null}
      <View style={styles.actions}>
        <Button label="맛집·카페" size="sm" variant={kind === 'food' ? 'primary' : 'secondary'} disabled={busy}
          onPress={() => selectKind('food')} />
        <Button label="팝업·전시·축제" size="sm" variant={kind === 'events' ? 'primary' : 'secondary'} disabled={busy}
          onPress={() => selectKind('events')} />
      </View>
      {busy ? <Text accessibilityLiveRegion="polite" style={styles.meta}>주변을 찾는 중이에요</Text> : null}
      {!busy && !hasResults && !showLocationSettings ? <Button label={message ? '다시 시도' : '현재 위치로 찾기'}
        variant="secondary" size="sm" icon="search-outline" onPress={() => void discover(kind)} /> : null}
      {message ? <Text accessibilityLiveRegion="polite" style={styles.meta}>{message}</Text> : null}
      {showLocationSettings ? <Button label="앱 설정 열기" variant="secondary" size="sm"
        onPress={() => void Linking.openSettings().catch(() => setMessage('설정을 열지 못했어요. 기기의 설정 앱에서 위치 권한을 확인해 주세요.'))} /> : null}
      {kind === 'food' && foods ? foods.length ? foods.slice(0, preview ? 2 : undefined).map(({ item, distance }) => {
        const key = keyOf(item);
        return (
          <View key={key} style={styles.row}>
            <Text style={styles.name}>{item.name}</Text>
            <Text style={styles.meta} numberOfLines={1}>{formatDistance(distance)} · {item.road_address || item.address || item.region}</Text>
            <View style={styles.actions}>
              <Button label="길찾기" size="sm" variant="ghost" onPress={() => openDirections(item)} />
              <Button label={saved.includes(key) ? '담았어요' : '담기'} size="sm" variant="secondary"
                disabled={saved.includes(key) || Boolean(saving)} loading={saving === key} onPress={() => void saveFood(item)} />
            </View>
          </View>
        );
      }) : <Text style={styles.meta}>3km 안에서 지도 위치가 확인된 맛집·카페를 찾지 못했어요.</Text> : null}
      {kind === 'events' ? (
        <>
          {events?.items.slice(0, preview ? 2 : undefined).map((item) => {
            const imageUrl = item.image_url;
            return (
              <View key={item.id} style={styles.row}>
                {imageUrl && !failedImages.includes(imageUrl) ? (
                  <View>
                    <Image source={{ uri: imageUrl }} style={styles.eventImage} resizeMode="contain"
                      accessibilityLabel={`${item.name} 사진`}
                      onError={() => setFailedImages((current) => [...current, imageUrl])} />
                    <Text style={styles.photoCredit}>사진 · 한국관광공사</Text>
                  </View>
                ) : null}
                <Text style={styles.name} numberOfLines={2}>{item.name}</Text>
                <Text style={styles.meta}>{item.start_date.slice(5).replace('-', '.')}–{item.end_date.slice(5).replace('-', '.')} · {formatDistance(item.distance_m)}</Text>
                <Button label="길찾기" size="sm" variant="ghost" onPress={() => openDirections(item)} />
              </View>
            );
          })}
          {events?.status === 'available' && events.items.length === 0 ? <Text style={styles.meta}>이번 주 주변 행사가 없어요.</Text> : null}
          {events && events.status !== 'available' ? <Text style={styles.meta}>행사를 불러오지 못했어요.</Text> : null}
          {!preview || (events && events.status !== 'available') ? (
            <Button label="공식 일정 · 한국관광공사" variant="ghost" size="sm" icon="open-outline"
              onPress={() => void Linking.openURL(FESTIVAL_LIST).catch(() => setMessage('행사 일정 페이지를 열지 못했어요.'))} />
          ) : null}
        </>
      ) : null}
      {!busy && hasResults ? <Button label="다시 찾기" size="sm" variant="ghost" icon="refresh-outline"
        onPress={() => void discover(kind)} /> : null}
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  card: { padding: spacing.md, gap: spacing.sm, borderWidth: 1, borderColor: colors.line, borderRadius: radius.lg, backgroundColor: colors.surface },
  title: { ...typography.subtitle, color: colors.ink },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, alignItems: 'center' },
  meta: { ...typography.small, color: colors.inkSoft },
  name: { ...typography.body, color: colors.ink, fontWeight: '600' },
  eventImage: { width: '100%', height: 150, borderRadius: radius.lg, backgroundColor: colors.line },
  photoCredit: { ...typography.micro, color: colors.inkSoft, marginTop: spacing.xs },
  row: { borderTopWidth: 1, borderTopColor: colors.line, paddingTop: spacing.sm, gap: spacing.xs },
});
