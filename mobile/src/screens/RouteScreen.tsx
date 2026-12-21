import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type ComponentRef } from 'react';
import { Keyboard, Linking, Platform, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';

import type { ApiClient } from '../api/client';
import type { MapSymbolTap, Place, RouteDirectionsResponse } from '../api/types';
import { AppText as Text } from '../components/AppText';
import { PlaceMap, type RouteMapStop } from '../components/PlaceMap';
import { PressableScale } from '../components/PressableScale';
import { RouteAddPicker } from '../components/RouteAddPicker';
import { RouteTimeline } from '../components/RouteTimeline';
import { RouteTravelConsole } from '../components/RouteTravelConsole';
import { SegmentedControl } from '../components/SegmentedControl';
import { useAndroidBack } from '../hooks/useAndroidBack';
import { useThemeColors } from '../hooks/useTheme';
import { hapticLight } from '../services/haptics';
import { openWithRouteProvider, rememberRouteProvider, type RouteProvider } from '../services/routePreference';
import { radius, shadow, spacing, typography } from '../theme';
import type { ThemeColors } from '../theme/dark';
import { openRouteLink, routeLegLinks, routeLinksFor } from '../utils/mapLinks';
import {
  resolveDirectionLegs,
  routeDirectionPaths,
  routeDirectionsFootnote,
  routeDirectionsTotalLabel,
  type RouteDirectionsStatus,
} from '../utils/routeDirections';
import { addableCandidates, routeEditReducer, routeEditState } from '../utils/routeEdit';
import { nearbyRouteStop, routePlaceFromMapTap } from '../utils/routeStops';
import {
  ROUTE_MAX_STOPS,
  pickRouteSeed,
  planRoute,
  routeMetrics,
  toRoutePlaces,
  type RoutePlace,
  type RouteTravelMode,
} from '../utils/routePlanner';

export interface RouteScreenProps {
  api: ApiClient;
  /** 폴더 이름 또는 `담은 곳`. */
  title: string;
  /** 동선 후보 — 지금 폴더(또는 지금 지도 목록)의 장소. */
  places: Place[];
  onClose: () => void;
  /** 도착 기록·임시 경유지 저장으로 내 장소가 바뀌면 홈 목록을 다시 읽게 한다. */
  onPlacesChanged?: () => void;
}

const MODE_OPTIONS: { key: RouteTravelMode; label: string }[] = [
  { key: 'walk', label: '도보' },
  { key: 'transit', label: '대중교통' },
  { key: 'car', label: '차' },
];

/** 동선을 고치거나 이동 수단을 바꾸면 이만큼 기다렸다가 실제 길찾기를 부른다(연속 편집 시 호출 낭비 방지). */
const DIRECTIONS_DEBOUNCE_MS = 300;

/**
 * 맛집 동선 화면(2026-12-15).
 *
 * - 후보가 6곳을 넘으면 **한가운데서 가까운 6곳**으로 바로 한 줄기 동선을 만든다(0ms).
 * - 지도(위)에는 큰 번호 배지와 경로선, 아래 하단 시트에는 핀터레스트식 세로 타임라인.
 * - 순서 바꾸기·빼기·추가·출발점·최적 순서는 모두 기기 안에서 즉시 반영된다(외부 요청 없음).
 * - 저장한 다른 곳은 '가게 추가'를 열 때만 뒤에서 한 번 불러온다(그 전에는 지금 목록만).
 */
export function RouteScreen({ api, title, places, onClose, onPlacesChanged }: RouteScreenProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();

  // 같은 목록이면 같은 첫 동선(결정적). 목록이 바뀌어도 이 화면은 새로 열린다.
  const candidates = useMemo(() => toRoutePlaces(places), [places]);
  const [edit, dispatch] = useReducer(
    routeEditReducer<RoutePlace>,
    candidates,
    (seed) => routeEditState(seed.length > ROUTE_MAX_STOPS ? pickRouteSeed(seed) : planRoute(seed).stops),
  );

  const [mode, setMode] = useState<RouteTravelMode>('walk');
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [travelOpen, setTravelOpen] = useState(false);
  const [directionPayload, setDirectionPayload] = useState<{ key: string; response: RouteDirectionsResponse } | null>(null);
  const [directionsStatus, setDirectionsStatus] = useState<RouteDirectionsStatus>('idle');
  const [extra, setExtra] = useState<RoutePlace[]>([]);
  const [extraLoading, setExtraLoading] = useState(false);
  const [sheetHeight, setSheetHeight] = useState(0);
  /** '가게 추가' 시트 윗선까지의 거리(키보드가 올라오면 키보드 높이까지 더한다). */
  const [pickerInset, setPickerInset] = useState(0);
  /** 지도를 눌러 고른 임시 경유지 — 아래 배너에서 한 번에 동선에 담는다. */
  const [mapPick, setMapPick] = useState<RoutePlace | null>(null);
  const extraRequested = useRef(false);
  const listRef = useRef<ComponentRef<typeof ScrollView> | null>(null);
  const stopCount = useRef(0);

  /**
   * 목록을 위로 되감는다 (2026-12-17 IMG_9838).
   *
   * 1번 장소를 빼면 목록이 **보던 스크롤 자리에 그대로** 남아 1번이 화면 위로 숨었다. 그래서
   * 남은 번호가 `2, 3, 4`처럼 보이고 "번호가 다시 매겨지지 않는다"고 느껴졌다(번호는 원래
   * 자리 순서 1·2·3 이다). 순서가 바뀌면 목록을 맨 위로 올려 1번부터 보이게 한다.
   */
  useEffect(() => {
    const previous = stopCount.current;
    stopCount.current = edit.stops.length;
    if (edit.stops.length < previous) {
      listRef.current?.scrollTo({ y: 0, animated: true });
    }
  }, [edit.stops.length]);

  const { legs } = useMemo(() => routeMetrics(edit.stops), [edit.stops]);

  /**
   * 실제 길찾기(2026-12-21): 동선 순서·좌표나 이동 수단이 바뀌면 디바운스 뒤 카카오 길찾기를 부른다.
   * 요청이 바뀌면 이전 요청은 취소하고, 늦게 도착한 응답은 그 키가 현재 키와 같을 때만 쓴다.
   * 로딩·실패·일부 실패 구간은 `resolveDirectionLegs`가 기존 직선 거리 추정치로 채운다.
   */
  const directionKey = useMemo(
    () => `${mode}:${edit.stops.map((stop) => `${stop.id}@${stop.lat},${stop.lng}`).join('>')}`,
    [edit.stops, mode],
  );
  const directions = directionPayload?.key === directionKey ? directionPayload.response : null;

  useEffect(() => {
    if (edit.stops.length < 2) {
      setDirectionPayload(null);
      setDirectionsStatus('idle');
      return undefined;
    }
    const controller = new AbortController();
    let activeRequest = true;
    setDirectionsStatus('loading');
    const timer = setTimeout(() => {
      void api
        .routeDirections(
          {
            mode,
            stops: edit.stops.map((stop) => ({ name: stop.name, lat: stop.lat, lng: stop.lng })),
          },
          { signal: controller.signal },
        )
        .then((response) => {
          if (!activeRequest) return;
          setDirectionPayload({ key: directionKey, response });
          // 서버 호출 한도(분당·일일 예산)에 닿으면 status 'limited' + legs [] — 직선 추정을 유지한다.
          setDirectionsStatus(
            response.status === 'partial' ? 'partial' : response.status === 'limited' ? 'limited' : 'ready',
          );
        })
        .catch(() => {
          if (!activeRequest) return;
          setDirectionPayload(null);
          setDirectionsStatus('error');
        });
    }, DIRECTIONS_DEBOUNCE_MS);
    return () => {
      activeRequest = false;
      clearTimeout(timer);
      controller.abort();
    };
  }, [api, directionKey, edit.stops, mode]);

  const resolvedLegs = useMemo(
    () => resolveDirectionLegs(edit.stops, legs, mode, directions),
    [directions, edit.stops, legs, mode],
  );
  const directionPaths = useMemo(() => routeDirectionPaths(resolvedLegs), [resolvedLegs]);

  useAndroidBack(() => {
    if (mapPick) {
      setMapPick(null);
      return true;
    }
    if (pickerOpen) {
      setPickerOpen(false);
      setPickerInset(0);
      return true;
    }
    if (travelOpen) {
      setTravelOpen(false);
      return true;
    }
    onClose();
    return true;
  });

  // 안내 한 줄은 3초 뒤 조용히 사라진다(움직이는 화면을 계속 가리지 않게).
  const notice = edit.notice;
  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => dispatch({ type: 'clearNotice' }), 3000);
    return () => clearTimeout(timer);
  }, [notice]);

  /** 저장한 다른 곳: '가게 추가'를 처음 열 때 한 번만 부른다. */
  const loadOthers = useCallback(() => {
    if (extraRequested.current) return;
    extraRequested.current = true;
    setExtraLoading(true);
    void api
      .listPlaces({ limit: 200 })
      .then((response) => setExtra(toRoutePlaces(response.items)))
      .catch(() => setExtra([]))
      .finally(() => setExtraLoading(false));
  }, [api]);

  const mapStops = useMemo<RouteMapStop[]>(
    () => edit.stops.map((stop) => ({ id: stop.id, latitude: stop.lat, longitude: stop.lng, name: stop.name })),
    [edit.stops],
  );

  const openDirections = useCallback(
    (index: number) => {
      const to = edit.stops[index];
      if (!to) return;
      const from = edit.stops[index - 1];
      const links = from
        ? routeLegLinks(
            { name: from.name, lat: from.lat, lng: from.lng },
            { name: to.name, lat: to.lat, lng: to.lng },
            mode,
          )
        : routeLinksFor(to);
      if (!links) return;
      const open = async (provider: RouteProvider) => {
        // 구간 길찾기는 카카오·네이버만 지원한다. 티맵은 도착지 길찾기로 대신한다.
        const link = links[provider] ?? routeLinksFor(to)?.[provider];
        if (!link) return;
        try {
          await openRouteLink(link, Linking, Platform.OS);
          void rememberRouteProvider(provider);
        } catch {
          // 열지 못해도 동선 화면은 그대로 둔다(사용자가 다시 누를 수 있다).
        }
      };
      void openWithRouteProvider(open);
    },
    [edit.stops, mode],
  );

  const addStop = useCallback((place: RoutePlace) => {
    hapticLight('select');
    dispatch({ type: 'add', place });
  }, []);

  /**
   * 지도 탭(빈 곳·이름표) → 임시 경유지 후보(2026-12-21).
   * 이미 동선에 있는 번호 핀 가까이를 누른 것이면 새로 담지 않고 그 핀을 골라 준다.
   */
  const pickOnMap = useCallback(
    (tap: MapSymbolTap) => {
      const place = routePlaceFromMapTap(tap);
      if (!place) return;
      const near = nearbyRouteStop(edit.stops, { lat: place.lat, lng: place.lng });
      if (near) {
        setFocusedId(near.id);
        setMapPick(null);
        return;
      }
      // 검색 키보드가 올라와 있으면 먼저 내려 시트·배너 자리를 되돌린다.
      Keyboard.dismiss();
      hapticLight('select');
      setMapPick(place);
    },
    [edit.stops],
  );

  const addMapPick = useCallback(() => {
    if (!mapPick) return;
    hapticLight('select');
    dispatch({ type: 'add', place: mapPick });
    // 6곳이 꽉 차 거절되면 배너를 남겨 두고 목록에서 하나 빼고 다시 누르게 한다.
    if (edit.stops.length < ROUTE_MAX_STOPS) setMapPick(null);
  }, [edit.stops.length, mapPick]);

  /** 도착 기록 저장·임시 경유지 저장: 같은 자리를 새 장소로 바꾸고 홈 목록을 새로고침한다. */
  const handleStopUpdated = useCallback((previousId: string, updated: RoutePlace) => {
    dispatch({ type: 'replace', id: previousId, place: updated });
    onPlacesChanged?.();
  }, [onPlacesChanged]);

  const stopIds = useMemo(() => edit.stops.map((stop) => stop.id), [edit.stops]);

  const pickerPrimary = useMemo(() => addableCandidates(edit, candidates), [candidates, edit]);
  const pickerOthers = useMemo(
    () => addableCandidates(edit, extra.filter((place) => !candidates.some((candidate) => candidate.id === place.id))),
    [candidates, edit, extra],
  );
  const lastStop = edit.stops[edit.stops.length - 1] ?? null;

  const sheetMax = Math.round(Math.min(480, height * 0.56));
  const active = edit.stops.length >= 2;
  const consoleOpen = travelOpen && active;
  /** '가게 추가' 시트가 열리면 그 시트(키보드 포함) 위로 지도 버튼을 올린다 — 시트 머리·접기 버튼과 겹치지 않게. */
  const pickerFallbackInset = Math.round(Math.min(520, height * 0.66)) + insets.bottom + spacing.md;
  const visibleSheetInset = pickerOpen ? (pickerInset || pickerFallbackInset) : sheetHeight;
  /** 남은 지도 쪽 높이가 버튼 두 개(88px)를 놓기에 너무 좁으면 줌 버튼을 숨긴다(키보드가 올라왔을 때). */
  const showZoomControls = height - visibleSheetInset >= 250;

  return (
    <View style={styles.screen}>
      {consoleOpen ? null : (
        <PlaceMap<RoutePlace>
          places={edit.stops}
          onSelect={(place) => setFocusedId(place.id)}
          selectedId={focusedId}
          focusOnPinChange={false}
          showMapControls={false}
          showZoomControls={showZoomControls}
          showMyLocationControl={showZoomControls}
          controlsBottom={visibleSheetInset + spacing.md}
          bottomInset={visibleSheetInset}
          onPressBackground={(point) => pickOnMap({ caption: '', latitude: point.latitude, longitude: point.longitude })}
          onTapSymbol={pickOnMap}
          pickedPoint={mapPick ? { latitude: mapPick.lat, longitude: mapPick.lng, caption: '추가할 곳' } : null}
          route={{
            stops: mapStops,
            paths: directionPaths,
            activeId: focusedId,
            onPressStop: (id) => setFocusedId(id),
          }}
          autoFitKey={`route:${edit.stops.length}`}
        />
      )}

      {/* 지도 위 머리: 뒤로·제목을 한 알약에 묶고, 곳 수는 따로 오른쪽에 (2026-12-20 시안) */}
      <View style={[styles.header, { top: insets.top + spacing.sm }]}>
        <View style={styles.headerPill}>
          <PressableScale accessibilityRole="button" accessibilityLabel="동선 닫기" onPress={onClose} hitSlop={6} style={styles.roundButton}>
            <Ionicons name="chevron-back" size={21} color={colors.ink} />
          </PressableScale>
          <View style={styles.headerText}>
            <Text style={styles.headerTitle}>동선</Text>
            <Text style={styles.headerSub} numberOfLines={1}>{title}</Text>
          </View>
        </View>
        <Text kind="tight" style={styles.headerCount}>{edit.stops.length}곳</Text>
      </View>

      {/* 하단 시트: 합계 + 도보/차 + 타임라인 + 편집 */}
      <View
        style={[styles.sheet, { maxHeight: sheetMax, paddingBottom: insets.bottom + spacing.md, opacity: pickerOpen ? 0 : 1 }]}
        pointerEvents={pickerOpen ? 'none' : 'auto'}
        onLayout={(event) => {
          const next = Math.round(event.nativeEvent.layout.height);
          setSheetHeight((current) => (Math.abs(current - next) < 1 ? current : next));
        }}
      >
        <View style={styles.grip} importantForAccessibility="no" accessibilityElementsHidden />
        <View style={styles.sheetHead}>
          <View style={styles.sheetTitleBox}>
            <Text accessibilityRole="header" style={styles.sheetTitle} numberOfLines={1}>
              {active ? routeDirectionsTotalLabel(resolvedLegs, mode) : '두 곳을 담아 주세요'}
            </Text>
            <Text style={styles.sheetSub} numberOfLines={1}>
              {edit.stops.length >= ROUTE_MAX_STOPS
                ? `번호를 누르면 출발점 · ${ROUTE_MAX_STOPS}곳이 꽉 찼어요`
                : '번호를 누르면 출발점이 돼요'}
            </Text>
          </View>
        </View>

        {/* 2026-12-21: 도보·대중교통·차 3종 탭 — 칸이 셋이라 전체 폭을 쓴다. */}
        <View style={styles.modeToggle}>
          <SegmentedControl
            options={MODE_OPTIONS}
            value={mode}
            compact
            onChange={(next) => {
              hapticLight('select');
              setMode(next);
            }}
            accessibilityLabel="이동 수단"
          />
        </View>

        {notice ? <Text accessibilityLiveRegion="polite" style={styles.notice}>{notice}</Text> : null}

        {edit.stops.length === 0 ? (
          <View style={styles.emptyBox}>
            <Text style={styles.emptyTitle}>동선에 담긴 곳이 없어요</Text>
            <Text style={styles.emptyBody}>아래 ‘가게 추가’로 담으면 바로 순서를 짜 드려요.</Text>
          </View>
        ) : (
          <ScrollView ref={listRef} style={styles.list} contentContainerStyle={styles.listContent} showsVerticalScrollIndicator={false}>
            <RouteTimeline
              stops={edit.stops}
              legs={legs}
              directionLegs={resolvedLegs}
              mode={mode}
              activeId={focusedId}
              baseUrl={api.baseUrl}
              api={api}
              onFocus={(id) => {
                hapticLight('select');
                setFocusedId((current) => (current === id ? null : id));
              }}
              onMoveUp={(id) => {
                hapticLight('select');
                dispatch({ type: 'moveUp', id });
              }}
              onMoveDown={(id) => {
                hapticLight('select');
                dispatch({ type: 'moveDown', id });
              }}
              onRemove={(id) => {
                hapticLight('select');
                dispatch({ type: 'remove', id });
                setFocusedId((current) => (current === id ? null : current));
              }}
              onDirections={openDirections}
              onSetStart={(id) => {
                hapticLight('select');
                dispatch({ type: 'setStart', id });
              }}
            />
            {resolvedLegs.length ? (
              <Text style={styles.footnote}>{routeDirectionsFootnote(directionsStatus, mode)}</Text>
            ) : null}
          </ScrollView>
        )}

        <View style={styles.footer}>
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel="동선에 가게 추가"
            onPress={() => {
              hapticLight('tap');
              loadOthers();
              setPickerInset(0);
              setPickerOpen(true);
            }}
            containerStyle={styles.footerSlot}
            style={[styles.footerButton, styles.footerSecondary]}
          >
            <Ionicons name="add" size={16} color={colors.ink} />
            <Text style={styles.footerSecondaryText}>가게 추가</Text>
          </PressableScale>
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel="최적 순서로 다시 정렬"
            disabled={!active}
            onPress={() => {
              hapticLight('tap');
              dispatch({ type: 'optimize' });
            }}
            containerStyle={styles.footerSlot}
            style={[styles.footerButton, styles.footerSecondary, !active ? styles.footerOff : null]}
          >
            <Ionicons name="shuffle" size={15} color={colors.ink} />
            <Text style={styles.footerSecondaryText}>최적 순서</Text>
          </PressableScale>
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel="동선대로 이동 시작"
            accessibilityState={{ disabled: !active }}
            disabled={!active}
            onPress={() => {
              hapticLight('tap');
              setTravelOpen(true);
            }}
            containerStyle={styles.footerSlot}
            style={[styles.footerButton, styles.footerPrimary, !active ? styles.footerOff : null]}
          >
            <Ionicons name="navigate" size={15} color={colors.onPrimary} />
            <Text style={styles.footerPrimaryText}>이동 시작</Text>
          </PressableScale>
        </View>
      </View>

      {pickerOpen ? (
        <RouteAddPicker
          api={api}
          title={title}
          primary={pickerPrimary}
          others={pickerOthers}
          loading={extraLoading}
          lastStop={lastStop}
          count={edit.stops.length}
          addedIds={stopIds}
          notice={notice}
          baseUrl={api.baseUrl}
          onAdd={addStop}
          onClose={() => {
            setPickerOpen(false);
            setPickerInset(0);
          }}
          onSheetInsetChange={setPickerInset}
        />
      ) : null}

      {/* 지도에서 고른 곳 — 시트(와 지도 버튼) 위에 배너를 띄워 한 번에 동선에 담는다. */}
      {mapPick && !consoleOpen ? (
        <View
          pointerEvents="box-none"
          style={[styles.pickBannerWrap, { bottom: visibleSheetInset + spacing.md }]}
        >
          <View style={styles.pickBanner}>
            <View style={styles.pickBannerHead}>
              <Ionicons name="location" size={16} color={colors.accentDark} />
              <View style={styles.pickBannerText}>
                <Text style={styles.pickBannerName} numberOfLines={1}>{mapPick.name}</Text>
                {mapPick.region ? <Text style={styles.pickBannerMeta} numberOfLines={1}>{mapPick.region}</Text> : null}
              </View>
              <PressableScale
                accessibilityRole="button"
                accessibilityLabel="지도에서 고른 곳 닫기"
                hitSlop={6}
                haptic={false}
                onPress={() => setMapPick(null)}
                style={styles.pickBannerClose}
              >
                <Ionicons name="close" size={15} color={colors.inkSoft} />
              </PressableScale>
            </View>
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel="여기를 동선에 추가"
              onPress={addMapPick}
              intensity="chip"
              style={styles.pickBannerButton}
            >
              <Ionicons name="add" size={16} color={colors.onPrimary} />
              <Text style={styles.pickBannerButtonText}>여기를 동선에 추가</Text>
            </PressableScale>
          </View>
        </View>
      ) : null}

      {consoleOpen ? (
        <RouteTravelConsole
          api={api}
          stops={edit.stops}
          mode={mode}
          legs={resolvedLegs}
          directionsStatus={directionsStatus}
          onOpenMaps={(legIndex) => openDirections(legIndex + 1)}
          onStopUpdated={handleStopUpdated}
          onClose={() => setTravelOpen(false)}
        />
      ) : null}
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  header: {
    position: 'absolute',
    left: spacing.md,
    right: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  // 2026-12-20 시안: 뒤로 버튼과 제목·부제가 한 흰 알약 안에 들어가고, 오른쪽에 곳 수 알약이 따로 뜼다.
  headerPill: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    paddingLeft: 5,
    paddingRight: spacing.lg,
    paddingVertical: 5,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    ...shadow.bar,
  },
  roundButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceMuted,
  },
  headerText: { flex: 1, minWidth: 0 },
  headerTitle: { ...typography.subtitle, fontWeight: '700', color: colors.ink, lineHeight: 20 },
  headerSub: { ...typography.micro, fontWeight: '500', color: colors.inkFaint, fontSize: 12, lineHeight: 15 },
  headerCount: {
    height: 34,
    fontSize: 13,
    fontWeight: '700',
    lineHeight: 18,
    letterSpacing: -0.2,
    color: colors.ink,
    backgroundColor: colors.surface,
    borderRadius: radius.pill,
    paddingHorizontal: 13,
    paddingVertical: 8,
    overflow: 'hidden',
    ...shadow.bar,
  },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    ...shadow.floating,
  },
  grip: {
    alignSelf: 'center',
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.lineStrong,
    marginBottom: spacing.sm,
  },
  sheetHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  sheetTitleBox: { flex: 1, gap: 2 },
  sheetTitle: { ...typography.heading, fontSize: 20, lineHeight: 25, letterSpacing: -0.5, fontWeight: '700', color: colors.ink },
  sheetSub: { ...typography.micro, fontWeight: '500', color: colors.inkFaint, fontSize: 12, lineHeight: 16 },
  modeToggle: { marginTop: spacing.sm },
  notice: { ...typography.small, color: colors.accentDark, paddingTop: spacing.xs },
  list: { marginTop: spacing.sm, flexShrink: 1 },
  listContent: { paddingBottom: spacing.sm },
  footnote: { ...typography.micro, fontWeight: '400', color: colors.inkFaint, paddingTop: spacing.sm, paddingLeft: 34 + spacing.sm },
  emptyBox: { paddingVertical: spacing.lg, gap: 4 },
  emptyTitle: { ...typography.subtitle, color: colors.ink },
  emptyBody: { ...typography.small, color: colors.inkSoft },
  footer: { flexDirection: 'row', gap: 8, paddingTop: spacing.sm, paddingBottom: spacing.sm },
  /** 세 버튼이 1:1:1 로 꽉 차게 — 폭은 바깥 Pressable(containerStyle)이 정한다. */
  footerSlot: { flex: 1 },
  // 2026-12-21: 50px 알약 버튼 — `가게 추가`·`최적 순서`(회색) + `이동 시작`(검정 주 행동).
  footerButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    minHeight: 50,
    paddingHorizontal: 4,
    borderRadius: radius.pill,
  },
  footerPrimary: { backgroundColor: colors.primary },
  footerPrimaryText: { ...typography.body, fontSize: 14, fontWeight: '700', letterSpacing: -0.3, color: colors.onPrimary },
  footerSecondary: { backgroundColor: colors.surfaceWarm },
  footerSecondaryText: { ...typography.body, fontSize: 14, fontWeight: '700', letterSpacing: -0.3, color: colors.ink },
  footerOff: { opacity: 0.45 },
  // 2026-12-21: 지도에서 고른 곳 확인 배너 — 오른쪽 지도 줌 버튼 자리는 비워 둔다.
  pickBannerWrap: {
    position: 'absolute',
    left: spacing.md,
    right: spacing.screen + 44 + spacing.sm,
    zIndex: 6,
  },
  pickBanner: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: 10,
    gap: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
    ...shadow.floating,
  },
  pickBannerHead: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  pickBannerText: { flex: 1, minWidth: 0, gap: 1 },
  pickBannerName: { ...typography.body, fontSize: 14, fontWeight: '700', letterSpacing: -0.2, color: colors.ink, lineHeight: 18 },
  pickBannerMeta: { ...typography.micro, fontSize: 11.5, fontWeight: '500', color: colors.inkFaint, lineHeight: 15 },
  pickBannerClose: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surfaceMuted },
  pickBannerButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    minHeight: 42,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.pill,
    backgroundColor: colors.primary,
  },
  pickBannerButtonText: { ...typography.small, fontSize: 13.5, fontWeight: '700', letterSpacing: -0.2, color: colors.onPrimary, lineHeight: 18 },
});
