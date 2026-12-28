import { memo, useCallback, useEffect, useMemo, useRef, useState, type ComponentRef, type Dispatch, type SetStateAction } from 'react';
import {
  ActivityIndicator,
  Animated,
  FlatList,
  Keyboard,
  Linking,
  PanResponder,
  RefreshControl,
  ScrollView,
  Platform,
  Share,
  StyleSheet,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { AppText as Text } from '../components/AppText';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import type { Camera } from '@mj-studio/react-native-naver-map';

import { toUserMessage, type ApiClient } from '../api/client';
import type { Category, MapFolder, MapFolderItem, MapSymbolResult, MapSymbolTap, MenuItem, MetaResponse, NearbyPlace, OpeningHours, Place, PlacePayload, PlaceSearchItem, PlaceStatus } from '../api/types';
import { categoryIcon, PlaceCard } from '../components/PlaceCard';
import { Button } from '../components/Button';
import { OpeningHoursBadge, useOpeningHours } from '../components/OpeningHoursBadge';
import { PlaceMap } from '../components/PlaceMap';
import { AppImage } from '../components/AppImage';
import { PhotoViewer, type ViewerPhoto } from '../components/PhotoViewer';
import { PlacePreviewSheet } from '../components/PlacePreviewSheet';
import { PressableScale } from '../components/PressableScale';
import { FadeView } from '../components/FadeView';
import { SourcePostCard } from '../components/SourcePostCard';
import { PublicPlaceSource, showOriginalPost } from '../components/PublicPlaceSource';
import { StatePill } from '../components/StatePill';
import { ErrorNotice } from '../components/ErrorNotice';
import { ListLoading } from '../components/LoadingBlock';
import { SsokSheetHeader } from '../components/SsokSheetHeader';
import { useKeyboardHeight } from '../hooks/useKeyboardHeight';
import { Stagger } from '../components/Stagger';
import { VenuePhoto } from '../components/VenuePhoto';
import { venuePhotoUri } from '../utils/venuePhotoGallery';
import { useVenuePhotos } from '../hooks/useVenuePhotos';
import { readSymbolResult, writeSymbolResult } from '../services/symbolResultCache';
import { offerVisitPhoto } from '../services/visitPhotoFlow';
import { sharePlaceTogether } from '../services/togetherShare';
import { VISIT_PHOTO_NOTICES, shouldAskVisitPhoto, visitPhotoCount, visitPhotoRoomLeft, withVisitPhotos } from '../utils/visitPhotoPrompt';
import { scheduleVenueWarmup } from '../services/venueWarmup';
import { PLACE_HERO_COMPACT_HEIGHT, PlaceCover, PlaceHeroOverlay } from '../components/PlaceHero';
import { FolderBoard } from '../components/FolderBoard';
import { GlassSurface } from '../components/GlassSurface';
import { CustomPinSheet } from '../components/CustomPinSheet';
import { PICK_POINT_BANNER, pinPickTarget, type PinPickTarget } from '../utils/pinPick';
import { NO_CHIP_FILTERS, chipOn, normalizeChipFilters, toggleChip, type ChipFilters, type ChipSelection } from '../utils/filterChips';
import { SortSheet } from '../components/SortSheet';
import { PRICE_FILTERS, matchesPriceFilter } from '../utils/menuSearch';
import { sameMapPlace, shouldDismissPreview, type MapPoint, type MapTapKind } from '../utils/mapPreviewTap';
import { visibleMapBottomInset } from '../utils/mapContentPadding';
import { SelectionBar } from '../components/SelectionBar';
import { BulkFolderSheet } from '../components/BulkFolderSheet';
import { SwipeablePlaceRow } from '../components/SwipeablePlaceRow';
import { NearbySavedSheet } from '../components/NearbySavedSheet';
import { usePlaces, type UsePlacesResult } from '../hooks/usePlaces';
import { useAndroidBack } from '../hooks/useAndroidBack';
import { useConfirmedPlacePhone } from '../hooks/useConfirmedPlacePhone';
import { useMotionSettings } from '../hooks/useMotionSettings';
import { useVenueMenu } from '../hooks/useVenueMenu';
import { motion as motionTokens, folderColorValue, layout, radius, shadow, spacing, touchSize, typography, fontFamily } from '../theme';
import type { ThemeColors } from '../theme/dark';
import { useThemeColors } from '../hooks/useTheme';
import { naverPlaceLink, openRouteLink, routeLinksFor } from '../utils/mapLinks';
import { formatPrice, pricedVenueMenus } from '../utils/shareInput';
import { openWithRouteProvider, rememberRouteProvider, type RouteProvider } from '../services/routePreference';
import { PHOTO_DETAIL_WIDTH, PHOTO_LIST_WIDTH, photoUri, primaryPhoto } from '../utils/photos';
import { COMPACT_PHOTO_LIMIT, COMPACT_PHOTO_WIDTH, compactStripPhotos, placeGalleryUris } from '../utils/placeGallery';
import { categoryForSearchItem, searchItemDistanceLabel, searchItemRegion, searchItemToPayload, searchSummary, searchResultNumber, SEARCH_HINTS } from '../utils/placeSearch';
import { findDuplicatePlace, placeKeyFromUrl } from '../utils/duplicatePlace';
import { SORT_LABELS, distanceBadge, mapCenter, sortPlaces, type LatLng, type PlaceSort } from '../utils/nearSort';
import { listOriginFor, searchOriginFor } from '../utils/searchOrigin';
import {
  SHEET_SWIPE_THRESHOLD,
  mapControlsBottom,
  mapControlsVisible,
  searchSheetHeight,
  searchSheetKeyboardOverlap,
  nextSheetForSwipe,
  nextSheetForTap,
  sheetShowsList,
  sheetToggleLabel,
  type SheetMode,
} from '../utils/homeSheet';
import { getCurrentLocation } from '../services/currentLocation';
import { hapticLight } from '../services/haptics';
import { showToast } from '../services/appFeedback';
import { clearRecentActivity, readRecentPlaces, readRecentSearches, rememberPlaceViewed, rememberSearch, type RecentPlace } from '../services/recentActivity';
import { staleUnvisitedPlaces } from '../services/smartReminder';
import { describeOpeningHours } from '../utils/openingHours';
import { confirmAction } from '../utils/confirmAction';
import { previewPage, swipePreviewId } from '../utils/previewSwipe';
import { ROUTE_HINT_TOAST_MS, routeEntryAccessibilityLabel, routeEntryHint, routeEntryLabel, routeEntryReady } from '../utils/routeEntry';
import { showMapChrome as shouldShowMapChrome } from '../utils/copyConsistency20261218';

import { STANDARD_EASING } from '../theme/easing';

export interface HomeScreenProps {
  api: ApiClient;
  meta: MetaResponse | null;
  revision: number;
  basePlaces: UsePlacesResult;
  sessionOwner: string | null;
  deletedPlaceIds: ReadonlySet<string>;
  active?: boolean;
  onSelectPlace: (place: Place) => void;
  /** 공유 시트로 장소 저장(기존 흐름). */
  onSearchToAdd: (query: string) => void;
  /** 빈 화면의 첫 장소 담기: 링크를 붙여넣는 시트를 연다. */
  onStartLink: () => void;
  /** 내 지도 공유하기(issue #11). */
  onShareMap: () => void;
  /**
   * 폴더 관리 화면을 연다. `create: true` 면 빈 관리 화면 대신 폴더 만들기 폼을 바로 띄운다
   * (2026-12-18 AI 테스터 소라: '첫 폴더 만들기'가 빈 화면을 한 번 더 거쳤다).
   */
  onOpenFolders: (options?: { create?: boolean }) => void;
  /** 이 목록(폴더·지도 목록)의 장소들로 동선 화면을 연다(2026-12-15). */
  onOpenRoute: (places: Place[], title: string) => void;
  /** 파티 목록을 연다(2026-12-14) — 시트 머리말 `동선` 옆의 `파티` 버튼. */
  onOpenParty: () => void;
  onOpenPlaceFolders: (place: Place) => void;
  /** 장소 삭제 요청(App 이 화면에서 바로 숨기고 5초 되돌리기를 받는다). */
  onRequestDelete?: (place: Place) => void;
  focusPlaceId?: string | null;
  focusPlace?: Place | null;
  rememberedCamera?: Camera;
  onRememberCamera?: (camera: Camera) => void;
  onFocusHandled?: () => void;
  startInSaved?: boolean;
  folderId: string | null;
  onFolderChange: Dispatch<SetStateAction<string | null>>;
  savedFolderOpen: boolean;
  onSavedFolderOpenChange: (open: boolean) => void;
  analysisResultCount: number;
  onOpenAnalysis: () => void;
  onShowPlaceOnMap: (place: Place) => void;
  onMapPlaceSaved: () => void;
  /** 마지막 화면 상태에서 되살릴 필터·정렬(#16). */
  initialFilters?: { status: PlaceStatus | null; category: Category | null; tag: string | null; sort: PlaceSort } | null;
  /** 필터·정렬이 바뀌면 알린다(App 이 기기에 저장한다, #16). */
  onFiltersChange?: (filters: { status: PlaceStatus | null; category: Category | null; tag: string | null; sort: PlaceSort }) => void;
}

type SymbolSelection = { tap: MapSymbolTap; result?: MapSymbolResult; payload?: PlacePayload; error?: string; saveError?: string };

/** 지도 화면의 필터 칩: 전체 · 안 간 곳 · 다녀온 · 카테고리. 폴더·태그와 겹쳐서 걸린다. */
// 영업시간 배치 크기. 서버는 한 요청에 60곳까지 받고 레이트리밋은 요청당 1회다.
// 20곳씩 나눠 여러 요청을 보내도 한도(분당 20회)에 여유가 있다.
const HOURS_BATCH_SIZE = 20;

const CATEGORY_FILTERS: { key: Category; label: string }[] = [
  { key: '맛집', label: '맛집' },
  { key: '카페', label: '카페' },
  { key: '술집', label: '술집' },
  { key: '쇼핑', label: '쇼핑' },
  { key: '숙소', label: '숙소' },
  // '기타'(전시·팝업 포함)도 골라 볼 수 있게 한다. 이 칩이 없으면 viewState에서 복원된
  // '기타' 필터를 해제할 방법이 없었다(5차 점검).
  { key: '기타', label: '기타' },
];

function HomeScreenView({
  api,
  meta,
  revision,
  basePlaces,
  sessionOwner,
  deletedPlaceIds,
  active = true,
  onSelectPlace,
  onSearchToAdd,
  onStartLink,
  onShareMap,
  onOpenFolders,
  onOpenRoute,
  onOpenParty,
  onOpenPlaceFolders,
  onRequestDelete,
  focusPlaceId = null,
  focusPlace = null,
  rememberedCamera,
  onRememberCamera,
  onFocusHandled,
  startInSaved = false,
  folderId,
  onFolderChange: setFolderId,
  savedFolderOpen,
  onSavedFolderOpenChange: setSavedFolderOpen,
  analysisResultCount,
  onOpenAnalysis,
  onShowPlaceOnMap,
  onMapPlaceSaved,
  initialFilters = null,
  onFiltersChange,
}: HomeScreenProps) {
  const insets = useSafeAreaInsets();
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { height: screenHeight, width: screenWidth } = useWindowDimensions();
  const gutter = screenWidth < layout.narrowWidth ? spacing.md : spacing.screen;
  // 2026-12-20 시안: 지도 위 검색바·칩 줄은 좌우 16px 여백. (넓은 화면에서는 가운데 560px 안으로 모은다)
  const mapInset = Math.max(spacing.lg, (screenWidth - layout.contentMaxWidth) / 2);
  const [mapHeight, setMapHeight] = useState(0);
  // 검색바·필터 칩이 차지하는 세로 높이. 시트가 그 아래에서 시작하게 한다(2026-12-09 A-1).
  const [topBarHeight, setTopBarHeight] = useState(0);
  const motion = useMotionSettings();
  const motionOn = motion.animated;
  const sheetOffset = useRef(new Animated.Value(0)).current;
  const sheetLayout = useRef<{ mode: SheetMode; height: number } | null>(null);
  const dragOffset = useRef(0);
  const [status, setStatus] = useState<PlaceStatus | null>(initialFilters?.status ?? null);
  const [category, setCategory] = useState<Category | null>(initialFilters?.category ?? null);
  // 자유 태그 칩: 누르면 그 태그로 바로 필터(통합 검색과 같은 목록에서 찾는다).
  const [tag, setTag] = useState<string | null>(initialFilters?.tag ?? null);
  // 동네·세부 업종 칩(#45).
  const [regionFilter, setRegionFilter] = useState<string | null>(null);
  const [subCategoryFilter, setSubCategoryFilter] = useState<string | null>(null);
  // 정렬: 최신순 | 가까운 순(피드맵) | 별점 | 이름(#46). 가까운 순은 현재 위치, 없으면 지도 중심 좌표를 쓴다.
  const [sort, setSort] = useState<PlaceSort>(initialFilters?.sort ?? 'recent');
  const [sortOpen, setSortOpen] = useState(false);
  const [origin, setOrigin] = useState<LatLng | null>(null);
  const [locating, setLocating] = useState(false);
  const [locationNote, setLocationNote] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const searchText = query.trim();
  // 2026-12-23 성능: 검색어를 칠 때마다 바뀌는 searchText 를 오래 사는 콜백(openSavedPreview 등)이
  // 의존성으로 잡으면 그 콜백이 매 타건 새로 만들어져 지도·목록 메모가 모두 풀린다. ref 로 읽는다.
  const searchTextRef = useRef(searchText);
  searchTextRef.current = searchText;
  const [mapSearching, setMapSearching] = useState(false);
  const [publicSearch, setPublicSearch] = useState<{ query: string; items: PlaceSearchItem[]; message: string | null; error: boolean } | null>(null);
  const [searchRetry, setSearchRetry] = useState(0);
  const [mapFoldersOpen, setMapFoldersOpen] = useState(false);
  // 시트 머리말 `···`: 정렬·폴더·주변 같은 보조 기능은 접어 두고 필요할 때만 펼친다(쏙핀).
  const [sheetMenuOpen, setSheetMenuOpen] = useState(false);
  // 검색 결과 '내 지도에 있는 곳' 3곳 제한 → '모두 보기'(#3).
  const [showAllMatches, setShowAllMatches] = useState(false);
  // ── 2단계: 최근 검색·최근 본 장소(#5) ──
  const [recentSearches, setRecentSearches] = useState<string[]>([]);
  const [recentPlaces, setRecentPlaces] = useState<RecentPlace[]>([]);
  // 지도에 보이는 영역(지금 보는 지도 중심을 검색 기준점으로 쓴다).
  const [mapBounds, setMapBounds] = useState<{ west: number; south: number; east: number; north: number } | null>(null);
  // ── 임의 지점 저장(#7) ──
  const [pickPointMode, setPickPointMode] = useState(false);
  // 이름표(가게·건물)를 눌러 열면 그 이름을 함께 들고 온다. 빈 곳이면 name 은 null(2026-12-15).
  const [customPoint, setCustomPoint] = useState<PinPickTarget | null>(null);
  // ── 메뉴 가격 칩(#55) ──
  const [priceFilter, setPriceFilter] = useState<string | null>(null);
  // ── 지금 영업 중(#44) ──
  const [openNow, setOpenNow] = useState(false);
  // 칩 묶음의 최신 값. 영업시간 확인처럼 기다리는 뒤에도 단일 선택(칩 하나)을 지키게 한다.
  const chipFiltersRef = useRef<ChipFilters>(NO_CHIP_FILTERS);
  // 다른 칩을 내리고 '지금 영업 중'으로 넘어올 때, 목록이 새 기준으로 바뀐 뒤 영업시간을 확인한다.
  const [openNowPending, setOpenNowPending] = useState(false);
  const [hoursBusy, setHoursBusy] = useState(false);
  const [hoursById, setHoursById] = useState<Record<string, OpeningHours | null>>({});
  // ── 이 주변 저장(#47) ──
  const [nearbyOpen, setNearbyOpen] = useState(false);
  const [nearbyLoading, setNearbyLoading] = useState(false);
  const [nearbyError, setNearbyError] = useState<string | null>(null);
  const [nearbyItems, setNearbyItems] = useState<NearbyPlace[]>([]);
  const [nearbyMatched, setNearbyMatched] = useState(0);
  // ── 여러 곳 한 번에(#11) ──
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [bulkFolderOpen, setBulkFolderOpen] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  // ── 담은 곳 목록 행 스와이프(2026-12-21): 한 행만 열리고, 폴더/삭제를 바로 실행한다 ──
  const [swipeOpenId, setSwipeOpenId] = useState<string | null>(null);
  const [rowFolderPlace, setRowFolderPlace] = useState<Place | null>(null);
  // ── 2주 넘은 안 간 곳(#51) ──
  const [reminderDismissed, setReminderDismissed] = useState(false);
  // 키보드가 결과를 가리지 않게 검색 시트 높이를 키운다(#4).
  const keyboardHeight = useKeyboardHeight();
  // 시트가 실제로 들어가는 컨테이너는 화면이 아니라 탭바·광고배너 위까지다.
  const sheetContainerHeight = mapHeight || screenHeight;
  const searchKeyboardOverlap = searchSheetKeyboardOverlap({
    screenHeight, containerHeight: sheetContainerHeight, keyboardHeight,
  });
  // 검색은 텍스트를 넣기 전부터 검색 화면(쏙핀처럼)을 연다. 담기 시트 안에서는 기존 목록을 그대로 둔다.
  const showMapSearch = !startInSaved && mapSearching;
  // 드래그·탭 처리(useCallback/useMemo)가 최신 검색 상태를 보게 하는 ref.
  const mapSearchingRef = useRef(mapSearching);
  mapSearchingRef.current = mapSearching;
  // 지도 중심(마지막 카메라)은 화면마다 바뀌므로 ref로 들고 있다가 검색할 때만 꺼낸다.
  const cameraRef = useRef<Camera | undefined>(rememberedCamera);
  useEffect(() => {
    cameraRef.current = rememberedCamera;
  }, [rememberedCamera]);
  /**
   * 지금 보고 있는 지도 중심. 영역(region idle)을 알면 그 가운데를, 모르면 카메라 좌표를 쓴다.
   * 카메라 좌표는 ref에 있어 메모 의존성으로 잡히지 않으므로, 검색 시점에 계산한다
   * (예전에는 mapBounds 만 의존해 첫 이동 전까지 중심이 비어 있었다).
   */
  const viewCenterNow = useCallback((): { latitude: number; longitude: number } | null => {
    if (mapBounds) {
      return {
        latitude: (mapBounds.south + mapBounds.north) / 2,
        longitude: (mapBounds.west + mapBounds.east) / 2,
      };
    }
    const camera = cameraRef.current;
    return camera ? { latitude: camera.latitude, longitude: camera.longitude } : null;
  }, [mapBounds]);
  /**
   * 검색 기준점: '가까운 순'에서만 내 위치(GPS)를 쓴다.
   * 다른 정렬에서는 예전 GPS를 다시 싣지 않고 지금 보는 지도 중심으로 검색하며,
   * 지도 중심을 아직 모르면 위치 없이 검색한다(`utils/searchOrigin.ts`).
   */
  const searchOrigin = useCallback((): { lat: number; lng: number } | null =>
    searchOriginFor({ sort, location: origin, camera: viewCenterNow() }), [origin, sort, viewCenterNow]);

  // 검색어가 바뀌면 '모두 보기'는 다시 접는다.
  useEffect(() => {
    setShowAllMatches(false);
  }, [searchText]);

  useEffect(() => {
    if (!showMapSearch || searchText.length < 2) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void api.searchPlaces(searchText, 8, { signal: controller.signal, origin: searchOrigin() }).then(({ items, warnings }) => {
        if (!controller.signal.aborted) setPublicSearch({ query: searchText, items, message: searchSummary(items.length, warnings), error: false });
      }).catch((error: unknown) => {
        if (!controller.signal.aborted) setPublicSearch({ query: searchText, items: [], message: toUserMessage(error), error: true });
      });
    }, 350);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [api, searchOrigin, searchRetry, searchText, showMapSearch]);

  const SMART_CARD_KEY = 'pinmap.smartReminder.cardDismissed.v1';

  // 최근 검색·최근 본 장소(#5): 기기에만 남는다(계정별).
  useEffect(() => {
    if (!sessionOwner) { setRecentSearches([]); setRecentPlaces([]); return undefined; }
    let active = true;
    void readRecentSearches(AsyncStorage, api.baseUrl, sessionOwner)
      .then((items) => { if (active) setRecentSearches(items); })
      .catch(() => undefined);
    void readRecentPlaces(AsyncStorage, api.baseUrl, sessionOwner)
      .then((items) => { if (active) setRecentPlaces(items); })
      .catch(() => undefined);
    return () => { active = false; };
  }, [api.baseUrl, sessionOwner]);

  const rememberQuery = useCallback((term: string) => {
    if (!sessionOwner) return;
    void rememberSearch(AsyncStorage, api.baseUrl, sessionOwner, term)
      .then(setRecentSearches)
      .catch(() => undefined);
  }, [api.baseUrl, sessionOwner]);

  const clearRecent = useCallback(() => {
    setRecentSearches([]);
    setRecentPlaces([]);
    if (!sessionOwner) return;
    void clearRecentActivity(AsyncStorage, api.baseUrl, sessionOwner).catch(() => undefined);
  }, [api.baseUrl, sessionOwner]);

  // 2주 넘게 안 가 본 곳(#51): 저장 탭 위 한 줄 카드. 닫으면 일주일 조용히.
  useEffect(() => {
    if (!sessionOwner) { setReminderDismissed(true); return undefined; }
    let active = true;
    void AsyncStorage.getItem(SMART_CARD_KEY).then((raw) => {
      if (!active) return;
      const at = raw ? Date.parse(raw) : Number.NaN;
      setReminderDismissed(Number.isFinite(at) && Date.now() - at < 7 * 24 * 60 * 60 * 1000);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [sessionOwner]);

  // 마지막 화면 상태 복원(#16): 저장본이 늦게 도착하면 한 번만 화면 값에 적용한다.
  const appliedInitialView = useRef(false);
  useEffect(() => {
    if (appliedInitialView.current || !initialFilters || !sessionOwner) return;
    appliedInitialView.current = true;
    // 예전에 저장된 화면 상태가 칩을 둘 이상 켜고 있었으면 하나만 남긴다(2026-12-15, 단일 선택).
    const restored = normalizeChipFilters({
      ...NO_CHIP_FILTERS, status: initialFilters.status, category: initialFilters.category, tag: initialFilters.tag,
    });
    setStatus(restored.status);
    setCategory(restored.category);
    setTag(restored.tag);
    setSort(initialFilters.sort);
  }, [initialFilters, sessionOwner]);

  // 필터·정렬이 바뀌면 App 에 알려 기기에 저장한다(#16).
  useEffect(() => {
    onFiltersChange?.({ status, category, tag, sort });
  }, [category, onFiltersChange, sort, status, tag]);

  /** 지도 카메라가 멈출 때마다 같은 값이면 상태를 그대로 둔다(불필요한 재조회 방지). */
  const rememberBounds = useCallback((next: { west: number; south: number; east: number; north: number }) => {
    setMapBounds((current) => (
      current
        && Math.abs(current.west - next.west) < 1e-6 && Math.abs(current.south - next.south) < 1e-6
        && Math.abs(current.east - next.east) < 1e-6 && Math.abs(current.north - next.north) < 1e-6
        ? current
        : next
    ));
  }, []);

  // 이 주변 저장(#47): 이미 있는 /api/places/nearby 로 현재 위치 반경 500m만.
  const loadNearby = useCallback(async () => {
    setNearbyLoading(true);
    setNearbyError(null);
    try {
      const reading = await getCurrentLocation();
      if (!reading.location) {
        setNearbyError(reading.permission === 'denied'
          ? '위치 권한을 허용하면 이 주변 저장 장소를 볼 수 있어요.'
          : '현재 위치를 확인하지 못했어요.');
        return;
      }
      const result = await api.getNearbyPlaces(reading.location.lat, reading.location.lng, 500, { limit: 30, status: 'all' });
      setNearbyItems(result.items);
      setNearbyMatched(result.matched);
    } catch (failure) {
      setNearbyError(toUserMessage(failure));
    } finally {
      setNearbyLoading(false);
    }
  }, [api]);
  const openNearby = useCallback(() => {
    setNearbyOpen(true);
    hapticLight('select');
    void loadNearby();
  }, [loadNearby]);

  // 여러 곳 한 번에(#11).
  const selectionMode = selectedIds.size > 0;
  const toggleSelected = useCallback((id: string) => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }, []);
  const startSelection = useCallback((id: string) => {
    hapticLight('select');
    setSelectedIds(new Set([id]));
  }, []);
  const exitSelection = useCallback(() => setSelectedIds(new Set()), []);
  const removeSelected = useCallback(() => {
    const ids = [...selectedIds];
    if (!ids.length || bulkBusy) return;
    // 되돌릴 수 없는 일은 손끝에 먼저 알린다(경고 진동).
    hapticLight('warning');
    confirmAction({
      title: `${ids.length}곳을 지울까요?`,
      message: '내 지도에서 지웁니다. 한 번에 여러 곳이라 되돌릴 수 없어요.',
      confirmLabel: '지우기',
      onConfirm: () => {
        setBulkBusy(true);
        void api.batchDeletePlaces(ids)
          .then((result) => {
            hapticLight('success');
            showToast(`${result.count}곳을 지웠어요`, { tone: 'success' });
            setSelectedIds(new Set());
            onMapPlaceSaved();
          })
          .catch((failure: unknown) => showToast(toUserMessage(failure), { tone: 'error' }))
          .finally(() => setBulkBusy(false));
      },
    });
  }, [api, bulkBusy, onMapPlaceSaved, selectedIds]);

  /** 스와이프 `삭제`: 실수로 바로 지워지지 않게 한 번 확인한 뒤 기존 삭제 흐름으로 넘긴다. */
  const deleteSwipePlace = useCallback((place: Place) => {
    setSwipeOpenId(null);
    hapticLight('warning');
    confirmAction({
      title: `${place.name} 장소를 지울까요?`,
      message: '내 지도에서 지웁니다. 되돌릴 수 없어요.',
      confirmLabel: '지우기',
      onConfirm: () => {
        if (onRequestDelete) {
          onRequestDelete(place);
          return;
        }
        void api.deletePlace(place.id)
          .then(() => {
            hapticLight('success');
            showToast(`${place.name} 장소를 삭제했어요`, { tone: 'success' });
            onMapPlaceSaved();
          })
          .catch((failure: unknown) => showToast(toUserMessage(failure), { tone: 'error' }));
      },
    });
  }, [api, onMapPlaceSaved, onRequestDelete]);

  // 최근 본 장소(#5): 미리보기 카드를 열 때마다 한 번 남긴다.
  const rememberViewed = useCallback((place: Place) => {
    if (!sessionOwner) return;
    void rememberPlaceViewed(AsyncStorage, api.baseUrl, sessionOwner, {
      id: place.id, name: place.name, region: place.region,
      category: place.category, lat: place.lat, lng: place.lng,
    }).then(setRecentPlaces).catch(() => undefined);
  }, [api.baseUrl, sessionOwner]);

  const openDirections = async (place: Pick<Place, 'name' | 'lat' | 'lng'> & Partial<Pick<Place, 'id' | 'route_links'>>) => {
    const links = place.route_links ?? routeLinksFor(place);
    if (!links) return;
    const open = async (provider: RouteProvider) => {
      const link = links[provider];
      if (!link) return;
      try {
        await openRouteLink(link, Linking, Platform.OS);
        void rememberRouteProvider(provider);
        const event = provider === 'tmap' ? 'tmap_route' : provider === 'naver' ? 'naver_route' : 'kakao_route';
        if (place.id) void api.trackOutbound(place.id, event).catch(() => undefined);
      } catch {
        showToast('길찾기를 열지 못했어요. 잠시 뒤 다시 시도해 주세요.', { tone: 'error' });
      }
    };
    await openWithRouteProvider(open);
  };
  // 2026-12-21 2단계 개편: 기본은 가로 미리보기 카드가 보이는 접힘(peek). 최소 접힘(min)은 없다.
  const [sheet, setSheet] = useState<SheetMode>('peek');
  // 드래그 콜백은 오래 살아 있으므로 최신 단계를 ref로도 들고 있는다.
  const sheetRef = useRef<SheetMode>('peek');
  const mapSearchInput = useRef<ComponentRef<typeof TextInput>>(null);
  const [preview, setPreview] = useState<Place | null>(null);
  // 미리보기 카드의 '다녀왔어요' 원탭 도장: 누르는 즉시 서버에 저장한다.
  const [visitBusy, setVisitBusy] = useState<string | null>(null);
  const [visitNotice, setVisitNotice] = useState<string | null>(null);
  // 도장을 찍은 직후 방문 사진을 묻고 올리는 동안 true — 연타로 두 번 묻지 않게 한다.
  const visitPhotoBusy = useRef(false);
  // '같이 가자': 링크를 받아 공유 창을 여는 동안 그 카드의 버튼만 잠근다.
  const [shareBusy, setShareBusy] = useState<string | null>(null);
  const focusedPreviewId = useRef<string | null>(null);
  const [symbol, setSymbol] = useState<SymbolSelection | null>(null);
  const activeSymbol = useRef<MapSymbolTap | null>(null);
  const pendingSymbolSave = useRef(false);
  const [symbolSaving, setSymbolSaving] = useState(false);
  const symbolTap = symbol?.tap;
  const savedPreview = preview ?? symbol?.result?.saved ?? null;
  const symbolPlace = symbol?.result?.place ?? null;
  const hasPreview = Boolean(savedPreview || symbol);
  const [previewExpanded, setPreviewExpanded] = useState(false);
  const [previewClosing, setPreviewClosing] = useState(false);
  const [previewHeight, setPreviewHeight] = useState(0);
  /** 하단 시트가 지금 실제로 차지하는 높이(px). 지도 도구 버튼 여백을 시트 높이에 맞추는 데 쓴다. */
  const [sheetHeight, setSheetHeight] = useState(0);
  const previewId = symbolTap ? `${symbolTap.caption}:${symbolTap.latitude}:${symbolTap.longitude}` : preview?.id;
  const setPlaceCardExpanded = useCallback((expanded: boolean) => {
    hapticLight('select');
    setPreviewExpanded(expanded);
  }, []);

  /** 닫힘 애니메이션이 끝나기를 기다리지 않고도 카드를 확실히 지우는 안전장치(아래 requestPreviewClose). */
  const closeFallback = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearCloseFallback = useCallback(() => {
    if (!closeFallback.current) return;
    clearTimeout(closeFallback.current);
    closeFallback.current = null;
  }, []);

  const closeSymbol = useCallback(() => {
    activeSymbol.current = null;
    setSymbol(null);
  }, []);

  const closePreview = useCallback(() => {
    clearCloseFallback();
    focusedPreviewId.current = null;
    dragOffset.current = 0;
    sheetOffset.stopAnimation();
    sheetOffset.setValue(0);
    setPreview(null);
    closeSymbol();
    setPreviewClosing(false);
  }, [clearCloseFallback, closeSymbol, sheetOffset]);

  /**
   * 카드 닫기 요청. 시트는 닫힘 애니메이션이 끝나면 `onDismissed` 로 실제로 카드를 지운다.
   * 애니메이션이 끝 신호를 주지 않는 경우(제스처 도중 닫힘·모션 설정 전환 등)에도 카드가 화면에
   * 남지 않게, 짧게 기다렸다가 한 번 더 확실히 지운다(2026-12-12 "지도 눌렀을때 카드가
   * 안내려가는 오류").
   */
  const requestPreviewClose = useCallback(() => {
    setPreviewClosing(true);
    clearCloseFallback();
    closeFallback.current = setTimeout(() => {
      closeFallback.current = null;
      closePreview();
    }, 700);
  }, [clearCloseFallback, closePreview]);

  /**
   * 지도 탭(빈 곳·이름표)이 떠 있는 카드를 내려야 하는지 보고, 내린다.
   * - 빈 곳: 언제나 내린다(펼친 카드도 한 번에).
   * - 이름표: 지금 카드에 떠 있는 장소일 때만 내린다 — 핀 이름표를 살짝 눌렸을 때
   *   같은 카드가 다시 열려 "안 내려가는" 것처럼 보이던 문제를 없앤다.
   * - 지도를 끌거나 줄인 것은 탭이 아니라 여기로 오지 않는다.
   */
  const previewPoint = savedPreview?.lat != null && savedPreview?.lng != null
    ? { name: savedPreview.name, latitude: savedPreview.lat, longitude: savedPreview.lng }
    : symbol?.tap
      ? { name: symbol.tap.caption, latitude: symbol.tap.latitude, longitude: symbol.tap.longitude }
      : null;
  const dismissPreviewOnMapTap = useCallback((kind: MapTapKind, tapped?: MapPoint | null) => {
    const sameAsPreview = kind === 'symbol' && tapped ? sameMapPlace(previewPoint, tapped) : false;
    if (!shouldDismissPreview(kind, { hasPreview, sameAsPreview })) return false;
    requestPreviewClose();
    return true;
  }, [hasPreview, previewPoint, requestPreviewClose]);

  // 지도 마커(PinMarker)는 memo 다. 이 콜백들이 매 렌더 새로 만들어지면 마커의 onSelect 가 바뀌어
  // 핀 수만큼 다시 그린다. ref·setState 만 보게 해 useCallback 으로 고정한다(2026-12-23 성능).
  const openSymbol = useCallback((event: MapSymbolTap) => {
    clearCloseFallback();
    const caption = event.caption.trim().slice(0, 80);
    if (!caption || !Number.isFinite(event.latitude) || !Number.isFinite(event.longitude)) return;
    const previous = activeSymbol.current;
    if (previous?.caption === caption && previous.latitude === event.latitude && previous.longitude === event.longitude) return;
    const tap = { ...event, caption };
    activeSymbol.current = tap;
    Keyboard.dismiss();
    setMapSearching(false);
    setQuery('');
    hapticLight('select');
    setPreview(null);
    setPreviewExpanded(false);
    setPreviewClosing(false);
    // 2026-12-13: 같은 이름표를 다시 눌렀으면 방금 받은 이름·사진을 캐시에서 **바로** 쓴다.
    const cached = readSymbolResult(tap);
    setSymbol(cached ? { tap, result: cached } : { tap });
  }, [clearCloseFallback]);

  const openSearchItem = useCallback((item: PlaceSearchItem) => {
    if (searchTextRef.current) rememberQuery(searchTextRef.current);
    const payload = searchItemToPayload(item);
    if (!payload || !Number.isFinite(item.lat) || !Number.isFinite(item.lng) || item.lat == null || item.lng == null) return;
    const tap = { caption: payload.name, latitude: item.lat, longitude: item.lng };
    activeSymbol.current = tap;
    Keyboard.dismiss();
    hapticLight('select');
    setPreview(null);
    setPreviewExpanded(false);
    setPreviewClosing(false);
    setSymbol({ tap, payload, result: {
      saved: null, photo_path: null,
      place: { name: payload.name, address: payload.address ?? '', region: payload.region ?? null, category: payload.category ?? '기타',
        provider_category: item.category ?? null, lat: item.lat, lng: item.lng, phone: item.phone ?? null,
        source_url: payload.source_url ?? null, menus: [], menu_source: null },
    } });
  }, [rememberQuery]);

  useEffect(() => {
    if (!symbolTap || symbol?.payload || symbol?.result) return;
    const controller = new AbortController();
    // 카드에 사진이 바로 뜨도록 사진까지 함께 받는다(2026-12-13). 받은 결과는 10분 캐시한다.
    void api.getMapSymbol(symbolTap, { includePhoto: true, signal: controller.signal }).then((result) => {
      if (controller.signal.aborted || activeSymbol.current !== symbolTap) return;
      writeSymbolResult(symbolTap, result);
      setSymbol({ tap: symbolTap, result });
    }).catch((error: unknown) => {
      if (!controller.signal.aborted && activeSymbol.current === symbolTap) {
        setSymbol({ tap: symbolTap, error: toUserMessage(error) });
      }
    });
    return () => controller.abort();
  }, [api, symbol?.payload, symbol?.result, symbolTap]);

  useEffect(() => {
    if (!active) closeSymbol();
  }, [active, closeSymbol]);
  // 다른 탭으로 가거나 화면이 가려지면 지점 고르기를 끝낸다(돌아왔을 때 지도 탭이 저장 모드로
  // 남아 있으면 엉뚱한 곳을 담게 된다).
  useEffect(() => {
    if (!active) setPickPointMode(false);
  }, [active]);
  // 화면이 가려지면(탭 전환·상세 열기) 다중 선택을 끝낸다.
  useEffect(() => {
    if (!active) setSelectedIds(new Set());
  }, [active]);
  useEffect(() => () => { activeSymbol.current = null; }, []);

  const saveSymbol = async (mode: 'map' | 'folder' = 'map') => {
    if (!symbolTap || !symbolPlace || activeSymbol.current !== symbolTap || pendingSymbolSave.current) return;
    pendingSymbolSave.current = true;
    setSymbolSaving(true);
    setSymbol((current) => current ? { ...current, saveError: undefined } : current);
    try {
      let place: Place;
      let duplicate = false;
      if (symbol?.payload) {
        place = await api.createPlace(symbol.payload, { reuseExisting: true });
        duplicate = place.duplicate === true;
      } else {
        const result = await api.saveMapSymbol(symbolTap, symbolPlace);
        place = result.place;
        duplicate = !result.created;
      }
      onMapPlaceSaved();
      if (duplicate) {
        // 새로 쌓지 않고 기존 장소를 열어 준다.
        hapticLight('select');
        showToast('이미 내 지도에 있는 곳이에요. 저장된 장소로 이동할게요.', { tone: 'info' });
      } else {
        hapticLight('success');
      }
      if (activeSymbol.current === symbolTap) {
        closeSymbol();
        // 쏙핀처럼 '지도에서 보기'로 바로 가거나, 폴더를 골라 그 자리에서 담는다.
        if (mode === 'folder') onOpenPlaceFolders(place);
        else onShowPlaceOnMap(place);
      }
    } catch (error: unknown) {
      if (activeSymbol.current === symbolTap) {
        setSymbol((current) => current ? { ...current, saveError: toUserMessage(error) } : current);
      }
    } finally {
      pendingSymbolSave.current = false;
      setSymbolSaving(false);
    }
  };

  useEffect(() => {
    if (hasPreview) return;
    setPreviewExpanded(false);
    setPreviewHeight(0);
    setPreviewClosing(false);
  }, [hasPreview]);
  const hasFilters = Boolean(status || category || tag || regionFilter || subCategoryFilter || openNow || priceFilter || folderId);
  const [folders, setFolders] = useState<MapFolder<MapFolderItem>[]>([]);
  const [foldersLoading, setFoldersLoading] = useState(true);
  const [foldersError, setFoldersError] = useState(false);
  const [foldersRetry, setFoldersRetry] = useState(0);
  const [folder, setFolder] = useState<MapFolder | null>(null);
  const sharingFolder = useRef(false);
  const [folderFailure, setFolderFailure] = useState<{ id: string; message: string } | null>(null);
  const [folderLoading, setFolderLoading] = useState(false);
  const [folderRetry, setFolderRetry] = useState(0);

  const requestFolderShare = (item: MapFolder<MapFolderItem>) => {
    if (sharingFolder.current) return;
    sharingFolder.current = true;
    const release = () => { sharingFolder.current = false; };
    confirmAction({
      title: '이 폴더를 공유할까요?',
      message: `‘${item.title}’에 담은 ${item.place_count}곳을 공유해요.`,
      confirmLabel: '공유',
      destructive: false,
      onCancel: release,
      onConfirm: () => {
        void api.shareFolder(item.id)
          .then((result) => Share.share({ message: result.share_text }))
          .catch((error: unknown) => showToast(`폴더를 공유하지 못했어요. ${toUserMessage(error)}`, { tone: 'error' }))
          .finally(release);
      },
    });
  };

  useEffect(() => {
    let active = true;
    setFoldersLoading(true);
    setFoldersError(false);
    void api.listFolders().then(({ items }) => {
      if (!active) return;
      setFolders(items);
      setFolderId((current) => items.some((item) => item.id === current) ? current : null);
    }).catch(() => {
      if (active) setFoldersError(true);
    }).finally(() => {
      if (active) setFoldersLoading(false);
    });
    return () => { active = false; };
  }, [api, foldersRetry, revision, setFolderId]);

  useEffect(() => {
    if (!folderId) return;
    let active = true;
    setFolderLoading(true);
    setFolderFailure(null);
    void api.getFolder(folderId).then((result) => {
      if (active) setFolder(result);
    }).catch((error: unknown) => {
      if (active) setFolderFailure({ id: folderId, message: toUserMessage(error) });
    }).finally(() => {
      if (active) setFolderLoading(false);
    });
    return () => { active = false; };
  }, [api, folderId, folderRetry, revision]);

  const filter = useMemo(
    () => ({
      tag: showMapSearch ? null : tag,
      status: showMapSearch ? null : status,
      category: showMapSearch ? null : category,
      subCategory: showMapSearch ? null : subCategoryFilter,
      region: showMapSearch ? null : regionFilter,
      q: query, sort, origin: listOriginFor(sort, origin),
      priceFilter: showMapSearch ? null : priceFilter,
    }),
    [tag, status, category, subCategoryFilter, regionFilter, query, sort, origin, showMapSearch, priceFilter],
  );
  const filtered = Boolean(filter.tag || filter.status || filter.category || filter.subCategory
    || filter.region || filter.priceFilter || searchText || (filter.sort === 'near' && filter.origin));
  const filteredPlaces = usePlaces(api, filter, revision, Boolean(sessionOwner) && filtered && !folderId, sessionOwner);
  const { places: fetchedPage, loading: placesLoading, error: placesError, reload: reloadPlaces,
    loadMore, hasMore, loadingMore, moreError } = filtered ? filteredPlaces : basePlaces;
  // 지도에도 200곳 상한을 두지 않는다(#2). 다음 페이지는 아래 효과가 뒤에서 이어 받는다.
  const fetched = useMemo(
    () => (deletedPlaceIds.size ? fetchedPage.filter((place) => !deletedPlaceIds.has(place.id)) : fetchedPage),
    [deletedPlaceIds, fetchedPage],
  );

  const folderError = folderFailure?.id === folderId ? folderFailure.message : null;
  const loading = folderId ? folderLoading || (folder?.id !== folderId && !folderError) : placesLoading;
  const error = folderId ? folderError : placesError;
  const reload = folderId ? () => setFolderRetry((value) => value + 1) : reloadPlaces;

  // 폴더 상세는 홈 기본 목록의 200곳 밖에 있는 장소도 가져온다.
  const places = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const members = folder && folder.id === folderId ? folder.items : [];
    const shown = folderId ? members.filter((place) =>
      !deletedPlaceIds.has(place.id) && words.every((word) =>
      [place.name, place.address, place.region, place.note, place.category, place.station, place.summary,
        place.source_url, place.ai_summary?.headline, ...(place.ai_summary?.bullets ?? []).map((bullet) => bullet.text),
        ...place.tags, ...place.menus.map((menu) => menu.name)]
        .some((value) => value?.toLowerCase().includes(word))
    )) : fetched;
    // 방문 상태·카테고리·태그는 한 줄 칩에서 겹쳐서 걸린다. 서버 필터가 꺼진 경로
    // (게스트·폴더 안)에서도 핀·목록·카드 넘기기가 같은 결과를 보도록 여기서도 적용한다.
    const visible = shown.filter((place) => (!status || place.status === status)
      && (!category || place.category === category) && (!tag || place.tags.includes(tag))
      && (!regionFilter || place.region === regionFilter)
      && (!subCategoryFilter || place.sub_category === subCategoryFilter)
      // 메뉴 가격(#55): 서버 필터를 타지 않는 경로(폴더·게스트)에서도 같은 결과.
      && (!priceFilter || matchesPriceFilter(place, priceFilter))
      // 지금 영업 중(#44): 영업시간을 확인해 열려 있는 곳만. 모르는 곳은 넣지 않는다(거짓 양성 방지).
      && (!openNow || Boolean(hoursById[place.id] && describeOpeningHours(hoursById[place.id] as OpeningHours).openNow)));
    return sortPlaces(visible, sort, sort === 'near' ? (origin ?? mapCenter(visible)) : null);
  }, [category, deletedPlaceIds, fetched, folder, folderId, hoursById, openNow, origin, priceFilter, query, regionFilter, sort, status, subCategoryFilter, tag]);

  // 저장 장소의 사진·메뉴·영업시간을 뒤에서 미리 받아 둔다(2026-12-13 "핀 눌렀을 때 0.001초").
  // 목록이 (다시) 올 때마다 부르지만 이미 줄 선 장소·이미 데운 장소는 건너뛴다(services/venueWarmup).
  useEffect(() => {
    if (!sessionOwner || basePlaces.places.length === 0) return;
    scheduleVenueWarmup(api, basePlaces.places);
  }, [api, basePlaces.places, sessionOwner]);

  /** 최근 본 장소 카드: 지금 목록에 있으면 카드를, 없으면 서버에서 한 번 읽어 상세로 연다. */
  const openRecentPlace = useCallback((item: RecentPlace) => {
    const found = places.find((place) => place.id === item.id);
    if (found) { openSavedPreview(found, true); return; }
    void api.getPlace(item.id)
      .then((place) => onSelectPlace(place))
      .catch(() => showToast('이 장소를 찾지 못했어요. 이미 지웠을 수 있어요.', { tone: 'error' }));
  }, [api, onSelectPlace, places]);

  const stalePlaces = useMemo(() => staleUnvisitedPlaces(places, new Date()), [places]);
  const dismissReminder = useCallback(() => {
    setReminderDismissed(true);
    void AsyncStorage.setItem(SMART_CARD_KEY, new Date().toISOString()).catch(() => undefined);
  }, []);

  // 지금 영업 중(#44): 목록 단위로 영업시간을 한 번에 받아 캐시한다(장소별 호출 금지).
  const toggleOpenNow = useCallback(async () => {
    if (hoursBusy) return;
    if (openNow) { setOpenNow(false); return; }
    const ids = places.map((place) => place.id);
    if (!ids.length) return;
    setHoursBusy(true);
    try {
      // 서버는 한 번에 60곳까지 받는다. 60곳에서 끊지 않고 20곳씩 나눠 끝까지 받아,
      // 저장한 곳이 많아도 모든 장소에 "지금 영업 중"이 붙게 한다(QA 2026-12-06).
      const collected: Record<string, OpeningHours | null> = {};
      for (let start = 0; start < ids.length; start += HOURS_BATCH_SIZE) {
        const batch = ids.slice(start, start + HOURS_BATCH_SIZE);
        const result = await api.placeOpeningHours(batch);
        if (!result.available) {
          showToast('영업시간 정보를 아직 쓸 수 없어요. 매장 정보가 연결되면 켜져요.', { tone: 'info' });
          return;
        }
        Object.assign(collected, result.items);
      }
      setHoursById((current) => ({ ...current, ...collected }));
      if (!Object.values(collected).some(Boolean)) {
        showToast('영업시간을 확인한 곳이 없어요.', { tone: 'info' });
        return;
      }
      // 확인하는 사이 다른 칩을 골랐다면 켜지 않는다(칩은 한 번에 하나만 켜진다, 2026-12-15).
      const latest = chipFiltersRef.current;
      if (latest.status || latest.category || latest.tag || latest.price || latest.region || latest.sub) return;
      setOpenNow(true);
    } catch (failure) {
      showToast(toUserMessage(failure), { tone: 'error' });
    } finally {
      setHoursBusy(false);
    }
  }, [api, hoursBusy, openNow, places]);

  // 지도(#2): 200곳에서 끊지 않고 다음 페이지를 뒤에서 이어 받아 끝까지 그린다.
  // 한 번에 다 받으면 첫 화면이 느려지므로, 화면을 그린 뒤 150ms 간격으로 한 페이지씩.
  // 서버가 next_offset 을 null 로 줄 때까지(최대 5000곳) 돈다.
  const autoPages = useRef(0);
  useEffect(() => {
    if (startInSaved || folderId || filtered) return undefined;
    if (!hasMore || loading || loadingMore || moreError) return undefined;
    if (places.length >= 5000 || autoPages.current >= 30) return undefined;
    const timer = setTimeout(() => {
      autoPages.current += 1;
      loadMore();
    }, 150);
    return () => clearTimeout(timer);
  }, [filtered, folderId, hasMore, loadMore, loading, loadingMore, moreError, places.length, startInSaved]);

  // 상세에서 장소를 지우면 목록에서 사라진다. 남아 있던 미리보기 카드도 함께 닫아
  // 이미 없는 장소를 "상세"로 열지 않게 한다(수정한 별점·메모는 새 값으로 맞춘다).
  useEffect(() => {
    if (savedPreview && deletedPlaceIds.has(savedPreview.id)) closePreview();
  }, [closePreview, deletedPlaceIds, savedPreview]);

  useEffect(() => {
    setPreview((current) => {
      if (!current) return current;
      if (deletedPlaceIds.has(current.id)) return null;
      const fresh = places.find((place) => place.id === current.id);
      return fresh ?? (focusedPreviewId.current === current.id ? current : null);
    });
  }, [deletedPlaceIds, places]);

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

  /** 정렬 선택(#46). 가까운 순은 처음 한 번만 위치를 묻고, 못 받으면 지도 중심으로 계산한다. */
  const applySort = useCallback(async (next: PlaceSort) => {
    setSortOpen(false);
    setSort(next);
    if (next !== 'near' || origin || locating) return;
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
  }, [locating, origin]);

  const focusedOutsideList = preview && !deletedPlaceIds.has(preview.id) && focusedPreviewId.current === preview.id && !places.some((place) => place.id === preview.id) ? preview : null;
  const pinned = useMemo(() => (focusedOutsideList ? [...places, focusedOutsideList] : places).filter((place) => place.has_coords), [focusedOutsideList, places]);
  const unpinned = useMemo(() => places.filter((place) => !place.has_coords), [places]);
  /**
   * 5차 C(3): 지도에서 좌표 없는 장소는 목록을 펼쳐 맨 아래 문장을 읽어야만 알 수 있었다.
   * `좌표 없는 곳 N` 알약을 누르면 그 장소만 목록에 보여 준다(알약은 N>0 일 때만 뜬다).
   */
  const [unpinnedOnly, setUnpinnedOnly] = useState(false);
  const listedPlaces = unpinnedOnly ? unpinned : places;
  useEffect(() => {
    if (unpinnedOnly && unpinned.length === 0) setUnpinnedOnly(false);
  }, [unpinned.length, unpinnedOnly]);
  // 전체 장소 수: 필터 없이 목록을 끝까지 받아 왔으면(200곳 한도 안) 받아 온 수가 정확하다.
  // 저장·삭제 뒤 App 이 `/api/meta`를 다시 부르지 않아도 숫자가 바로 맞는다(2026-12-08).
  const filteredView = Boolean(
    searchText || status || category || tag || regionFilter || subCategoryFilter
    || priceFilter || openNow || folderId,
  );
  const total = filteredView || hasMore ? (meta?.stats.total ?? places.length) : places.length;
  const expanded = sheetShowsList(sheet);
  // 목록이 접히면 스와이프로 열린 행도 닫는다.
  useEffect(() => {
    if (!expanded) setSwipeOpenId(null);
  }, [expanded]);
  /** 시트 머리말(쏙핀식): 지금 보는 폴더 이름·장소 수를 한 줄로 보여 준다. */
  const mapFolder = folderId ? folders.find((item) => item.id === folderId) ?? null : null;
  const sheetSubtitle = showMapSearch ? null : SORT_LABELS[sort];
  /** 지도 도구 버튼(내 위치·지점 저장)이 놓이는 바닥 여백. */
  // 2026-12-18 AI 테스터(소라·큰 글씨): 시트 높이를 상태별 상수(124·190·260)로만 잡아서,
  // 글씨가 커져 시트가 높아지면 오른쪽 도구 버튼이 시트 마리말의 `지도만 크게 보기`(✕)를 덮었다.
  // 실측 시트 높이(onLayout)를 넘지 않게 둔다 — 시트가 작으면 기존 상수를 그대로 쓴다.
  const mapControlsInset = hasPreview
    ? Math.round(previewHeight || 130) + spacing.sm
    : Math.max(mapControlsBottom(sheet, 0), Math.round(sheetHeight) + spacing.sm);
  /**
   * 지도 카메라가 피해야 할 아래쪽 높이(px).
   * 2026-12-23 서우 님: "카드가 펼쳐져 있을 때는 지도 내 위치가 가운데가 아니네?"
   * 예전에는 미리보기 카드(previewHeight)만 넘기고 기본 홈 시트(peek·open) 높이를 빼먹었다.
   * 시트가 지도를 덮는 높이를 그대로 아래 패딩으로 넘겨, 어느 상태든 보이는 지도 띠의
   * 정가운데를 카메라가 가리키게 한다.
   */
  const mapBottomInset = visibleMapBottomInset({ hasPreview, previewHeight, sheetHeight });
  /**
   * 안드로이드 뒤로가기: 앱을 끄기 전에 홈 안에서 열린 것부터 닫는다.
   * `false`를 돌려주면 App 의 핸들러가 이어받아 앱을 나간다.
   */
  const closeSavedFolder = () => {
    setSavedFolderOpen(false);
    setFolderId(null);
    setQuery('');
    // 폴더를 나가면 다중 선택도 끝낸다(예전에는 선택 바가 폴더 보드 위에 남아
    // 보이지 않는 목록을 대상으로 지우기/폴더 담기가 동작했다).
    setSelectedIds(new Set());
  };

  useAndroidBack(() => {
    if (startInSaved) {
      if (!savedFolderOpen) {
        if (!searchText) return false;
        setQuery('');
        return true;
      }
      closeSavedFolder();
      return true;
    }
    if (mapFoldersOpen) { setMapFoldersOpen(false); return true; }
    if (hasPreview) {
      if (previewExpanded) setPlaceCardExpanded(false);
      else requestPreviewClose();
      return true;
    }
    if (mapSearching) { exitMapSearch(); return true; }
    if (sheet === 'open') {
      sheetRef.current = 'peek';
      setSheet('peek');
      return true;
    }
    return false;
  }, active);

  const statusChips: { key: PlaceStatus | null; label: string }[] = [
    { key: null, label: '전체' },
    { key: 'before', label: '안 간 곳' },
    { key: 'visited', label: '다녀온' },
  ];

  // 동네·세부 업종 칩(#45): 지금 목록에서 많은 순으로 4개씩. 고른 칩은 앞에 남긴다.
  const chipCounts = useMemo(() => {
    const regions = new Map<string, number>();
    const subs = new Map<string, number>();
    for (const place of fetched) {
      const region = place.region?.trim();
      if (region) regions.set(region, (regions.get(region) ?? 0) + 1);
      const sub = place.sub_category?.trim();
      if (sub) subs.set(sub, (subs.get(sub) ?? 0) + 1);
    }
    const top = (counts: Map<string, number>, selected: string | null) => {
      const ranked = [...counts.entries()]
        .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0], 'ko'))
        .map(([name, count]) => ({ name, count }));
      if (selected && !ranked.some((item) => item.name === selected)) ranked.unshift({ name: selected, count: 0 });
      return ranked.slice(0, 4);
    };
    return { regions: top(regions, regionFilter), subs: top(subs, subCategoryFilter) };
  }, [fetched, regionFilter, subCategoryFilter]);

  // 지도 위 필터 칩(2026-12-15): 한 번에 **한 칩만** 켜지고, 켜진 칩을 다시 누르면 꺼진다(클릭 취소).
  // '전체' 칩은 언제나 모든 칩을 끈다. 판정·토글 계산은 utils/filterChips 가 맡는다.
  const chipFilters: ChipFilters = useMemo(() => ({
    status, category, tag, openNow, price: priceFilter, region: regionFilter, sub: subCategoryFilter,
  }), [status, category, tag, openNow, priceFilter, regionFilter, subCategoryFilter]);
  chipFiltersRef.current = chipFilters;

  /** 계산된 칩 묶음만 화면 상태에 반영한다(바뀐 칸만 건드린다). */
  const applyChipFilters = useCallback((next: ChipFilters) => {
    const current = chipFiltersRef.current;
    // 다음 탭이 같은 렌더 안에서 이어져도 어긋나지 않게 ref 를 먼저 맞춘다.
    chipFiltersRef.current = next;
    if (next.status !== current.status) setStatus(next.status);
    if (next.category !== current.category) setCategory(next.category);
    if (next.tag !== current.tag) setTag(next.tag);
    if (next.openNow !== current.openNow) setOpenNow(next.openNow);
    if (next.price !== current.price) setPriceFilter(next.price);
    if (next.region !== current.region) setRegionFilter(next.region);
    if (next.sub !== current.sub) setSubCategoryFilter(next.sub);
  }, []);

  /** 칩을 눌렀을 때: 단일 선택 · 클릭 취소 · '전체' 초기화를 한 곳에서 처리한다. */
  const pressChip = useCallback((selection: ChipSelection) => {
    const current = chipFiltersRef.current;
    const next = toggleChip(current, selection);
    if (next.openNow && !current.openNow) {
      // '지금 영업 중'은 영업시간을 먼저 확인해야 켜진다. 그동안 다른 칩은 내려 둔다.
      // 목록이 새 기준으로 바뀐 뒤에 확인하도록 한 박자 미룬다(아래 효과).
      applyChipFilters({ ...next, openNow: false });
      setOpenNowPending(true);
      return;
    }
    applyChipFilters(next);
  }, [applyChipFilters]);

  // '지금 영업 중' 준비: 다른 칩을 내린 뒤 목록이 자리를 잡으면 영업시간을 확인해 켠다.
  useEffect(() => {
    if (!openNowPending) return;
    if (placesLoading || places.length === 0) return;
    setOpenNowPending(false);
    void toggleOpenNow();
  }, [openNowPending, places.length, placesLoading, toggleOpenNow]);

  // 7차 D: 저장한 곳이 정말 0곳이면 검색창과 필터 칩 줄을 함께 숨긴다.
  // 5차 F 에서는 검색창만 숨겨서, 아무것도 없는 지도 위에 고를 것이 없는 칩(전체·안 간 곳·다녀온·맛집·카페)이
  // 그대로 남아 있었다. 두 줄이 같은 규칙을 쓰도록 한 곳에서 판정한다.
  const showMapChrome = shouldShowMapChrome({
    placeCount: places.length,
    loading,
    query,
    mapSearching,
    hasFilters,
    error: Boolean(error),
  });

  const chips: { key: string; label: string; selection: ChipSelection }[] = [
    ...statusChips.map((chip) => ({
      key: `status:${chip.key ?? 'all'}`,
      // 2026-12-20 시안: '전체 12' — 저장한 곳이 있으면 전체 칩에 수를 함께 보여 준다.
      label: chip.key === null && total > 0 ? `전체 ${total}` : chip.label,
      // 칩은 한 번에 하나만 켜진다. 켜진 칩을 다시 누르면 꺼져 '전체'로 돌아간다(2026-12-15).
      selection: { kind: 'status', key: chip.key } as ChipSelection,
    })),
    ...CATEGORY_FILTERS.map((item) => ({
      key: `category:${item.key}`,
      label: item.label,
      // 카테고리 칩은 지도 핀과 같은 색 점을 앞에 둔다(시안: ● 맛집 · ● 카페).
      selection: { kind: 'category', key: item.key } as ChipSelection,
    })),
    // 지금 영업 중(#44): 서버가 목록 단위로 영업시간을 배치 계산한 값으로 거른다.
    {
      key: 'open-now',
      label: hoursBusy ? '영업 중 확인 중' : '지금 영업 중',
      selection: { kind: 'openNow' } as ChipSelection,
    },
    // 메뉴 가격(#55): 저장된 메뉴 값으로 거른다(메뉴가 없으면 빠진다).
    ...PRICE_FILTERS.map((item) => ({
      key: `price:${item.key}`,
      label: item.label,
      selection: { kind: 'price', key: item.key } as ChipSelection,
    })),
    ...chipCounts.regions.map((item) => ({
      key: `region:${item.name}`,
      label: item.name,
      selection: { kind: 'region', key: item.name } as ChipSelection,
    })),
    ...chipCounts.subs.map((item) => ({
      key: `sub:${item.name}`,
      label: item.name,
      selection: { kind: 'sub', key: item.name } as ChipSelection,
    })),
  ];

  /** 시트 단계를 바꾼다(같은 단계면 아무 일도 없다). */
  const changeSheet = useCallback(
    (next: SheetMode) => {
      if (next === sheetRef.current) return;
      hapticLight('select');
      sheetRef.current = next;
      setSheet(next);
    },
    [],
  );

  const chooseMapFolder = useCallback((id: string | null) => {
    setMapFoldersOpen(false);
    setMapSearching(false);
    Keyboard.dismiss();
    closePreview();
    setQuery('');
    setStatus(null);
    setCategory(null);
    setTag(null);
    setFolderId(id);
    changeSheet('peek');
  }, [changeSheet, closePreview]);

  const exitMapSearch = useCallback(() => {
    Keyboard.dismiss();
    closePreview();
    setMapSearching(false);
    setQuery('');
    changeSheet('peek');
  }, [changeSheet, closePreview]);

  // 2026-12-23 성능: useCallback 으로 고정한다. 검색어(searchText)는 ref 로 읽어 타이핑 중에는
  // 이 함수가 바뀌지 않는다 — 지도 onSelect·목록 행 열기가 이 함수에 묶여 있어, 매 타건 바뀌면
  // PlaceMap 과 행 메모가 전부 풀렸다.
  const openSavedPreview = useCallback((place: Place, fromSearch = false, fromMap = false) => {
    clearCloseFallback();
    Keyboard.dismiss();
    // 검색 결과에서 고른 경우에만 그 검색어를 최근 검색에 남긴다(#5).
    if (fromSearch && searchTextRef.current) rememberQuery(searchTextRef.current);
    if (!fromSearch) { setMapSearching(false); setQuery(''); }
    // 지도에서 핀을 눌렀다면 목록 시트를 기본 접힘으로 내린다. 작은 카드가 지도와 같이 보이고,
    // 카드를 닫았을 때도 목록이 다시 덮지 않는다(검색 결과에서 고른 경우는 결과를 지킨다).
    if (fromMap) changeSheet('peek');
    rememberViewed(place);
    if (!place.has_coords) { onSelectPlace(place); return; }
    if (savedPreview?.id !== place.id) hapticLight('select');
    focusedPreviewId.current = place.id;
    closeSymbol();
    setPreviewExpanded(false);
    setPreviewClosing(false);
    setPreview(place);
  }, [changeSheet, clearCloseFallback, closeSymbol, onSelectPlace, rememberQuery, rememberViewed, savedPreview?.id]);

  /**
   * 지도(PlaceMap)·목록 행에 넘기는 콜백은 모두 여기서 고정한다(2026-12-23 성능).
   *
   * PlaceMap 은 memo 이고 핀(PinMarker)·클러스터·행(SavedMapRow)도 memo 다. 부모가 그릴 때마다
   * 콜백이 새로 만들어지면 memo 가 모두 풀려, 검색어를 한 글자 칠 때마다 핀·카드 수만큼
   * 다시 draw 됐다. 이 핸들러들은 ref·setState 만 보거나, 자주 안 바뀌는 값만 의존한다.
   */
  const handleMapSelect = useCallback((place: Place) => {
    hapticLight('select');
    openSavedPreview(place, false, true);
  }, [openSavedPreview]);

  const handleMapSymbol = useCallback((event: MapSymbolTap) => {
    // 지점 고르기(#7): 가게·건물 이름표 위를 눌러도 그 자리를 그대로 담는다(2026-12-15).
    // 이름표 이름은 시트의 이름 칸에 미리 채워 주고, 사용자가 고칠 수 있다.
    if (pickPointMode) {
      const target = pinPickTarget(event);
      if (!target) return;
      hapticLight('select');
      setPickPointMode(false);
      setCustomPoint(target);
      return;
    }
    // 카드가 떠 있는 장소의 이름표를 눌렀다면 내린다(핀 둘레를 누르면 이름표 탭이 된다).
    if (dismissPreviewOnMapTap('symbol', event)) return;
    // 핀을 눌렀다는 손끝 반응은 자료를 기다리지 않고 바로 준다(2026-12-17 손맛).
    hapticLight('select');
    changeSheet('peek');
    openSymbol(event);
  }, [changeSheet, dismissPreviewOnMapTap, openSymbol, pickPointMode]);

  const handleMapPickPoint = useCallback(() => {
    hapticLight('select');
    if (pickPointMode) {
      setPickPointMode(false);
      return;
    }
    // 켤 때는 떠 있던 카드·목록을 내려 지도가 온전히 보이게 한다(안내 배너와 겹치지 않게).
    closePreview();
    changeSheet('peek');
    setPickPointMode(true);
  }, [changeSheet, closePreview, pickPointMode]);

  const handleMapBackground = useCallback((point: { latitude: number; longitude: number }) => {
    // 지점 고르기 모드(#7): 다음 탭 좌표로 바로 저장 시트를 연다(빈 곳이면 이름은 비어 있다).
    if (pickPointMode) {
      const target = pinPickTarget(point);
      if (target) {
        setPickPointMode(false);
        setCustomPoint(target);
      }
      return;
    }
    if (mapFoldersOpen) { setMapFoldersOpen(false); return; }
    // 지도 빈 곳 탭: 떠 있던 핀 미리보기 카드를 먼저 닫고, 없으면 시트를 접는다.
    if (dismissPreviewOnMapTap('background')) return;
    if (mapSearching) { exitMapSearch(); return; }
    if (sheet === 'open') changeSheet('peek');
  }, [changeSheet, dismissPreviewOnMapTap, exitMapSearch, mapFoldersOpen, mapSearching, pickPointMode, sheet]);

  /** 평탄 목록(지도 펼침 목록) 행: 다른 행이 열려 있으면 먼저 닫고 상세를 열지 않는다. */
  const handleRowOpen = useCallback((place: Place) => {
    if (swipeOpenId) { setSwipeOpenId(null); return; }
    openSavedPreview(place);
  }, [openSavedPreview, swipeOpenId]);
  const handleSwipeOpenChange = useCallback((placeId: string, next: boolean) => {
    setSwipeOpenId(next ? placeId : (current) => (current === placeId ? null : current));
  }, []);
  const handleRowFolder = useCallback((place: Place) => {
    setSwipeOpenId(null);
    setRowFolderPlace(place);
  }, []);
  /** 지도 펼침 목록의 한 행 — place·open·고정 콜백이 그대로면 다시 그리지 않는다(memo). */
  const renderMapPlace = useCallback(({ item: place }: { item: Place }) => (
    <SavedMapRow
      place={place}
      open={swipeOpenId === place.id}
      baseUrl={api.baseUrl}
      api={api}
      onOpenChange={handleSwipeOpenChange}
      onFolder={handleRowFolder}
      onDelete={deleteSwipePlace}
      onOpen={handleRowOpen}
    />
  ), [api, deleteSwipePlace, handleRowFolder, handleRowOpen, handleSwipeOpenChange, swipeOpenId]);

  /**
   * 도장을 막 찍은 카드에 방문 사진을 바로 붙이는 길. 상세 화면까지 들어가지 않아도 그
   * 자리에서 한 장 고를 수 있다(사진은 `kind='visit'`으로 서버 `place_photos`에 저장된다).
   */
  const offerVisitPhotoToCard = useCallback(async (place: Place) => {
    if (visitPhotoBusy.current) return;
    if (!visitPhotoRoomLeft(visitPhotoCount(place))) {
      setVisitNotice(VISIT_PHOTO_NOTICES.full);
      return;
    }
    visitPhotoBusy.current = true;
    try {
      const result = await offerVisitPhoto(api, place.id);
      if (result.status === 'failed') {
        setVisitNotice(result.message);
        return;
      }
      if (result.status !== 'added') return;
      // 카드가 그새 다른 장소로 넘어갔으면 건드리지 않는다.
      setPreview((prev) => (prev && prev.id === place.id ? withVisitPhotos(prev, result.photos) : prev));
      hapticLight('success');
      setVisitNotice(VISIT_PHOTO_NOTICES.added);
      onMapPlaceSaved();
    } finally {
      visitPhotoBusy.current = false;
    }
  }, [api, onMapPlaceSaved]);

  /** 카드의 '같이 가자': 공유 링크를 받아 곧바로 공유 창을 연다(중간 확인 시트 없음). */
  const shareTogether = useCallback(async (place: Place) => {
    if (shareBusy === place.id) return;
    setShareBusy(place.id);
    setVisitNotice(null);
    try {
      const result = await sharePlaceTogether(api, place);
      if (result.status === 'failed') setVisitNotice(result.message);
    } finally {
      setShareBusy(null);
    }
  }, [api, shareBusy]);

  /**
   * '다녀왔어요' 원탭 도장. 카드에서 한 번 누르면 바로 서버에 저장하고(다시 누르면 해제),
   * 성공 진동과 한 줄 안내를 준다. 새로 찍었을 때는 그 자리에서 방문 사진도 권한다.
   * 다음 목록 새로고침은 부모(revision)가 맡는다.
   */
  const toggleVisited = useCallback(async (place: Place) => {
    if (visitBusy === place.id) return;
    const next = !(place.visited ?? place.status === 'visited');
    setVisitBusy(place.id);
    setVisitNotice(null);
    let stamped: Place | null = null;
    try {
      const updated = await api.updatePlace(place.id, { visited: next });
      setPreview(updated);
      hapticLight(next ? 'success' : 'select');
      setVisitNotice(next ? '다녀왔어요 도장을 찍었어요' : '도장을 지웠어요');
      onMapPlaceSaved();
      if (shouldAskVisitPhoto(next)) stamped = updated;
    } catch (err) {
      setVisitNotice(toUserMessage(err));
    } finally {
      setVisitBusy(null);
    }
    // 도장을 지울 때(next === false)는 묻지 않는다 — 새로 찍은 순간에만 사진을 권한다.
    if (stamped) void offerVisitPhotoToCard(stamped);
  }, [api, offerVisitPhotoToCard, onMapPlaceSaved, visitBusy]);

  useEffect(() => {
    if (!visitNotice) return;
    const timer = setTimeout(() => setVisitNotice(null), 2200);
    return () => clearTimeout(timer);
  }, [visitNotice]);

  // 미리보기 카드 좌우 스와이프: 지금 지도에 뜬 저장 장소 순서로 넘긴다.
  // 넘기면 `savedPreview` 가 바뀌고, PlaceMap 이 선택 핀을 따라 카메라를 옮긴다.
  const previewOrder = useMemo(() => pinned.map((place) => place.id), [pinned]);
  const previewPager = previewPage(previewOrder, savedPreview?.id);
  const swipePreview = useCallback((direction: 'next' | 'prev') => {
    const nextId = swipePreviewId(previewOrder, savedPreview?.id, direction);
    if (!nextId) return;
    const next = pinned.find((place) => place.id === nextId);
    if (!next) return;
    // 카드를 펼쳐 보던 중이면 다음 장소도 펼친 채로 이어 본다(접히면 흐름이 끊긴다).
    const keepExpanded = previewExpanded;
    openSavedPreview(next);
    if (keepExpanded) setPreviewExpanded(true);
  }, [openSavedPreview, pinned, previewExpanded, previewOrder, savedPreview?.id]);

  const resolvedPublicSearch = publicSearch?.query === searchText ? publicSearch : null;
  // 검색 결과마다 저장 목록 전체(fetched)와 중복을 대조한다 — 타이핑·다른 상태 변화마다 다시 하지 않게 메모한다.
  const newSearchItems = useMemo(() => resolvedPublicSearch?.items.filter((item) => {
    const match = findDuplicatePlace(fetched, { name: item.name, address: item.road_address || item.address,
      lat: item.lat, lng: item.lng, placeKey: placeKeyFromUrl(item.kakao_place_url || item.place_url) });
    return !match || match.reason === 'name_nearby';
  }), [fetched, resolvedPublicSearch]);

  const handledFocus = useRef<string | null>(null);
  useEffect(() => {
    if (!focusPlaceId) { handledFocus.current = null; return; }
    if (handledFocus.current === focusPlaceId) return;
    if (deletedPlaceIds.has(focusPlaceId)) { onFocusHandled?.(); return; }
    const place = places.find((item) => item.id === focusPlaceId) ?? focusPlace;
    if (!place) return;
    handledFocus.current = focusPlaceId;
    focusedPreviewId.current = place.id;
    closeSymbol();
    Keyboard.dismiss();
    setMapSearching(false);
    setQuery('');
    setPreviewExpanded(false);
    setPreviewClosing(false);
    setPreview(place);

    onFocusHandled?.();
  }, [closeSymbol, deletedPlaceIds, focusPlace, focusPlaceId, onFocusHandled, places]);

  /** 손잡이·펼침/접기 버튼 탭: 2단계 open ↔ peek 를 한 번에 오간다. 검색 중에는 결과가 사라지지 않게 편 채로 둔다. */
  const toggleSheet = useCallback(() => {
    if (mapSearchingRef.current) {
      changeSheet('open');
      return;
    }
    changeSheet(nextSheetForTap(sheetRef.current));
  }, [changeSheet]);

  const settleSheet = useCallback(() => {
    dragOffset.current = 0;
    if (!motionOn) {
      sheetOffset.setValue(0);
      return;
    }
    Animated.timing(sheetOffset, { toValue: 0, duration: motionTokens.sheet, easing: STANDARD_EASING, useNativeDriver: true }).start();
  }, [motionOn, sheetOffset]);

  const positionSheet = (height: number) => {
    if (height <= 0) return;
    // 알약이 시트 윗변에 붙을 수 있게 실측 높이를 남긴다(같은 값이면 리렌더 없음).
    setSheetHeight((current) => (current === height ? current : height));
    const previous = sheetLayout.current;
    sheetLayout.current = { mode: sheet, height };
    if (!previous || previous.mode === sheet) return;
    if (motionOn) sheetOffset.setValue(height - previous.height + dragOffset.current);
    settleSheet();
  };

  /**
   * 손가락 드래그: 아래로 밀면 open → peek, 위로 밀면 peek → open. 2단계라 한 번이면 끝난다.
   * 28px보다 작은 움직임은 탭으로 보고 상태를 바꾸지 않는다(드래그와 탭이 싸우지 않게).
   */
  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_event, gesture) =>
          Math.abs(gesture.dy) > 6 && Math.abs(gesture.dy) > Math.abs(gesture.dx),
        onPanResponderGrant: () => sheetOffset.stopAnimation(),
        onPanResponderMove: (_event, gesture) => {
          if (motionOn) {
            dragOffset.current = Math.max(-72, Math.min(100, gesture.dy));
            sheetOffset.setValue(dragOffset.current);
          }
        },
        onPanResponderRelease: (_event, gesture) => {
          // 검색 중에는 목록이 접혀 0px이 되지 않게 항상 펼친 상태(open)로 둔다.
          if (mapSearchingRef.current) {
            changeSheet('open');
            settleSheet();
            return;
          }
          const next = nextSheetForSwipe(sheetRef.current, gesture.dy, SHEET_SWIPE_THRESHOLD);
          if (next !== sheetRef.current) changeSheet(next);
          else settleSheet();
        },
        onPanResponderTerminate: settleSheet,
      }),
    [changeSheet, motionOn, settleSheet, sheetOffset],
  );

  const sharingTarget = folderId ? (folder?.id === folderId ? folder : folders.find((item) => item.id === folderId)) : null;
  if (startInSaved) return (
    <View style={[styles.feed, { paddingTop: insets.top }]}>
      <View style={[styles.feedHeader, { paddingHorizontal: gutter }]}>
        {savedFolderOpen ? <>
          <PressableScale accessibilityRole="button" accessibilityLabel="폴더 목록으로 돌아가기" onPress={closeSavedFolder} style={styles.feedIcon}>
            <Ionicons name="chevron-back" size={24} color={colors.ink} />
          </PressableScale>
          <Text accessibilityRole="header" style={styles.folderHeading} numberOfLines={1}>
            {folderId ? folders.find((item) => item.id === folderId)?.title ?? '폴더' : '전체 장소'}
          </Text>
          <PressableScale accessibilityRole="button" accessibilityLabel={folderId ? '이 폴더 공유' : '지도 공유'}
            disabled={Boolean(folderId && !sharingTarget)}
            onPress={() => { if (sharingTarget) requestFolderShare(sharingTarget); else if (!folderId) onShareMap(); }} style={styles.feedIcon}>
            <Ionicons name="share-outline" size={24} color={colors.ink} />
          </PressableScale>
        </> : <>
          <Text accessibilityRole="header" style={styles.feedBrand}>폴더</Text>
          <View style={styles.feedHeaderActions}>
            <PressableScale accessibilityRole="button" accessibilityLabel={analysisResultCount ? `분석 결과, 새 결과 ${analysisResultCount}건` : '분석 결과'}
              onPress={onOpenAnalysis} style={styles.savedInbox}>
              <Ionicons name="file-tray-outline" size={20} color={colors.inkSoft} />
              <Text style={styles.savedUtilityText}>분석 결과</Text>
            </PressableScale>
            {/* 내 지도 공유: 폴더를 열지 않아도 여기서 바로 연다. */}
            <PressableScale accessibilityRole="button" accessibilityLabel="내 지도 공유" onPress={onShareMap} style={styles.feedIcon}>
              <Ionicons name="share-outline" size={20} color={colors.inkSoft} />
            </PressableScale>
          </View>
        </>}
      </View>
      <View style={[styles.feedSearchWrap, { paddingHorizontal: gutter }]}>
        <View style={styles.feedSearch}>
          <Ionicons name="search-outline" size={20} color={colors.inkSoft} />
          <TextInput value={query} onChangeText={setQuery} placeholder="장소 검색" placeholderTextColor={colors.inkFaint}
            accessibilityLabel="장소 검색" autoCorrect={false} returnKeyType="search" style={styles.searchInput} />
          {query ? <PressableScale accessibilityRole="button" accessibilityLabel="검색어 지우기" onPress={() => setQuery('')} style={styles.feedIcon}>
            <Ionicons name="close-circle" size={20} color={colors.inkSoft} />
          </PressableScale> : null}
        </View>
      </View>
      {savedFolderOpen ? <>
        <View style={[styles.savedActions, { paddingHorizontal: gutter }]}>
          <Button label={locating ? '위치 확인 중' : `정렬 · ${SORT_LABELS[sort]}`} icon={sort === 'near' ? 'navigate-outline' : 'swap-vertical-outline'}
            variant="ghost" size="sm" disabled={locating} onPress={() => setSortOpen(true)} />
        </View>
        {sort === 'near' && locationNote ? <Text style={styles.locationNote}>{locationNote}</Text> : null}
      </> : null}
      {savedFolderOpen || searchText ? (
        <FlatList key="places" data={places} keyExtractor={placeKey}
          keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
          contentContainerStyle={[styles.savedContent, styles.savedContentRows, { paddingHorizontal: gutter }, selectionMode ? styles.savedContentSelecting : null]}
          refreshControl={<RefreshControl refreshing={loading && places.length > 0} onRefresh={reload} />}
          onEndReached={!folderId && hasMore && !moreError && !loading && !loadingMore ? loadMore : undefined}
          onEndReachedThreshold={0.35}
          // 2026-12-23 성능: 한 번에 화면 몇 장만 그리고, 화면 밖 행은 네이티브 뷰에서 내린다(안드로이드).
          initialNumToRender={8}
          maxToRenderPerBatch={8}
          windowSize={7}
          removeClippedSubviews={Platform.OS === 'android'}
          ListHeaderComponent={<>
            {!reminderDismissed && stalePlaces.length > 0 ? (
              <View style={styles.smartCard} accessibilityLiveRegion="polite">
                <View style={styles.smartText}>
                  <Text style={styles.smartTitle}>2주 넘게 안 간 {stalePlaces.length}곳</Text>
                </View>
                <PressableScale accessibilityRole="button" accessibilityLabel="안 간 곳 보기"
                  onPress={() => { setStatus('before'); dismissReminder(); }} style={styles.smartAction}>
                  <Text kind="tight" style={styles.smartActionText}>안 간 곳 보기</Text>
                </PressableScale>
                <PressableScale accessibilityRole="button" accessibilityLabel="이 안내 닫기" onPress={dismissReminder} hitSlop={10} style={styles.smartClose}>
                  <Ionicons name="close" size={16} color={colors.inkFaint} />
                </PressableScale>
              </View>
            ) : null}
            {loading && places.length > 0 && !error ? (
              <Text style={styles.syncNote} accessibilityLiveRegion="polite">새로 고치는 중이에요</Text>
            ) : null}
            {error ? <ErrorNotice message={error} onRetry={() => void reload()} offlineHint={places.length > 0} /> : null}
            {loading && !places.length ? <ListLoading rows={4} /> : null}
            {!loading && !error && !places.length ? (
              <View style={styles.emptyBox}>
                <Text style={styles.feedHint}>{searchText ? '저장한 장소에서 찾지 못했어요.' : folderId ? '이 폴더에 저장한 장소가 없어요.' : '저장한 장소가 없어요.'}</Text>
                {searchText ? <Button label="이 이름으로 새 장소 찾기" size="sm" variant="secondary" onPress={() => onSearchToAdd(searchText)} /> : null}
              </View>
            ) : null}
          </>}
          ListFooterComponent={!folderId && hasMore ? (
            <Button label={moreError ? '다음 장소 다시 불러오기' : '장소 더 보기'} size="sm" variant="ghost"
              loading={loadingMore} disabled={loading || loadingMore} onPress={loadMore} />
          ) : undefined}
          renderItem={({ item: place }) => {
            const picked = selectedIds.has(place.id);
            return (
            <View style={[styles.savedRow, picked ? styles.savedRowPicked : null]}>
              <PressableScale accessibilityRole={selectionMode ? 'checkbox' : 'button'}
                accessibilityLabel={selectionMode ? `${place.name}${picked ? ', 선택됨' : ''}` : `${place.name} 상세 보기`}
                accessibilityHint={!selectionMode ? '길게 누르면 여러 곳을 한 번에 고를 수 있어요' : undefined}
                accessibilityState={selectionMode ? { checked: picked } : undefined}
                containerStyle={styles.peekBody} style={styles.savedPlace}
                onLongPress={selectionMode ? undefined : () => startSelection(place.id)}
                delayLongPress={320}
                onPress={() => {
                  if (selectionMode) { toggleSelected(place.id); return; }
                  onSelectPlace(place);
                }}>
                {selectionMode ? <Ionicons name={picked ? 'checkbox' : 'square-outline'}
                  size={24} color={picked ? colors.accent : colors.inkFaint} /> : null}
                <PeekPlaceImage place={place} baseUrl={api.baseUrl} />
                <View style={styles.peekBody}>
                  <Text style={styles.feedTileName} numberOfLines={1}>{place.name}</Text>
                  <Text style={styles.feedHint} numberOfLines={1}>{place.address || [place.region, place.category].filter(Boolean).join(' · ')}</Text>
                </View>
              </PressableScale>
              {!selectionMode && place.has_coords ? (
                <PressableScale accessibilityRole="button" accessibilityLabel={`${place.name} 지도에서 보기`} style={styles.feedIcon}
                  onPress={() => onShowPlaceOnMap(place)}>
                  <Ionicons name="location-outline" size={24} color={colors.accent} />
                </PressableScale>
              ) : null}
            </View>
            );
          }} />
      ) : (
        <ScrollView key="folders" keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.savedContent, { paddingHorizontal: gutter }]}
          refreshControl={<RefreshControl refreshing={foldersLoading} onRefresh={() => setFoldersRetry((value) => value + 1)} />}>
          {!reminderDismissed && stalePlaces.length > 0 ? (
            <View style={styles.smartCard} accessibilityLiveRegion="polite">
              <View style={styles.smartText}>
                <Text style={styles.smartTitle}>2주 넘게 안 간 {stalePlaces.length}곳</Text>
              </View>
              <PressableScale accessibilityRole="button" accessibilityLabel="안 간 곳 보기"
                onPress={() => { pressChip({ kind: 'status', key: 'before' }); setSavedFolderOpen(true); dismissReminder(); }} style={styles.smartAction}>
                <Text kind="tight" style={styles.smartActionText}>안 간 곳 보기</Text>
              </PressableScale>
              <PressableScale accessibilityRole="button" accessibilityLabel="이 안내 닫기" onPress={dismissReminder} hitSlop={10} style={styles.smartClose}>
                <Ionicons name="close" size={16} color={colors.inkFaint} />
              </PressableScale>
            </View>
          ) : null}
          <View style={styles.collectionHeading}>
            <View style={styles.collectionText}>
              <Text accessibilityRole="header" style={styles.collectionTitle}>내 폴더</Text>
              <Text style={styles.collectionSub}>폴더 {folders.length} · {total}곳</Text>
            </View>
            {/* 2026-12-20 시안: `내 폴더` 오른쪽에 `+ 새 폴더` 알약 — 만들기 폼을 바로 연다. */}
            <PressableScale accessibilityRole="button" accessibilityLabel="새 폴더 만들기"
              onPress={() => onOpenFolders({ create: true })} hitSlop={{ top: 5, bottom: 5 }} style={styles.newFolderPill}>
              <Ionicons name="add" size={16} color={colors.ink} />
              <Text kind="tight" style={styles.newFolderPillText}>새 폴더</Text>
            </PressableScale>
          </View>
          {folders.length ? <FolderBoard label="내 폴더 보드"
            items={folders.map((item) => ({
              id: item.id, title: item.title, emoji: item.emoji, color: item.color ?? null,
              place_count: item.place_count, role: item.role ?? null, items: item.items,
              photos: item.preview_photos ?? null,
            }))}
            baseUrl={api.baseUrl}
            onPress={(card) => {
              Keyboard.dismiss();
              setQuery('');
              setFolderId(card.id);
              setSavedFolderOpen(true);
              hapticLight('select');
            }} /> : null}
          {foldersError ? <Button label="폴더 다시 불러오기" size="sm" variant="secondary" onPress={() => setFoldersRetry((value) => value + 1)} /> : null}
          {!foldersLoading && !foldersError && !folders.length ? (
            <View style={styles.emptyBox}>
              <Text style={styles.feedHint}>아직 만든 폴더가 없어요.</Text>
              {/* 2026-12-18 AI 테스터(소라): '첫 폴더 만들기'가 빈 '내 폴더' 화면을 한 번 더 거쳤다.
                  이 버튼은 폴더 생성 폼을 바로 연다(폴더 관리 화면은 '폴더 관리'가 맡는다). */}
              <Button label="첫 폴더 만들기" size="sm" variant="secondary" icon="add" onPress={() => onOpenFolders({ create: true })} />
            </View>
          ) : null}
          <View style={styles.collectionUtilities}>
            <PressableScale accessibilityRole="button" accessibilityLabel="폴더 관리" onPress={() => onOpenFolders()} style={styles.savedUtility}>
              <Ionicons name="folder-open-outline" size={16} color={colors.inkSoft} />
              <Text style={styles.savedUtilityText}>폴더 관리</Text>
            </PressableScale>
            <PressableScale accessibilityRole="button" accessibilityLabel={`전체 장소, ${total}곳`}
              onPress={() => { Keyboard.dismiss(); setQuery(''); setFolderId(null); setSavedFolderOpen(true); hapticLight('select'); }}
              style={styles.savedUtility}>
              <Ionicons name="bookmark-outline" size={16} color={colors.inkSoft} />
              <Text style={styles.savedUtilityText}>전체 보기</Text>
              <Text style={styles.feedHint}>{total}곳</Text>
              <Ionicons name="chevron-forward" size={16} color={colors.inkFaint} />
            </PressableScale>
            {/* 2026-12-18 AI 테스터(민지): 폴더 탭에는 동선 입구가 아예 없었다.
                담은 곳 전체로 바로 동선을 짜고, 2곳이 안 되면 무엇이 모자란지 알려 준다. */}
            <PressableScale accessibilityRole="button"
              accessibilityLabel={routeEntryAccessibilityLabel('전체 장소', places.length)}
              onPress={() => {
                Keyboard.dismiss();
                hapticLight('select');
                if (!routeEntryReady(places.length)) {
                  showToast(routeEntryHint(places.length), { tone: 'info', durationMs: ROUTE_HINT_TOAST_MS });
                  return;
                }
                onOpenRoute(places, '전체 장소');
              }}
              // 행 높이는 44px이지만 글자·화살표 폭만큼만 좁다 — 손가락이 살짝 벗어나도 눌리게 한다.
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              style={styles.savedUtility}>
              <Ionicons name="navigate-circle-outline" size={16} color={colors.inkSoft} />
              <Text style={styles.savedUtilityText}>동선 짜기</Text>
              <Ionicons name="chevron-forward" size={16} color={colors.inkFaint} />
            </PressableScale>
          </View>
        </ScrollView>
      )}
      {selectionMode ? (
        <SelectionBar
          count={selectedIds.size}
          busy={bulkBusy}
          onMoveToFolder={() => setBulkFolderOpen(true)}
          onDelete={removeSelected}
          onCancel={exitSelection}
        />
      ) : null}
      <BulkFolderSheet
        visible={bulkFolderOpen}
        api={api}
        placeIds={[...selectedIds]}
        onClose={() => setBulkFolderOpen(false)}
        onDone={(title) => {
          setBulkFolderOpen(false);
          exitSelection();
          showToast(`‘${title}’ 폴더에 ${selectedIds.size}곳을 담았어요`, { tone: 'success' });
          onMapPlaceSaved();
        }}
      />
      <SortSheet
        visible={sortOpen}
        sort={sort}
        locating={locating}
        locationNote={sort === 'near' ? locationNote : null}
        onSelect={(next) => void applySort(next)}
        onClose={() => setSortOpen(false)}
      />
    </View>
  );

  return (
    <View style={styles.screen} onLayout={(event) => setMapHeight(Math.round(event.nativeEvent.layout.height))}>
      <PlaceMap
        places={pinned}
        rememberedCamera={rememberedCamera}
        onRememberCamera={onRememberCamera}
        searchPin={symbol?.payload ? symbol.tap : undefined}
        selectedId={savedPreview?.id ?? null}
        focusOnPinChange={false}
        showZoomControls={false}
        showMapControls={mapControlsVisible({ hasPreview, previewExpanded, sheet })}
        photoBaseUrl={api.baseUrl}
        bottomInset={mapBottomInset}
        // 검색바·필터 칩이 덮는 높이도 함께 비워, 카메라가 보이는 지도 띠의 정가운데를 가리키게 한다(2026-12-21).
        topInset={showMapChrome ? topBarHeight : 0}
        autoFitKey={`${status ?? 'all'}:${category ?? 'all'}:${tag ?? ''}:${folderId ?? ''}:${openNow ? 'open' : 'all'}:${priceFilter ?? 'all'}:${regionFilter ?? 'all'}:${subCategoryFilter ?? 'all'}`}
        onSelect={handleMapSelect}
        onTapSymbol={active ? handleMapSymbol : undefined}
        onRegionIdle={rememberBounds}
        onPickPoint={handleMapPickPoint}
        pickingPoint={pickPointMode}
        controlsBottom={mapControlsInset}
        onPressBackground={handleMapBackground}
      />

      <View
        style={[styles.topLayer, { paddingTop: insets.top + spacing.sm, left: mapInset, right: mapInset }]}
        pointerEvents="box-none"
        onLayout={(event) => setTopBarHeight(Math.round(event.nativeEvent.layout.height))}
      >
        {/* 검색창은 단색 카드(variant='solid'): 반투명이면 뒤 지도 색이 비쳐 면이 갈라져 보였다(2026-12-15). */}
        {/* 5차 F: 저장한 곳이 0개인데 검색창이 맨 위에 있으면 쓸모가 없어 보인다(구름이).
            정말 비었고(로딩·검색·필터 없음) 검색 중도 아닐 때만 숨긴다 — 첫 장소는 아래 빈 화면의
            `첫 장소 담기` 로 담는다. 새 장소 검색은 담기 시트에서 이어진다. */}
        {!showMapChrome ? null : (
        <GlassSurface cornerRadius={radius.control} variant="solid" style={styles.searchGlass}>
          <View style={styles.searchPill}>
            <PressableScale accessibilityRole="button" accessibilityLabel={mapSearching ? '장소 검색 닫기' : '장소 검색 열기'}
              onPress={mapSearching ? exitMapSearch : () => mapSearchInput.current?.focus()} style={styles.pillIcon}>
              <Ionicons name={mapSearching ? 'arrow-back' : 'search-outline'} size={20} color={colors.inkSoft} />
            </PressableScale>
            <TextInput
              ref={mapSearchInput}
              value={query}
              onFocus={() => { setPickPointMode(false); closePreview(); setMapFoldersOpen(false); setMapSearching(true); changeSheet('open'); }}
              onChangeText={(value) => {
                setQuery(value);
                setMapSearching(true);
                if (value.trim()) {
                  closePreview();
                  changeSheet('open');
                }
              }}
              placeholder={mapSearching ? '가게 검색' : '장소 검색'}
              placeholderTextColor={colors.inkFaint}
              style={styles.searchInput}
              autoCorrect={false}
              returnKeyType="search"
              accessibilityLabel="장소 이름이나 지역으로 검색"
            />
            {query ? (
              <PressableScale accessibilityRole="button" accessibilityLabel="검색어 지우기"
                onPress={() => { closePreview(); setQuery(''); mapSearchInput.current?.focus(); }} style={styles.pillIcon}>
                <Ionicons name="close" size={20} color={colors.inkSoft} />
              </PressableScale>
            ) : null}
            {mapSearching ? (
              <PressableScale accessibilityRole="button" accessibilityLabel="검색 닫기" onPress={exitMapSearch} style={styles.pillCancel}>
                <Text style={styles.pillCancelText}>취소</Text>
              </PressableScale>
            ) : (
              // 2026-12-20 시안: 검색바 오른쪽 끝 검정 원형 `+` — 아래 탭의 '담기'와 같은 저장 흐름을 연다.
              <PressableScale accessibilityRole="button" accessibilityLabel="장소 담기"
                onPress={() => { hapticLight('tap'); onStartLink(); }} hitSlop={5} style={styles.searchAdd}>
                <Ionicons name="add" size={24} color={colors.onPrimary} />
              </PressableScale>
            )}
          </View>
        </GlassSurface>
        )}

        {!showMapChrome ? null : (
        <View style={styles.chipGlass}>
          <ScrollView keyboardShouldPersistTaps="handled"
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.chipRow}
            style={styles.chipScroll}
          >
            {chips.map((chip) => {
              const on = chipOn(chipFilters, chip.selection);
              return (
              <StatePill
                key={chip.key}
                label={chip.label}
                on={on}
                onPress={() => {
                  if (mapSearching) exitMapSearch();
                  pressChip(chip.selection);
                }}
                hitSlop={{ top: 4, bottom: 4 }}
                style={styles.chip}
                faceStyle={styles.chipFace}
                textStyle={styles.chipText}
              />
              );
            })}
            {tagChips.map((item) => {
                const on = chipOn(chipFilters, { kind: 'tag', key: item });
                return (
                  <StatePill
                    key={`tag:${item}`}
                    label={`#${item}`}
                    on={on}
                    accessibilityLabel={`${item} 태그로 찾기`}
                    onPress={() => {
                      if (mapSearching) exitMapSearch();
                      pressChip({ kind: 'tag', key: item });
                    }}
                    hitSlop={{ top: 4, bottom: 4 }}
                    style={styles.chip}
                    faceStyle={styles.chipFace}
                    textStyle={styles.chipText}
                  />
                );
            })}
            {/* 5차 C(3): 좌표가 없어 핀이 안 찍힌 곳을 지도 화면에서 바로 알 수 있게 한다. */}
            {unpinned.length > 0 ? (
              <StatePill
                key="unpinned"
                label={`위치 없는 곳 ${unpinned.length}`}
                on={unpinnedOnly}
                accessibilityLabel={
                  unpinnedOnly
                    ? `위치 없는 곳 ${unpinned.length}곳만 보는 중 · 누르면 전체 보기`
                    : `위치가 없어 지도에 핀이 없는 곳 ${unpinned.length}곳 보기`
                }
                onPress={() => {
                  hapticLight('select');
                  if (mapSearching) exitMapSearch();
                  setUnpinnedOnly((on) => !on);
                  if (sheet !== 'open') changeSheet('open');
                }}
                hitSlop={{ top: 4, bottom: 4 }}
                style={styles.chip}
                faceStyle={styles.chipFace}
                textStyle={styles.chipText}
              />
            ) : null}
          </ScrollView>
        </View>
        )}
      </View>

      {/* 지점 고르기 안내(2026-12-15): 켜면 지도 위에 바로 떠서 버튼이 눌렸음을 분명히 알린다. */}
      {pickPointMode ? (
        <View
          style={[styles.pickBannerWrap, { top: (topBarHeight || insets.top + 84) + spacing.xs, left: mapInset, right: mapInset }]}
          pointerEvents="box-none"
        >
          <View style={styles.pickBanner} accessibilityLiveRegion="polite">
            <Ionicons name="pin" size={20} color={colors.onPrimary} />
            <View style={styles.pickBannerText}>
              <Text style={styles.pickBannerTitle}>{PICK_POINT_BANNER.title}</Text>
              <Text style={styles.pickBannerHint} numberOfLines={1}>{PICK_POINT_BANNER.hint}</Text>
            </View>
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel="지점 고르기 취소"
              onPress={() => { hapticLight('select'); setPickPointMode(false); }}
              style={styles.pickBannerCancel}
            >
              <Text style={styles.pickBannerCancelText}>{PICK_POINT_BANNER.cancel}</Text>
            </PressableScale>
          </View>
        </View>
      ) : null}

      {error ? (
        <View style={[styles.errorFloat, { top: insets.top + 126 }]}>
          <ErrorNotice message={error} onRetry={reload} offlineHint={places.length > 0} />
        </View>
      ) : null}

      {/* 하단 시트: 2단계(peek 기본 접힘 · open 전체 목록). 드래그·탭·지도 빈 곳 탭으로 접고 편다. */}
      {hasPreview ? (
        <PlacePreviewSheet key={previewId}
          availableHeight={mapHeight > 200 ? mapHeight : Math.max(320, screenHeight - 76)}
          expanded={previewExpanded} closing={previewClosing} onExpandedChange={setPlaceCardExpanded}
          onCloseRequest={requestPreviewClose} onDismissed={closePreview} onHeightSettled={setPreviewHeight}
          onSwipe={savedPreview && previewPager && previewPager.total > 1 ? swipePreview : undefined}
          // 2026-12-13: 접힌 시트에 푸터(버튼)만 남던 오류. 버튼은 작은 카드 안에 두고
          // 푸터는 펼쳤을 때만 내려온다(그래서 헤더가 잘리거나 푸터만 떠 있을 수 없다).
          keepFooterCollapsed={false}
          header={savedPreview && !previewExpanded ? (
            <CompactPreviewCard place={savedPreview} api={api} page={previewPager}
              onDetail={() => onSelectPlace(savedPreview)}
              onExpand={() => setPlaceCardExpanded(true)}
              onClose={requestPreviewClose} />
          ) : symbolPlace && symbol && !previewExpanded ? (
            <CompactSymbolCard place={symbolPlace} tap={symbol.tap} api={api}
              photoPath={symbol.result?.photo_path ?? null}
              venuePhotos={symbol.result?.venue_photos ?? null}
              saving={symbolSaving} error={symbol?.saveError ?? null}
              onSaveMap={() => void saveSymbol('map')} onSaveFolder={() => void saveSymbol('folder')}
              onDirections={() => void openDirections(symbolPlace)}
              onExpand={() => setPlaceCardExpanded(true)}
              onClose={requestPreviewClose} />
          ) : (
          <PreviewHeader name={savedPreview?.name ?? symbolPlace?.name ?? symbol?.tap.caption ?? ''}
            subtitle={savedPreview ? savedPreview.address || savedPreview.region || undefined : symbolPlace
              ? symbolPlace.address || symbolPlace.region || undefined
              : symbol?.error ?? (symbol?.result ? '장소 정보를 확인하지 못했어요.' : '장소 정보 확인 중')}
            expanded={previewExpanded} saved={Boolean(savedPreview)}
            hero={Boolean(savedPreview || symbolPlace)}
            page={savedPreview ? previewPager : null}
            onPrev={() => swipePreview('prev')} onNext={() => swipePreview('next')}
            onToggle={savedPreview || symbolPlace ? () => setPlaceCardExpanded(!previewExpanded) : undefined}
            onClose={requestPreviewClose} />)}
          details={savedPreview ? (
            <PinPreviewCard place={savedPreview} api={api}
              onDetail={() => onSelectPlace(savedPreview)} onFolders={() => onOpenPlaceFolders(savedPreview)} />
          ) : symbolPlace && symbol ? <MapSymbolCard api={api} place={symbolPlace} tap={symbol.tap} result={symbol.result ?? null} /> : null}
          footer={savedPreview ? (
            <>
              <View style={styles.previewFooterRow}>
                <PressableScale
                  accessibilityRole="button"
                  accessibilityLabel={savedPreview.visited ?? savedPreview.status === 'visited'
                    ? `${savedPreview.name} 다녀왔어요 도장 해제`
                    : `${savedPreview.name} 다녀왔어요 도장 찍기`}
                  accessibilityState={{ selected: Boolean(savedPreview.visited ?? savedPreview.status === 'visited'), busy: visitBusy === savedPreview.id }}
                  disabled={visitBusy === savedPreview.id}
                  onPress={() => void toggleVisited(savedPreview)}
                  containerStyle={styles.previewButtonSlot}
                  style={[styles.stampButton, (savedPreview.visited ?? savedPreview.status === 'visited') ? styles.stampButtonOn : null]}
                >
                  {visitBusy === savedPreview.id ? (
                    <ActivityIndicator size="small" color={colors.accentDark} />
                  ) : (
                    <Ionicons
                      name={(savedPreview.visited ?? savedPreview.status === 'visited') ? 'checkmark-circle' : 'checkmark-circle-outline'}
                      size={20}
                      color={(savedPreview.visited ?? savedPreview.status === 'visited') ? colors.onPrimary : colors.accentDark}
                    />
                  )}
                  <Text style={[styles.stampButtonText, (savedPreview.visited ?? savedPreview.status === 'visited') ? styles.stampButtonTextOn : null]}>
                    {(savedPreview.visited ?? savedPreview.status === 'visited') ? '다녀옴' : '다녀왔어요'}
                  </Text>
                </PressableScale>
                {(savedPreview.route_links ?? routeLinksFor(savedPreview)) ? (
                  <PressableScale accessibilityRole="button" accessibilityLabel={`${savedPreview.name} 길찾기`}
                    onPress={() => void openDirections(savedPreview)} containerStyle={styles.previewButtonSlot} style={[styles.previewButton, styles.previewButtonFlex]}>
                    <Ionicons name="navigate-outline" size={20} color={colors.onPrimary} />
                    <Text style={styles.previewButtonText}>길찾기</Text>
                  </PressableScale>
                ) : null}
                {/* '같이 가자': 중간 시트 없이 공유 링크를 받아 공유 창을 바로 연다. */}
                <PressableScale accessibilityRole="button" accessibilityLabel={`${savedPreview.name} 같이 가자`}
                  accessibilityHint="누르면 공유 링크와 함께 공유 창이 바로 열려요."
                  accessibilityState={{ busy: shareBusy === savedPreview.id }}
                  disabled={shareBusy === savedPreview.id}
                  onPress={() => void shareTogether(savedPreview)}
                  containerStyle={styles.previewButtonSlot} style={styles.togetherButton}>
                  {shareBusy === savedPreview.id ? (
                    <ActivityIndicator size="small" color={colors.ink} />
                  ) : (
                    <Ionicons name="paper-plane-outline" size={16} color={colors.ink} />
                  )}
                  <Text style={styles.togetherButtonText}>같이 가자</Text>
                </PressableScale>
              </View>
              {visitNotice ? <Text style={styles.visitNotice} accessibilityLiveRegion="polite">{visitNotice}</Text> : null}
            </>
          ) : symbolPlace ? (
            <>
              <Button label="내 지도에 담기" icon="bookmark-outline" fullWidth loading={symbolSaving} disabled={symbolSaving} onPress={() => void saveSymbol('map')} />
              <View style={styles.symbolActions}>
                <View style={styles.symbolAction}>
                  <Button label="폴더 골라 담기" icon="folder-outline" variant="secondary" fullWidth disabled={symbolSaving} onPress={() => void saveSymbol('folder')} />
                </View>
                <View style={styles.symbolAction}>
                  <Button label="길찾기" icon="navigate-outline" variant="ghost" fullWidth onPress={() => void openDirections(symbolPlace)} />
                </View>
              </View>
              {symbol?.saveError ? <Text style={styles.previewError} accessibilityLiveRegion="polite">{symbol.saveError}</Text> : null}
            </>
          ) : symbol && (symbol.error || symbol.result) ? (
            <View style={styles.preview}>
              <PreviewNaverLink place={{ name: symbol.tap.caption }} />
              {/* 검색에 없는 지점도 이름 한 줄로 저장할 수 있게(#7). */}
              <Button label="이 지점에 내 장소 저장" icon="pin-outline" variant="secondary" fullWidth
                onPress={() => { const target = pinPickTarget(symbol.tap); if (target) setCustomPoint(target); }} />
            </View>
          ) : null}
        />
      ) : (
      <Animated.View
        onLayout={(event) => positionSheet(event.nativeEvent.layout.height)}
        style={[
          styles.sheet,
          { paddingBottom: spacing.sm },
          expanded ? styles.sheetOpen : null,
          expanded && showMapSearch
            ? {
                // 시트가 들어가는 컨테이너(탭바·배너 위) 기준으로 잡고, 검색바·칩 아래에서 시작한다.
                height: searchSheetHeight({
                  screenHeight, containerHeight: sheetContainerHeight,
                  topBarHeight, topInset: insets.top, keyboardHeight,
                  short: screenHeight < layout.shortHeight,
                }),
                // 키보드에 실제로 가려지는 만큼만 아래를 비운다(탭바·배너 높이를 이중으로 빼지 않게).
                paddingBottom: searchKeyboardOverlap,
              }
            : null,
          { transform: [{ translateY: sheetOffset }] },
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

        <View style={styles.sheetHead} {...panResponder.panHandlers}>
          <SsokSheetHeader
            title={showMapSearch ? '장소 검색' : mapFolder?.title ?? '담은 곳'}
            count={showMapSearch
              ? (resolvedPublicSearch && searchText.length > 1 ? newSearchItems?.length ?? 0 : null)
              : places.length}
            subtitle={sheetSubtitle}
            moreOpen={sheetMenuOpen}
            moreLabel={sheetMenuOpen ? '목록 메뉴 닫기' : '정렬·폴더·주변 열기'}
            footer={!showMapSearch ? (
              // 2026-12-14: 쏙핀과 다른 축 — `파티`(같이 고르기)·`동선`(순서 짜기).
              // 375pt에서 제목이 잘리지 않게 첫 줄(`···`·`✕` 옆)이 아니라 부제와 같은 둘째 줄에
              // 오른쪽으로 붙인다. 채움은 동선 하나만 쓰고 파티는 흰 알약+헤어라인(터치 44px).
              <View style={styles.headActions}>
                <PressableScale
                  accessibilityRole="button"
                  accessibilityLabel="파티 — 함께 맛집 고르기"
                  onPress={() => {
                    hapticLight('tap');
                    onOpenParty();
                  }}
                  hitSlop={7}
                  style={styles.partyPill}
                >
                  <Ionicons name="people-outline" size={16} color={colors.ink} />
                  <Text kind="tight" style={styles.partyPillText}>파티</Text>
                </PressableScale>
                {/* 2026-12-18 AI 테스터(민지): 담은 곳이 2곳이 안 되면 알약이 통째로 사라져
                    동선 입구가 화면 어디에도 없었다(튜토리얼은 동선을 약속하는데). 입구는 늘 두고,
                    아직 못 짤 때는 무엇이 모자란지 한 줄로 알려 준다 — 동선 자체는 2곳부터다. */}
                <PressableScale
                  accessibilityRole="button"
                  accessibilityLabel={routeEntryAccessibilityLabel(mapFolder?.title ?? '담은 곳', places.length)}
                  onPress={() => {
                    hapticLight('tap');
                    if (!routeEntryReady(places.length)) {
                      showToast(routeEntryHint(places.length), { tone: 'info', durationMs: ROUTE_HINT_TOAST_MS });
                      return;
                    }
                    onOpenRoute(places, mapFolder?.title ?? '담은 곳');
                  }}
                  hitSlop={6}
                  style={styles.routePill}
                >
                  <Ionicons name="navigate-circle-outline" size={16} color={colors.onPrimary} />
                  <Text kind="tight" style={styles.routePillText}>
                    {routeEntryLabel(places.length)}
                  </Text>
                </PressableScale>
              </View>
            ) : undefined}
            onMore={showMapSearch ? undefined : () => { hapticLight('select'); setSheetMenuOpen((open) => !open); }}
            onClose={showMapSearch ? exitMapSearch : toggleSheet}
            closeLabel={showMapSearch ? '검색 닫기' : expanded ? '목록 접기' : '목록 펼치기'}
            closeIcon={showMapSearch ? 'close' : expanded ? 'chevron-down' : 'chevron-up'}
          />
          {!showMapSearch && sheetMenuOpen ? (
            <View style={styles.sheetActions}>
              <PressableScale accessibilityRole="button" accessibilityLabel="정렬 바꾸기"
                onPress={() => { setSheetMenuOpen(false); setSortOpen(true); }} style={styles.sheetActionChip}>
                <Ionicons name="swap-vertical-outline" size={16} color={sort !== 'recent' ? colors.accent : colors.inkSoft} />
                <Text kind="tight" style={[styles.sheetActionText, sort !== 'recent' && styles.chipTextOn]} numberOfLines={1}>{SORT_LABELS[sort]}</Text>
              </PressableScale>
              <PressableScale accessibilityRole="button" accessibilityState={{ expanded: mapFoldersOpen }}
                onPress={() => { setMapFoldersOpen(!mapFoldersOpen); if (!mapFoldersOpen) changeSheet('open'); }} style={styles.sheetActionChip}>
                <Ionicons name="folder-outline" size={16} color={folderId ? colors.accent : colors.inkSoft} />
                <Text kind="tight" style={[styles.sheetActionText, folderId && styles.chipTextOn]} numberOfLines={1}>{mapFolder?.title ?? '폴더'}</Text>
              </PressableScale>
              <PressableScale accessibilityRole="button" accessibilityLabel="이 주변 저장 장소 보기"
                onPress={() => { setSheetMenuOpen(false); openNearby(); }} style={styles.sheetActionChip}>
                <Ionicons name="navigate-circle-outline" size={16} color={colors.inkSoft} />
                <Text kind="tight" style={styles.sheetActionText}>주변</Text>
              </PressableScale>
            </View>
          ) : null}
        </View>
        {tag ? (
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel={`${tag} 태그 필터 해제`}
            onPress={() => setTag(null)}
            style={styles.activeTagRow}
          >
            <Text style={styles.activeTagText}>#{tag} 태그로 찾는 중</Text>
            <Ionicons name="close" size={16} color={colors.inkSoft} />
          </PressableScale>
        ) : null}

        {mapFoldersOpen ? (
          <ScrollView style={styles.listScroll} contentContainerStyle={styles.listContent} keyboardShouldPersistTaps="handled">
            {foldersLoading && folders.length === 0 ? <ActivityIndicator color={colors.accent} /> : null}
            {[{ id: null, title: '전체 장소', place_count: total }, ...folders].map((item) => (
              <PressableScale key={item.id ?? 'all'} accessibilityRole="button" accessibilityState={{ selected: folderId === item.id }}
                accessibilityLabel={`${item.title}, 장소 ${item.place_count}곳`} onPress={() => chooseMapFolder(item.id)}
                style={styles.folderRow}>
                <Ionicons name={item.id ? 'folder-outline' : 'bookmark-outline'}
                  color={folderColorValue((item as { color?: string | null }).color) ?? colors.accent} size={20} />
                <Text style={styles.folderTitle}>{item.title}</Text>
                {(item as { role?: string | null }).role === 'editor' ? <Text style={styles.coeditBadge}>함께</Text> : null}
                <Text style={styles.feedHint}>{item.place_count}곳</Text>
                {folderId === item.id ? <Ionicons name="checkmark" color={colors.accent} size={20} /> : null}
              </PressableScale>
            ))}
            {foldersError ? <Button label="폴더 다시 불러오기" onPress={() => setFoldersRetry((value) => value + 1)} variant="secondary" size="sm" /> : null}
          </ScrollView>
        ) : showMapSearch ? (
          <ScrollView style={styles.listScroll} contentContainerStyle={styles.listContent}
            keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
            {searchText.length < 2 ? (
              <View style={styles.searchHintBox}>
                <Text accessibilityRole="header" style={styles.searchGuideTitle}>
                  {searchText.length === 1 ? '한 글자 더' : '가게·지역 검색'}
                </Text>
                {searchText.length === 0 && (recentSearches.length > 0 || recentPlaces.length > 0) ? (
                  <View style={styles.recentBox}>
                    {recentSearches.length > 0 ? (
                      <>
                        <View style={styles.recentHead}>
                          <Text style={styles.recentTitle}>최근 검색</Text>
                          <PressableScale accessibilityRole="button" accessibilityLabel="최근 검색·최근 본 장소 지우기"
                            onPress={clearRecent} hitSlop={8} style={styles.recentClear}>
                            <Text style={styles.recentClearText}>지우기</Text>
                          </PressableScale>
                        </View>
                        <View style={styles.searchHintRow}>
                          {recentSearches.map((term) => (
                            <PressableScale key={`recent:${term}`} accessibilityRole="button" accessibilityLabel={`최근 검색 ${term}`}
                              onPress={() => { setQuery(term); mapSearchInput.current?.focus(); }} style={styles.searchHintChip}>
                              <Ionicons name="time-outline" size={16} color={colors.inkFaint} />
                              <Text style={styles.searchHintText}>{term}</Text>
                            </PressableScale>
                          ))}
                        </View>
                      </>
                    ) : null}
                    {recentPlaces.length > 0 ? (
                      <>
                        <Text style={styles.recentTitle}>최근 본 장소</Text>
                        {recentPlaces.slice(0, 3).map((item) => (
                          <PressableScale key={`viewed:${item.id}`} accessibilityRole="button" accessibilityLabel={`최근 본 ${item.name}`}
                            onPress={() => openRecentPlace(item)} style={styles.resultRow}>
                            <View style={styles.resultMark}>
                              <Ionicons name={categoryIcon(item.category)} size={20} color={colors.accent} />
                            </View>
                            <View style={styles.resultBody}>
                              <Text style={styles.resultName} numberOfLines={1}>{item.name}</Text>
                              <Text style={styles.resultMeta} numberOfLines={1}>{[item.region, item.category].filter(Boolean).join(' · ')}</Text>
                            </View>
                            <Ionicons name="chevron-forward" size={16} color={colors.inkSoft} />
                          </PressableScale>
                        ))}
                      </>
                    ) : null}
                  </View>
                ) : null}
                {searchText.length === 0 ? (
                  <View style={styles.searchHintRow}>
                    {SEARCH_HINTS.map((hint) => (
                      <PressableScale key={hint} accessibilityRole="button" accessibilityLabel={`${hint} 찾아보기`}
                        onPress={() => { setQuery(hint); mapSearchInput.current?.focus(); }} style={styles.searchHintChip}>
                        <Ionicons name="search" size={16} color={colors.inkFaint} />
                        <Text style={styles.searchHintText}>{hint}</Text>
                      </PressableScale>
                    ))}
                  </View>
                ) : null}
              </View>
            ) : (
              <>
                <Text accessibilityRole="header" style={styles.searchSectionTitle}>내 지도에 있는 곳</Text>
                {placesLoading ? <ListLoading rows={2} compact /> : fetched.length ? (showAllMatches ? fetched : fetched.slice(0, 3)).map((place) => (
                  <PressableScale key={place.id} accessibilityRole="button" accessibilityLabel={`${place.name}, 저장한 장소`} onPress={() => openSavedPreview(place, true)} style={styles.resultRow}>
                    <PeekPlaceImage place={place} baseUrl={api.baseUrl} />
                    <View style={styles.resultBody}>
                      <Text style={styles.resultName} numberOfLines={1}>{place.name}</Text>
                      <Text style={styles.resultMeta} numberOfLines={1}>{[place.region, place.category].filter(Boolean).join(' · ')}</Text>
                    </View>
                    <Text kind="tight" style={styles.resultSaved}>저장됨</Text>
                    <Ionicons name="chevron-forward" size={16} color={colors.inkSoft} />
                  </PressableScale>
                )) : <Text style={styles.feedHint}>{placesError ? '저장한 장소를 불러오지 못했어요.' : '저장한 곳에서 찾지 못했어요.'}</Text>}
                {fetched.length > 3 ? (
                  <PressableScale accessibilityRole="button" accessibilityState={{ expanded: showAllMatches }}
                    accessibilityLabel={showAllMatches ? '내 지도 검색 결과 접기' : `내 지도에서 ${fetched.length - 3}곳 더 보기`}
                    onPress={() => { hapticLight('select'); setShowAllMatches(!showAllMatches); }}
                    hitSlop={{ top: 6, bottom: 6 }}
                    style={styles.moreMatches}>
                    <Text kind="tight" style={styles.moreMatchesText}>
                      {showAllMatches ? '접기' : `내 지도에서 ${fetched.length - 3}곳 더 보기`}
                    </Text>
                    <Ionicons name={showAllMatches ? 'chevron-up' : 'chevron-down'} size={16} color={colors.accent} />
                  </PressableScale>
                ) : null}

                <Text accessibilityRole="header" style={styles.searchSectionTitle}>새 장소</Text>
                {/* 결과가 오기 전에 빈 화면만 보이지 않게, 스피너 옆에 '찾는 중'을 글자로 둔다. */}
                {!resolvedPublicSearch ? (
                  <View style={styles.searchingRow}>
                    <ActivityIndicator accessibilityLabel="새 장소 찾는 중" color={colors.accent} />
                    <Text style={styles.feedHint}>새 장소 찾는 중…</Text>
                  </View>
                ) : newSearchItems?.map((item, index) => {
                    const category = categoryForSearchItem(item);
                    const region = searchItemRegion(item);
                    const distance = searchItemDistanceLabel(item);
                    return (
                      <PressableScale key={`${item.source}:${item.name}:${item.lat}:${item.lng}:${index}`} accessibilityRole="button"
                        accessibilityLabel={[item.name, category, region, distance ? `${distance} 떨어짐` : null, '지도에서 확인'].filter(Boolean).join(', ')}
                        disabled={!searchItemToPayload(item)} onPress={() => openSearchItem(item)} style={styles.resultRow}>
                        <Text style={styles.resultNumber}>{searchResultNumber(index)}</Text>
                        <View style={styles.resultMark}>
                          <Ionicons name={categoryIcon(category)} color={colors.accent} size={20} />
                        </View>
                        <View style={styles.resultBody}>
                          <Text style={styles.resultName} numberOfLines={1}>{item.name}</Text>
                          <Text style={styles.resultMeta} numberOfLines={1}>{[category, region].filter(Boolean).join(' · ')}</Text>
                        </View>
                        {distance ? <Text style={styles.resultDistance}>{distance}</Text> : null}
                        <Ionicons name="add-circle" size={24} color={colors.accent} />
                      </PressableScale>
                    );
                  })}
                {resolvedPublicSearch?.message ? <Text style={styles.feedHint}>{!resolvedPublicSearch.error && !resolvedPublicSearch.items.length && fetched.length
                  ? '새 장소를 찾지 못했어요.' : resolvedPublicSearch.message}</Text> : null}
                {resolvedPublicSearch?.items.length && !newSearchItems?.length ? <Text style={styles.feedHint}>모두 저장된 장소예요.</Text> : null}
                {/* 결과 0건: 회색 한 줄만 남기지 않고 바로 다시 찾을 수 있게 한다. */}
                {resolvedPublicSearch && !resolvedPublicSearch.error && !resolvedPublicSearch.items.length ? (
                  <View style={styles.searchEmptyActions}>
                    <Button label="다시 찾기" size="sm" variant="secondary"
                      onPress={() => { setPublicSearch(null); setSearchRetry((value) => value + 1); }} />
                  </View>
                ) : null}
              </>
            )}
            {resolvedPublicSearch?.error ? <ErrorNotice message={resolvedPublicSearch.message ?? '새 장소를 찾지 못했어요.'}
              retryLabel="새 장소 다시 찾기"
              onRetry={() => { setPublicSearch(null); setSearchRetry((value) => value + 1); }} /> : null}
          </ScrollView>
        ) : loading && places.length === 0 ? (
          <View style={styles.loadingBox}>
            <ListLoading rows={3} compact />
          </View>
        ) : places.length === 0 && (searchText || hasFilters) ? (
          <View style={styles.emptyBox}>
            <Text style={styles.emptyTitle}>
              {searchText ? '저장한 장소에서 찾지 못했어요' : '조건에 맞는 장소가 없어요'}
            </Text>
            {searchText ? (
              <PressableScale accessibilityRole="button" onPress={() => onSearchToAdd(searchText)} style={styles.emptyCta}>
                <Ionicons name="search" size={20} color={colors.onPrimary} />
                <Text style={styles.emptyCtaText}>이 이름으로 새 장소 찾기</Text>
              </PressableScale>
            ) : null}
            {hasFilters ? (
              <PressableScale accessibilityRole="button" onPress={() => {
                setStatus(null);
                setCategory(null);
                setTag(null);
                setRegionFilter(null);
                setSubCategoryFilter(null);
                setOpenNow(false);
                setPriceFilter(null);
                setFolderId(null);
              }} style={styles.emptyCtaSecond}>
                <Text style={styles.emptyCtaSecondText}>필터 초기화</Text>
              </PressableScale>
            ) : null}
          </View>
        ) : places.length === 0 ? (
          <View style={[styles.emptyBox, styles.mapEmptyBox]}>
            <View style={styles.emptyMark}>
              <Ionicons name="map-outline" size={24} color={colors.inkSoft} accessible={false} />
            </View>
            <Text style={styles.emptyTitle}>아직 저장한 장소가 없어요</Text>
            <Text style={styles.emptyBody}>공유하거나 붙여넣어 담아 보세요</Text>
            <PressableScale accessibilityRole="button" onPress={onStartLink} style={styles.emptyCta}>
              <Ionicons name="add" size={20} color={colors.onPrimary} />
              <Text style={styles.emptyCtaText}>첫 장소 담기</Text>
            </PressableScale>
          </View>
        ) : expanded ? (
          // 큰 목록은 FlatList 로 그린다(#33): 5,000곳을 저장해도 화면에 보이는 카드만 만든다.
          <FlatList
            key="map-places"
            data={listedPlaces}
            keyExtractor={(place) => place.id}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            style={styles.listScroll}
            contentContainerStyle={[styles.listContent, styles.listContentRows]}
            showsVerticalScrollIndicator={false}
            refreshControl={<RefreshControl refreshing={loading && places.length > 0} onRefresh={reload} />}
            initialNumToRender={6}
            maxToRenderPerBatch={6}
            windowSize={7}
            removeClippedSubviews={Platform.OS === 'android'}
            // 한 행만 열리고, 스크롤을 시작하면 열린 행을 닫는다(2026-12-21 스와이프 액션).
            extraData={swipeOpenId}
            onScrollBeginDrag={() => { if (swipeOpenId) setSwipeOpenId(null); }}
            ListHeaderComponent={
              <>
                {loading && places.length > 0 && !error ? (
                  <Text style={styles.syncNote} accessibilityLiveRegion="polite">새로 고치는 중이에요</Text>
                ) : null}
                {searchText && !loading && !error ? (
                  <FadeView rise={2}>
                    <Text accessibilityLiveRegion="polite" style={styles.footerNote}>검색 결과 {places.length}곳</Text>
                  </FadeView>
                ) : null}
                {unpinnedOnly ? (
                  <Text accessibilityLiveRegion="polite" style={styles.footerNote}>
                    위치 없는 {unpinned.length}곳만 보는 중
                  </Text>
                ) : null}
              </>
            }
            ListFooterComponent={unpinned.length > 0 ? (
              <Text style={styles.footerNote}>위치 없는 곳 {unpinned.length}곳</Text>
            ) : undefined}
            renderItem={renderMapPlace}
          />
        ) : (
          <View style={styles.peekRow}>
            {listedPlaces.slice(0, 2).map((place, index) => (
              <Stagger key={place.id} index={index} step={40} style={styles.peekSlot}>
                <PressableScale
                  accessibilityRole="button"
                  accessibilityLabel={`${place.name} 상세 보기`}
                  onPress={() => openSavedPreview(place)}
                  style={styles.peekItem}
                >
                <PeekPlaceImage place={place} baseUrl={api.baseUrl} />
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
      </Animated.View>
      )}
      <BulkFolderSheet
        visible={Boolean(rowFolderPlace)}
        api={api}
        placeIds={rowFolderPlace ? [rowFolderPlace.id] : []}
        onClose={() => setRowFolderPlace(null)}
        onDone={(title) => {
          const name = rowFolderPlace?.name;
          setRowFolderPlace(null);
          setSwipeOpenId(null);
          hapticLight('success');
          showToast(name ? `${name} 장소를 ‘${title}’ 폴더에 담았어요` : `‘${title}’ 폴더에 담았어요`, { tone: 'success' });
          onMapPlaceSaved();
        }}
      />
      <CustomPinSheet
        visible={Boolean(customPoint)}
        api={api}
        point={customPoint}
        initialName={customPoint?.name ?? null}
        onClose={() => setCustomPoint(null)}
        onSaved={(place, notice) => {
          setCustomPoint(null);
          setPickPointMode(false);
          // 사진을 못 올렸으면 그 사실을 알린다(장소는 이미 담겼다).
          showToast(notice ?? `‘${place.name}’을 담았어요`, { tone: notice ? 'info' : 'success' });
          hapticLight('success');
          onMapPlaceSaved();
        }}
      />
      <NearbySavedSheet
        visible={nearbyOpen}
        loading={nearbyLoading}
        error={nearbyError}
        matched={nearbyMatched}
        radiusM={500}
        items={nearbyItems}
        onSelect={(place) => { setNearbyOpen(false); openSavedPreview(place); }}
        onRetry={() => void loadNearby()}
        onClose={() => setNearbyOpen(false)}
      />
      <SortSheet
        visible={sortOpen}
        sort={sort}
        locating={locating}
        locationNote={sort === 'near' ? locationNote : null}
        onSelect={(next) => void applySort(next)}
        onClose={() => setSortOpen(false)}
      />
    </View>
  );
}

/**
 * 지도·목록 화면.
 *
 * App 은 스낵바·탭 전환·핀 선택 때마다 다시 그려진다. 예전에는 이 화면이 `memo`가 아니어서
 * 그때마다 지도 핀과 목록이 통째로 재렌더됐다(핀 탭 반응이 무거워지는 원인).
 * App 이 넘기는 함수는 `useCallback`으로 고정했고, `basePlaces`도 `usePlaces`가 같은 객체를
 * 돌려주므로 실제로 바뀐 값이 있을 때만 다시 그린다(2026-12-08).
 */
export const HomeScreen = memo(HomeScreenView);

/** 목록 행의 key — 매 렌더 새 함수를 만들지 않게 모듈 수준에 둔다. */
const placeKey = (place: Place) => place.id;

/**
 * 지도 펼침 목록의 한 행(2026-12-23 성능).
 *
 * 예전에는 FlatList 의 renderItem 안에서 `onOpenChange`·`onFolder`·`onDelete`·`onPress` 를
 * 매번 새 화살표로 만들었다. 그러면 HomeScreen 이 그릴 때마다(검색어 한 글자·시트 상태 변화 등)
 * 보이는 행 전부가 새 props 로 다시 그려졌다. 이 행은 `place` 와 `open` 이 그대로면
 * 고정된 콜백(handleSwipeOpenChange·handleRowFolder·deleteSwipePlace·handleRowOpen)과 짝지어
 * memo 가 건너뛴다.
 */
const SavedMapRow = memo(function SavedMapRow({ place, open, baseUrl, api, onOpenChange, onFolder, onDelete, onOpen }: {
  place: Place;
  open: boolean;
  baseUrl: string;
  api: ApiClient;
  onOpenChange: (placeId: string, next: boolean) => void;
  onFolder: (place: Place) => void;
  onDelete: (place: Place) => void;
  onOpen: (place: Place) => void;
}) {
  const handleOpenChange = useCallback((next: boolean) => onOpenChange(place.id, next), [onOpenChange, place.id]);
  const handleFolder = useCallback(() => onFolder(place), [onFolder, place]);
  const handleDelete = useCallback(() => onDelete(place), [onDelete, place]);
  const handlePress = useCallback(() => onOpen(place), [onOpen, place]);
  return (
    <SwipeablePlaceRow
      place={place}
      open={open}
      onOpenChange={handleOpenChange}
      onFolder={handleFolder}
      onDelete={handleDelete}
    >
      <PlaceCard place={place} baseUrl={baseUrl} api={api} onPress={handlePress} />
    </SwipeablePlaceRow>
  );
});

const PeekPlaceImage = memo(function PeekPlaceImage({ place, baseUrl, size = 36 }: { place: Place; baseUrl: string; size?: number }) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const photo = primaryPhoto(place.photos);
  // 목록 줄(36px)과 작은 미리보기 카드(56px)가 같은 사진을 다른 크기로 쓴다.
  const box = { width: size, height: size, borderRadius: Math.round(size * 0.26), borderCurve: 'continuous' as const };
  if (photo && baseUrl) {
    return (
      <AppImage
        uri={photoUri(baseUrl, photo, { width: PHOTO_LIST_WIDTH })}
        style={[styles.peekPhoto, box]}
        tintSeed={photo.id ?? place.id}
      />
    );
  }
  return (
    <View style={[styles.peekMark, box]}>
      <Ionicons name={categoryIcon(place.category)} size={Math.round(size * 0.42)} color={colors.inkSoft} />
    </View>
  );
});

/**
 * 작은 카드의 사진 줄(2026-12-13 서우 님: "쏙핀처럼 사진이 뜨게", "사진 5장 볼 수 있게").
 *
 * 핀을 한 번 누르면 쏙핀 하단 카드처럼 사진이 **가로로 나란히** 먼저 보인다(최대 5장 중 3장 + `+N`).
 * 사진을 누르면 전체화면으로 크게 보고, 좌우로 넘겨 나머지를 이어 본다. 카드 본문(이름·주소)을 누르면 상세로 간다.
 */
function CompactPhotoStrip({ uris, name }: { uris: string[]; name: string }) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [viewer, setViewer] = useState<number | null>(null);
  // 접힌 카드에서는 많이 보여 줄 3장을 한 줄에 나란히 보여 주고, 나머지는 `+N` 배지로 알린다.
  const { visible, hidden, shots } = useMemo(() => compactStripPhotos(uris), [uris]);
  const viewerPhotos: ViewerPhoto[] = useMemo(
    () => shots.map((uri, index) => ({ id: `pin-${index}`, uri, caption: name })),
    [name, shots],
  );
  if (!shots.length) return null;
  return (
    <View style={styles.compactStripWrap}>
      <View style={styles.compactStrip} accessibilityLabel={`${name} 사진 ${shots.length}장`}>
        {visible.map((uri, index) => (
          <PressableScale key={uri} accessibilityRole="button"
            accessibilityLabel={`${name} 사진 ${index + 1}/${shots.length}, 크게 보기`}
            onPress={() => setViewer(index)}
            containerStyle={styles.compactShotSlot} style={styles.compactShotInner}>
            <AppImage uri={uri} style={styles.compactShotImage} tintSeed={`${name}-${index}`} />
            {index === visible.length - 1 && hidden > 0 ? (
              <View style={styles.compactShotMore} pointerEvents="none">
                <Text kind="tight" style={styles.compactShotMoreText}>+{hidden}</Text>
              </View>
            ) : null}
          </PressableScale>
        ))}
      </View>
      <PhotoViewer visible={viewer !== null} photos={viewerPhotos} initialIndex={viewer ?? 0}
        onClose={() => setViewer(null)} filePrefix="ttangkong-pin" />
    </View>
  );
}

/**
 * 작은 미리보기 카드 (2026-12-12 서우 님: "핀눌렀을때 지도아래작은카드부터먼저뜨게",
 * 2026-12-13: "쏙핀처럼 사진이 뜨게", "사진 5장", "핀 눌렀을 때 0.001초").
 *
 * 핀을 누르면 지도를 크게 가리키지 않으면서도 사진이 먼저 보이도록, 사진 띠(최대 5장) + 이름 +
 * 카테고리·영업 상태 한 줄 + 짧은 주소 + `∧`(펼치기)·`✕`(닫기)를 담는다.
 *
 * 사진·영업시간은 `useVenuePhotos`·`useOpeningHours` 가 **첫 렌더에서 캐시로** 꺼내므로
 * (백그라운드 프리페치가 미리 받아 둔다) 핀을 누르는 순간 바로 뜬다. 캐시에 없을 때만
 * 서버에서 받아 오고, 오는 즉시 채운다. 카드 본문을 누르면 전체 상세, `∧`는 펼치기,
 * `✕`는 닫기(쏙핀 하단 카드와 같은 결).
 */
function CompactPreviewCard({ place, api, page, onDetail, onExpand, onClose }: {
  place: Place; api: ApiClient;
  /** 근처 저장 장소 몇 번째인지. 1곳뿐이면 그리지 않는다. */
  page?: { index: number; total: number } | null;
  onDetail: () => void; onExpand: () => void; onClose: () => void;
}) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  // 영업 상태·매장 사진은 상세 카드와 같은 캐시를 써서 두 번 부르지 않는다.
  const hours = useOpeningHours(api, place.is_sample ? null : place.id);
  const venue = useVenuePhotos(api, place.is_sample ? null : place.id);
  const shots = useMemo(
    () => placeGalleryUris({ photos: place.photos, venueUrls: venue.urls, venueThumbs: venue.thumbs,
      baseUrl: api.baseUrl, photoWidth: PHOTO_LIST_WIDTH, venueWidth: COMPACT_PHOTO_WIDTH,
      limit: COMPACT_PHOTO_LIMIT }),
    [api.baseUrl, place.photos, venue.thumbs, venue.urls],
  );
  const opening = hours ? describeOpeningHours(hours) : null;
  const openingLabel = opening && opening.kind !== 'unknown' && opening.label ? opening.label : null;
  const meta = [place.category, openingLabel].filter(Boolean).join(' · ');
  const address = place.address || place.region || '';
  const visited = Boolean(place.visited ?? place.status === 'visited');
  const pager = page && page.total > 1 ? page : null;
  return (
    <View style={styles.compactCard}>
      <CompactPhotoStrip uris={shots} name={place.name} />
      <View style={styles.compactRow}>
        {shots.length ? null : <PeekPlaceImage place={place} baseUrl={api.baseUrl} size={56} />}
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel={[place.name, meta, address, '전체 상세 열기'].filter(Boolean).join(', ')}
          accessibilityHint="누르면 전체 상세가 열리고, 좌우로 넘기면 다음 장소를 봐요"
          onPress={onDetail}
          containerStyle={styles.compactHit}
          style={styles.compactBody}
        >
          <View style={styles.previewNameRow}>
            <Text style={styles.compactName} numberOfLines={1}>{place.name}</Text>
            {visited ? <Ionicons name="checkmark-circle" size={16} color={colors.accent} /> : null}
            {pager ? <Text style={styles.compactPagerText}>{pager.index + 1}/{pager.total}</Text> : null}
          </View>
          {meta ? <Text style={styles.compactMeta} numberOfLines={1}>{meta}</Text> : null}
          {address ? <Text style={styles.compactAddress} numberOfLines={1}>{address}</Text> : null}
        </PressableScale>
        <View style={styles.compactActions}>
          <PressableScale accessibilityRole="button" accessibilityLabel="장소 카드 펼치기"
            accessibilityHint="사진·메뉴·영업시간을 봐요" onPress={onExpand} hitSlop={4} style={styles.compactAction}>
            <Ionicons name="chevron-up" size={20} color={colors.inkSoft} />
          </PressableScale>
          <PressableScale accessibilityRole="button" accessibilityLabel="장소 카드 닫기"
            onPress={onClose} hitSlop={4} style={styles.compactAction}>
            <Ionicons name="close" size={20} color={colors.ink} />
          </PressableScale>
        </View>
      </View>
    </View>
  );
}

/**
 * 저장 안 된 지도 이름표의 작은 미리보기 카드(2026-12-13).
 *
 * 서우 님: "핀 한 번 눌렀을 때 쏙핀처럼 사진이 뜨게". 저장 전 이름표를 눌러도 서버가 준
 * 매장 사진(1장)이 카드에 바로 뜨고, 본문을 누르면 펼쳐서 사진·메뉴를 본다.
 * 사진이 없으면 사진 줄 없이 이름·주소만 있는 지금까지의 모양 그대로 깔끔하게 둔다.
 *
 * 2026-12-13 오류 수정: 예전에는 담기·폴더·길찾기 버튼이 시트 **푸터**에 따로 있어서,
 * 시트 높이 계산이 어긋나면 이름·사진 없이 **버튼만** 남았다. 이제 버튼은 이름·주소와
 * 같은 카드 안에 들어간다 — 카드가 뜨면 버튼도 같이 뜨고, 카드가 없으면 버튼도 없다.
 */
function CompactSymbolCard({ place, tap, api, photoPath, venuePhotos, saving, error, onSaveMap, onSaveFolder, onDirections, onExpand, onClose }: {
  place: NonNullable<MapSymbolResult['place']>;
  tap: MapSymbolTap;
  api: ApiClient;
  photoPath: string | null;
  /** 저장 안 된 이름표의 매장 사진 여러 장(서버가 주면 최대 5장으로 먼저 보여 준다). */
  venuePhotos?: MapSymbolResult['venue_photos'];
  saving: boolean;
  error: string | null;
  onSaveMap: () => void;
  onSaveFolder: () => void;
  onDirections: () => void;
  onExpand: () => void;
  onClose: () => void;
}) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const shots = useMemo(() => {
    const venueUrls = (venuePhotos?.photos ?? []).map((photo) => photo.url);
    const gallery = placeGalleryUris({ photos: [], venueUrls, baseUrl: api.baseUrl,
      venueWidth: COMPACT_PHOTO_WIDTH, limit: COMPACT_PHOTO_LIMIT });
    if (gallery.length) return gallery;
    // 예전 서버(사진 목록 없음)는 한 장 경로로 그대로 보여 준다.
    const uri = venuePhotoUri(photoPath, api.baseUrl, COMPACT_PHOTO_WIDTH);
    return uri ? [uri] : [];
  }, [api.baseUrl, photoPath, venuePhotos]);
  const category = place.provider_category?.split('>').at(-1)?.trim() || place.category;
  const meta = [category, place.region].filter(Boolean).join(' · ');
  const address = place.address || place.region || '';
  return (
    <View style={styles.compactSymbolCard}>
      <CompactPhotoStrip uris={shots} name={place.name} />
      <View style={styles.compactRow}>
        {shots.length ? null : (
          <View style={styles.peekMark}>
            <Ionicons name={categoryIcon(place.category)} size={24} color={colors.inkSoft} />
          </View>
        )}
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel={[place.name, meta, address, '장소 정보 더 보기'].filter(Boolean).join(', ')}
          accessibilityHint="누르면 사진·메뉴·영업시간이 펼쳐져요"
          onPress={onExpand}
          containerStyle={styles.compactHit}
          style={styles.compactBody}
        >
          <View style={styles.previewNameRow}>
            <Text style={styles.compactName} numberOfLines={1}>{place.name}</Text>
          </View>
          {meta ? <Text style={styles.compactMeta} numberOfLines={1}>{meta}</Text> : null}
          {address ? <Text style={styles.compactAddress} numberOfLines={1}>{address}</Text> : null}
        </PressableScale>
        <View style={styles.compactActions}>
          <PressableScale accessibilityRole="button" accessibilityLabel="장소 카드 펼치기"
            accessibilityHint="사진·메뉴·영업시간을 봐요" onPress={onExpand} hitSlop={4} style={styles.compactAction}>
            <Ionicons name="chevron-up" size={20} color={colors.inkSoft} />
          </PressableScale>
          <PressableScale accessibilityRole="button" accessibilityLabel="장소 카드 닫기"
            onPress={onClose} hitSlop={4} style={styles.compactAction}>
            <Ionicons name="close" size={20} color={colors.ink} />
          </PressableScale>
        </View>
      </View>
      {/* 담기 버튼은 이 카드 안에 있다 — 카드 없이 버튼만 뜨는 일이 없도록(2026-12-13). */}
      <CompactSymbolActions saving={saving} error={error} onSaveMap={onSaveMap}
        onSaveFolder={onSaveFolder} onDirections={onDirections} />
    </View>
  );
}

/** 이름표 카드 안의 담기·폴더·길찾기 버튼(2026-12-13 오류 수정으로 카드 안에 들어왔다). */
function CompactSymbolActions({ saving, error, onSaveMap, onSaveFolder, onDirections }: {
  saving: boolean; error: string | null;
  onSaveMap: () => void; onSaveFolder: () => void; onDirections: () => void;
}) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <View style={styles.compactActionBlock}>
      <Button label="내 지도에 담기" icon="bookmark-outline" fullWidth loading={saving}
        disabled={saving} onPress={onSaveMap} />
      <View style={styles.symbolActions}>
        <View style={styles.symbolAction}>
          <Button label="폴더 골라 담기" icon="folder-outline" variant="secondary" size="sm" fullWidth
            disabled={saving} onPress={onSaveFolder} />
        </View>
        <View style={styles.symbolAction}>
          <Button label="길찾기" icon="navigate-outline" variant="ghost" size="sm" fullWidth
            disabled={saving} onPress={onDirections} />
        </View>
      </View>
      {error ? <Text style={styles.previewError} accessibilityLiveRegion="polite">{error}</Text> : null}
    </View>
  );
}

function PreviewHeader({ name, subtitle, expanded, saved, hero, page, onPrev, onNext, onToggle, onClose }: {
  name: string; subtitle?: string; expanded: boolean; saved: boolean;
  /** 펼친 본문이 사진 카드(이름·카테고리·주소)를 보여 주는가. 그러면 펼친 동안 헤더 글자는 숨긴다. */
  hero?: boolean;
  /** 근처 장소 몇 번째인지(스와이프 안내). 1곳뿐이면 그리지 않는다. */
  page?: { index: number; total: number } | null;
  onPrev?: () => void; onNext?: () => void;
  onToggle?: () => void; onClose: () => void;
}) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const pager = page && page.total > 1 ? page : null;
  const heading = <View style={styles.previewBody} accessibilityLiveRegion={onToggle ? 'none' : 'polite'}>
    <View style={styles.previewNameRow}>
      <Text style={styles.previewName} numberOfLines={2}>{name}</Text>
      {saved ? <Ionicons name="bookmark" size={16} color={colors.accent} /> : null}
    </View>
    {subtitle ? <Text style={styles.previewMeta} numberOfLines={2}>{subtitle}</Text> : null}
  </View>;
  return (
    <View style={styles.previewHeader}>
      {hero && expanded && onToggle ? (
        <PressableScale accessibilityRole="button" accessibilityState={{ expanded: true }}
          accessibilityLabel="장소 정보 접기" onPress={onToggle} style={styles.previewCollapse}>
          <Ionicons name="chevron-down" size={16} color={colors.inkSoft} />
          <Text kind="tight" style={styles.previewCollapseText}>접기</Text>
        </PressableScale>
      ) : onToggle ? <PressableScale accessibilityRole="button" accessibilityState={{ expanded }}
        accessibilityLabel={[name, subtitle, saved ? '저장한 장소' : null, expanded ? '장소 정보 접기' : '장소 정보 더 보기'].filter(Boolean).join(', ')}
        onPress={onToggle} containerStyle={styles.peekBody} style={styles.previewHeadlineButton}>
        {heading}
      </PressableScale> : heading}
      {pager ? (
        <View style={styles.previewPager} accessibilityLabel={`${pager.index + 1} / ${pager.total}번째 장소`}>
          <PressableScale accessibilityRole="button" accessibilityLabel="이전 장소" disabled={pager.index <= 0}
            onPress={onPrev} hitSlop={6} style={styles.previewPagerArrow}>
            <Ionicons name="chevron-back" size={16} color={pager.index <= 0 ? colors.inkFaint : colors.ink} />
          </PressableScale>
          <Text style={styles.previewPagerText} numberOfLines={1}>{pager.index + 1}/{pager.total}</Text>
          <PressableScale accessibilityRole="button" accessibilityLabel="다음 장소" disabled={pager.index >= pager.total - 1}
            onPress={onNext} hitSlop={6} style={styles.previewPagerArrow}>
            <Ionicons name="chevron-forward" size={16} color={pager.index >= pager.total - 1 ? colors.inkFaint : colors.ink} />
          </PressableScale>
        </View>
      ) : null}
      <PressableScale accessibilityRole="button" accessibilityLabel="장소 카드 닫기" onPress={onClose} style={styles.previewClose}>
        <Ionicons name="close" size={20} color={colors.ink} />
      </PressableScale>
    </View>
  );
}

function PreviewMenus({ menus }: { menus: MenuItem[] }) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const priced = pricedVenueMenus(menus);
  if (!priced.length) return null;
  return (
    <View style={styles.previewMenus}>
      <Text accessibilityRole="header" style={styles.previewSectionTitle}>메뉴</Text>
      {priced.map((menu, index) => (
        <View key={`${menu.name}-${index}`} style={styles.previewMenuRow}>
          <Text style={styles.previewDetailLabel}>{menu.name}</Text>
          <Text style={styles.previewMenuPrice}>{formatPrice(menu.price)}</Text>
        </View>
      ))}
    </View>
  );
}

function PreviewPhone({ phone }: { phone: string }) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <PressableScale accessibilityRole="link" accessibilityLabel={`${phone} 전화 걸기`}
      onPress={() => void Linking.openURL(`tel:${phone.replace(/[^+0-9]/g, '')}`).catch(() => showToast('전화 앱을 열지 못했어요.', { tone: 'error' }))}
      style={styles.previewDetailRow}>
      <Ionicons name="call-outline" size={20} color={colors.inkSoft} />
      <Text style={styles.previewDetailLabel}>{phone}</Text>
      <Ionicons name="chevron-forward" size={16} color={colors.inkSoft} />
    </PressableScale>
  );
}

function PreviewNaverLink({ place }: { place: Parameters<typeof naverPlaceLink>[0] }) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const food = place.category != null && ['맛집', '카페', '술집'].includes(place.category);
  return (
    <PressableScale accessibilityRole="link" onPress={() => void openRouteLink(naverPlaceLink(place, food ? 'menu' : 'home'), Linking)
      .catch(() => showToast('네이버 지도를 열지 못했어요.', { tone: 'error' }))} style={styles.previewDetailRow}>
      <Ionicons name="map-outline" size={20} color={colors.inkSoft} />
      <Text style={styles.previewDetailLabel}>{food ? '네이버에서 사진·메뉴 보기' : '네이버 지도에서 보기'}</Text>
      <Ionicons name="chevron-forward" size={16} color={colors.inkSoft} />
    </PressableScale>
  );
}

function MapSymbolCard({ api, place, tap, result }: {
  api: ApiClient; place: NonNullable<MapSymbolResult['place']>; tap: MapSymbolTap;
  result?: MapSymbolResult | null;
}) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const venueMenu = useVenueMenu(api, place, tap);
  const category = place.provider_category?.split('>').at(-1)?.trim();
  const heroOverlay = (
    <PlaceHeroOverlay name={place.name} category={place.category} address={place.address} compact />
  );
  // 펼친 이름표 카드도 여러 장을 넘겨 본다. 서버가 사진 목록을 안 주면 한 장 경로로 그대로.
  const galleryUris = useMemo(() => {
    const venueUrls = (result?.venue_photos?.photos ?? []).map((photo) => photo.url);
    const gallery = placeGalleryUris({ photos: [], venueUrls, baseUrl: api.baseUrl,
      venueWidth: COMPACT_PHOTO_WIDTH, limit: COMPACT_PHOTO_LIMIT });
    if (gallery.length) return gallery;
    const uri = venuePhotoUri(result?.photo_path ?? null, api.baseUrl, COMPACT_PHOTO_WIDTH);
    return uri ? [uri] : [];
  }, [api.baseUrl, result?.photo_path, result?.venue_photos]);
  return (
    <View style={styles.preview}>
      <VenuePhoto api={api} symbol={tap} place={place} gallery galleryUris={galleryUris}
        galleryAttribution={result?.venue_photos?.attribution ?? result?.attribution ?? null}
        height={PLACE_HERO_COMPACT_HEIGHT} overlay={heroOverlay}
        fallback={<PlaceCover place={place} height={PLACE_HERO_COMPACT_HEIGHT} overlay={heroOverlay} />} />
      {category ? <Text style={styles.previewMeta}>{category}</Text> : null}
      <PreviewMenus menus={venueMenu?.menus ?? place.menus} />
      {place.phone ? <PreviewPhone phone={place.phone} /> : null}
      <PublicPlaceSource url={place.source_url} />
      <PreviewNaverLink place={place} />
    </View>
  );
}

function PinPreviewCard({
  place,
  api,
  onDetail,
  onFolders,
}: {
  place: Place;
  api: ApiClient;
  onDetail: () => void;
  onFolders: () => void;
}) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { height, width } = useWindowDimensions();
  const heroHeight = Math.min(216, Math.round(width * 0.56), Math.max(114, Math.round(height * 0.25)));
  const phone = useConfirmedPlacePhone(api, place);
  const venueMenu = useVenueMenu(api, place);
  // 쏙핀식 사진 카드: 사진 위에 이름·카테고리 칩·주소를 얹는다(지도에서 고른 장소).
  const heroOverlay = (
    <PlaceHeroOverlay name={place.name} category={place.category}
      address={place.address || place.region} saved compact />
  );
  // 내가 올린 사진을 매장 사진(네이버·구글) 앞에 이어 붙여 5~6장을 한 번에 넘겨 본다(2026-12-13
  // "사진도 한 장밖에 안 보임"). 사진 주소는 VenuePhoto 가 갤러리에서 그대로 그린다.
  const ownPhotos = useMemo(
    () => (place.photos ?? []).map((photo) => photoUri(api.baseUrl, photo, { width: PHOTO_DETAIL_WIDTH })),
    [api.baseUrl, place.photos],
  );

  return (
    <View style={styles.preview}>
      {!place.is_sample ? (
        <VenuePhoto key={place.id} api={api} placeId={place.id} gallery extraUris={ownPhotos}
          height={heroHeight} overlay={heroOverlay}
          fallback={<PlaceCover place={place} height={heroHeight} overlay={heroOverlay} />} />
      ) : (
        <PlaceCover place={place} height={heroHeight} overlay={heroOverlay} />
      )}
      <View style={styles.previewDetails}>
          {!place.is_sample ? <OpeningHoursBadge api={api} placeId={place.id} /> : null}
          <PreviewMenus menus={venueMenu?.menus ?? place.menus ?? []} />
          {phone ? <PreviewPhone phone={phone} /> : null}
          <PressableScale accessibilityRole="button" onPress={onFolders} style={styles.previewDetailRow}>
            <Ionicons name="folder-outline" size={20} color={colors.inkSoft} />
            <Text style={styles.previewDetailLabel}>폴더에 담기</Text>
            <Ionicons name="chevron-forward" size={16} color={colors.inkSoft} />
          </PressableScale>
          {place.source_url && showOriginalPost(place.source_url, place.source_platform)
            ? <SourcePostCard url={place.source_url} platform={place.source_platform} /> : null}
          {!place.is_sample ? <PreviewNaverLink place={place} /> : null}
          <PublicPlaceSource url={place.source_url} />
          <Button label="내 기록·장소 관리" icon="create-outline" variant="ghost" onPress={onDetail} />
      </View>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  feed: { flex: 1, backgroundColor: colors.surface },
  feedHeader: { width: '100%', maxWidth: layout.contentMaxWidth, alignSelf: 'center', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 56 },
  feedBrand: { ...typography.title, color: colors.ink },
  feedHeaderActions: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  folderHeading: { ...typography.title, color: colors.ink, flex: 1, marginHorizontal: spacing.xs },
  folderRow: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 56,
    paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: radius.control, borderCurve: 'continuous', backgroundColor: colors.surfaceMuted,
  },
  coeditBadge: {
    ...typography.caption, color: colors.accentDark, backgroundColor: colors.accentSoft,
    paddingHorizontal: 8, paddingVertical: 2, borderRadius: radius.chip, borderCurve: 'continuous', overflow: 'hidden', fontFamily: fontFamily.bold,
  },
  folderTitle: { ...typography.heading, color: colors.ink, flex: 1 },
  collectionHeading: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.sm },
  collectionText: { flex: 1, gap: 4 },
  collectionTitle: { ...typography.display, color: colors.ink },
  collectionSub: { ...typography.caption, color: colors.inkFaint, fontFamily: fontFamily.medium, fontSize: 12, lineHeight: 17 },
  // 2026-12-20 시안: `+ 새 폴더` — 회색 알약(34px) + hitSlop 으로 터치 44px.
  newFolderPill: {
    height: 32,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingLeft: 8,
    paddingRight: 12,
    borderRadius: radius.chip, borderCurve: 'continuous',
    backgroundColor: colors.surfaceMuted,
  },
  newFolderPillText: { ...typography.small, fontSize: 12, lineHeight: 18, fontFamily: fontFamily.bold, color: colors.ink },
  collectionUtilities: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.xl, marginTop: spacing.xs },
  savedUtility: { minHeight: touchSize, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  savedUtilityText: { ...typography.small, color: colors.inkSoft, flexShrink: 1 },
  savedInbox: { minHeight: touchSize, flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingHorizontal: spacing.sm },
  feedIcon: { width: touchSize, height: touchSize, alignItems: 'center', justifyContent: 'center' },
  feedSearchWrap: { width: '100%', maxWidth: layout.contentMaxWidth, alignSelf: 'center' },
  // 검색줄: 안쪽 44px 지우기 버튼이 위아래로 너무 빡빡하지 않게 52px 로 둔다(2026-12-09 E-2).
  feedSearch: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, borderRadius: radius.card, borderCurve: 'continuous', backgroundColor: colors.surfaceMuted },
  feedHint: { ...typography.small, color: colors.inkSoft },
  feedTileName: { ...typography.body, fontFamily: fontFamily.medium, color: colors.ink },
  savedActions: { width: '100%', maxWidth: layout.contentMaxWidth, alignSelf: 'center', flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.xs },
  savedContent: { width: '100%', maxWidth: layout.contentMaxWidth, alignSelf: 'center', paddingVertical: spacing.md, gap: spacing.sm },
  savedContentRows: { gap: 0 },
  // 다중 선택 바(약 96px)가 마지막 줄을 가리지 않게 아래를 비운다.
  savedContentSelecting: { paddingBottom: 108 },
  // 저장 탭 목록도 쏙핀처럼 흰 줄 + 헤어라인(회색 카드 상자를 벗긴다).
  savedRow: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  savedPlace: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, padding: spacing.sm, minHeight: 60 },
  screen: { flex: 1, backgroundColor: colors.surfaceMuted, overflow: 'hidden' },
  topLayer: {
    position: 'absolute',
    top: 0,
    gap: spacing.xs,
  },
  // 반투명 글래스(GlassSurface) 안쪽 줄. 면·그림자는 글래스가 맡는다.
  searchPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    minHeight: 48,
    paddingLeft: 4,
    paddingRight: 8,
  },
  // 2026-12-22 언슬롭 1차: 검색바 48px 단색 면 + 그림자 md 한 단계.
  searchGlass: { borderRadius: radius.control, borderCurve: 'continuous', ...shadow.md },
  // 검색바 오른쪽 끝 검정 원형 `+`(36px). hitSlop 4 로 터치 44px.
  searchAdd: {
    width: 36,
    height: 36,
    borderRadius: radius.control, borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primary,
  },
  // 지점 고르기 안내(2026-12-15): 검색바·칩 줄 바로 아래에 붙는 잉크색 띠.
  pickBannerWrap: { position: 'absolute', paddingTop: spacing.xs },
  pickBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingLeft: spacing.md,
    paddingRight: spacing.xs,
    paddingVertical: 8,
    borderRadius: radius.control, borderCurve: 'continuous',
    backgroundColor: colors.ink,
    ...shadow.sm,
  },
  pickBannerText: { flex: 1, minWidth: 0, gap: 1 },
  pickBannerTitle: { ...typography.small, color: colors.onPrimary, fontFamily: fontFamily.bold },
  pickBannerHint: { ...typography.caption, color: colors.onPrimary, fontFamily: fontFamily.regular, opacity: 0.72 },
  pickBannerCancel: {
    minHeight: 32,
    paddingHorizontal: spacing.md,
    borderRadius: radius.control, borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.accent,
  },
  pickBannerCancelText: { ...typography.small, color: colors.onPeanut, fontFamily: fontFamily.bold },
  // 칩 줄은 유리 면 없이 지도 위에 알약만 띄운다(쏙핀 지도와 같은 결).
  chipGlass: { alignSelf: 'stretch' },
  searchInput: { ...typography.body, flex: 1, minWidth: 0, color: colors.ink, padding: 0 },
  pillIcon: {
    width: touchSize,
    height: touchSize,
    borderRadius: radius.control, borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipScroll: { width: '100%', flexGrow: 0 },
  // 칩 사이 8px — 알약이 붙어 보이지 않게(2026-12-17 손맛·여백 정리).
  chipRow: { paddingHorizontal: 0, gap: 8 },
  chip: { minHeight: touchSize, justifyContent: 'center' },
  // 2026-12-20 시안: 흰 알약(34px) + 헤어라인, 고른 칩만 잉크 면으로 부드럽게 반전된다(StatePill 이 색을 이어 그린다).
  chipFace: {
    minHeight: 32,
    paddingVertical: 0,
    paddingHorizontal: spacing.md,
  },
  chipText: { ...typography.small },
  chipTextOn: { color: colors.accentDark, fontFamily: fontFamily.medium },
  locationNote: {
    ...typography.caption,
    color: colors.inkFaint,
    fontFamily: fontFamily.regular,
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
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: radius.chip, borderCurve: 'continuous',
    backgroundColor: colors.surfaceMuted,
  },
  activeTagText: { ...typography.caption, color: colors.inkSoft, fontFamily: fontFamily.bold },
  errorBanner: {
    position: 'absolute',
    left: spacing.screen,
    right: spacing.screen,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingVertical: 8,
    paddingHorizontal: spacing.md,
    borderRadius: radius.control, borderCurve: 'continuous',
    backgroundColor: colors.dangerSoft,
    ...shadow.sm,
  },
  errorText: { ...typography.small, color: colors.danger, flex: 1 },
  retry: { minHeight: touchSize, justifyContent: 'center', paddingHorizontal: spacing.sm },
  retryText: { ...typography.small, color: colors.danger, fontFamily: fontFamily.bold },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    // 흰 바탕 위 흰 시트: 그늘만으로는 윤곽이 약해 헤어라인 한 줄을 더한다(2026-12-17).
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.line,
    paddingTop: 0,
    ...shadow.md,
  },
  sheetOpen: { height: '62%' },
  // 2026-12-17 AI 테스터(지은·현식·민지·소라): 손잡이 터치 영역이 24pt 로 얇아 한 손으로 잡기 어려웠다.
  // 시야 높이는 44pt 로 넓히고(바는 그대로 가운데), 그 안에서 당기기·펼치기를 받는다.
  handleArea: { alignItems: 'center', justifyContent: 'center', minHeight: 44 },
  handle: { width: 40, height: 4, borderRadius: 2, borderCurve: 'continuous', backgroundColor: colors.lineStrong },
  // 쏙핀식 머리말: 제목·부제를 세로로 두고, 보조 기능은 `···` 로 접어 아래에 펄친다.
  sheetHead: {
    gap: spacing.xs,
    paddingHorizontal: spacing.screen,
    paddingBottom: 0,
  },
  sheetActions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, paddingBottom: spacing.xs },
  // 보조 기능 칩: 흰 면 + 헤어라인 테두리의 작은 알약(쏙핀 필터 칩).
  sheetActionChip: {
    minHeight: 32,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: spacing.md,
    borderRadius: radius.chip, borderCurve: 'continuous',
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
  },
  sheetActionText: { ...typography.caption, color: colors.inkSoft, fontFamily: fontFamily.medium },
  // 동선·파티 진입 알약: 부제와 같은 둘째 줄의 오른쪽. 32pt 알약 + hitSlop 으로 터치 44px 이상.
  headActions: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  routePill: {
    height: 32,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    borderRadius: radius.control, borderCurve: 'continuous',
    backgroundColor: colors.primary,
  },
  routePillText: { ...typography.caption, color: colors.onPrimary, fontFamily: fontFamily.bold },
  // 파티: 흰 알약 + 헤어라인(동선보다 한 단계 낮은 무게) — 둘이 나란히 있어도 시끄럽지 않다.
  partyPill: {
    height: 32,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    borderRadius: radius.control, borderCurve: 'continuous',
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.lineStrong,
  },
  partyPillText: { ...typography.caption, color: colors.ink, fontFamily: fontFamily.bold },
  mapUtility: { minHeight: touchSize, flexDirection: 'row', alignItems: 'center', gap: spacing.xs, maxWidth: 120, paddingHorizontal: spacing.xs },
  searchSectionTitle: { ...typography.heading, color: colors.ink, marginTop: spacing.sm },
  // 결과를 기다리는 동안 스피너만 두면 화면이 빈 것처럼 보인다(2026-12-12 제보).
  searchingRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.sm },
  searchEmptyActions: { flexDirection: 'row', gap: spacing.xs, marginTop: spacing.xs },
  // 검색어를 넣기 전의 검색 화면: 무엇을 넣으면 되는지 예시 칩으로 바로 보여 준다.
  searchHintBox: { gap: spacing.xs, paddingVertical: spacing.sm },
  searchGuideTitle: { ...typography.heading, color: colors.ink },
  searchHintRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, marginTop: spacing.xs },
  searchHintChip: {
    minHeight: 36,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: spacing.md,
    borderRadius: radius.chip, borderCurve: 'continuous',
    backgroundColor: colors.surfaceMuted,
  },
  searchHintText: { ...typography.small, color: colors.inkSoft },
  recentBox: { gap: spacing.xs, marginBottom: spacing.sm },
  recentHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  recentTitle: { ...typography.caption, color: colors.inkSoft, fontFamily: fontFamily.bold },
  recentClear: { minHeight: 32, justifyContent: 'center' },
  recentClearText: { ...typography.caption, color: colors.inkFaint, fontFamily: fontFamily.medium },
  // 쏙핀의 인기 목록처럼: 번수 · 아이콘 · 이름/지역·카테고리 · 거리 · 담기
  resultRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 60,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.control, borderCurve: 'continuous',
    backgroundColor: colors.surface,
  },
  resultNumber: {
    ...typography.small,
    color: colors.inkFaint,
    fontVariant: ['tabular-nums'],
    minWidth: 16,
    textAlign: 'center',
  },
  resultMark: {
    width: 40,
    height: 40,
    borderRadius: 12, borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceMuted,
  },
  resultBody: { flex: 1, minWidth: 0, gap: 2 },
  resultName: { ...typography.heading, color: colors.ink },
  resultMeta: { ...typography.caption, color: colors.inkSoft, fontFamily: fontFamily.regular },
  resultDistance: { ...typography.caption, color: colors.inkFaint, fontFamily: fontFamily.medium, fontVariant: ['tabular-nums'] },
  resultSaved: { ...typography.caption, color: colors.accentDark },
  pillCancel: {
    minHeight: touchSize,
    justifyContent: 'center',
    paddingHorizontal: spacing.xs,
  },
  pillCancelText: { ...typography.small, color: colors.inkSoft },
  loadingBox: { gap: spacing.sm, paddingVertical: spacing.md, minHeight: 96 },
  emptyMark: {
    width: 56,
    height: 56,
    borderRadius: radius.card, borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.card,
  },
  loadingText: { ...typography.small, color: colors.inkFaint },
  emptyBox: { alignItems: 'center', gap: spacing.md, paddingVertical: spacing.xl, minHeight: 120 },
  // 8차 C: 지도 시트의 빈 상태는 목록 컨테이너 밖이라 좌우 여백이 없어 글자가 화면 양끝에 닿았다.
  // 다른 emptyBox 는 이미 좌우 패딩이 있는 목록 안에 있으므로 이 자리만 따로 패딩을 준다.
  mapEmptyBox: { alignSelf: 'stretch', paddingHorizontal: spacing.xl },
  emptyTitle: { ...typography.heading, color: colors.ink },
  emptyBody: { ...typography.small, color: colors.inkSoft, textAlign: 'center' },
  emptyCta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: touchSize,
    paddingHorizontal: spacing.xl,
    borderRadius: radius.control, borderCurve: 'continuous',
    backgroundColor: colors.primary,
  },
  emptyCtaText: { ...typography.heading, color: colors.onPrimary, fontFamily: fontFamily.bold },
  emptyCtaSecond: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: touchSize,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.control, borderCurve: 'continuous',
    backgroundColor: colors.surface,
  },
  emptyCtaSecondText: { ...typography.small, color: colors.ink, fontFamily: fontFamily.bold },
  listScroll: { flex: 1 },
  listContent: { paddingHorizontal: spacing.screen, paddingBottom: spacing.lg, gap: spacing.md },
  // 장소 줄(PlaceCard)은 스스로 아래 헤어라인을 그리므로 줄 사이 간격을 두지 않는다.
  listContentRows: { gap: 0 },
  footerNote: { ...typography.caption, color: colors.inkFaint, fontFamily: fontFamily.regular, textAlign: 'center', marginTop: spacing.sm },
  peekRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, paddingBottom: spacing.sm },
  peekSlot: { flex: 1 },
  // 지도 미리보기 타일도 본 목록과 같은 결(흰 면 + 헤어라인).
  peekItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: 8,
    paddingHorizontal: 8,
    borderRadius: radius.control, borderCurve: 'continuous',
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
    minHeight: touchSize,
  },
  peekMark: {
    width: 36,
    height: 36,
    borderRadius: 12, borderCurve: 'continuous',
    backgroundColor: colors.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  peekPhoto: { width: 36, height: 36, borderRadius: 12, borderCurve: 'continuous', backgroundColor: colors.surfaceMuted },
  peekBody: { flex: 1, minWidth: 0 },
  peekName: { ...typography.small, color: colors.ink, fontFamily: fontFamily.bold },
  peekMeta: { ...typography.caption, color: colors.inkFaint, fontFamily: fontFamily.regular },
  peekMore: {
    width: touchSize,
    height: touchSize,
    borderRadius: radius.control, borderCurve: 'continuous',
    backgroundColor: colors.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  peekMoreText: { ...typography.caption, color: colors.inkSoft, fontFamily: fontFamily.bold },
  peekTotal: { ...typography.caption, color: colors.inkFaint, fontFamily: fontFamily.regular, fontVariant: ['tabular-nums'] },
  preview: { paddingHorizontal: spacing.md, gap: spacing.sm },
  previewHero: {
    overflow: 'hidden',
    borderRadius: radius.card, borderCurve: 'continuous',
    backgroundColor: colors.surfaceMuted,
  },
  previewPhoto: { height: '100%' },
  previewPhotoFailed: { alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surfaceMuted },
  galleryScroll: { width: '100%' },
  galleryBadge: { position: 'absolute', top: spacing.sm, right: spacing.sm, minWidth: touchSize, minHeight: touchSize, alignItems: 'flex-end', justifyContent: 'flex-start' },
  galleryCount: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.xs,
    backgroundColor: colors.primary, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs, borderRadius: radius.chip, borderCurve: 'continuous' },
  galleryCountText: { ...typography.caption, color: colors.onPrimary },
  previewHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 48 },
  // 작은 미리보기 카드(핀을 누르면 처음 뜨는 모양): 썸네일 한 장 + 이름·상태·주소 + 펼치기·닫기.
  // 작은 카드: 사진 띠(위) + 이름·카테고리·주소(아래). 쏙핀 하단 카드처럼 사진이 먼저 보인다.
  compactCard: { gap: spacing.xs },
  // 저장 전: 사진, 장소 정보, 저장 버튼을 12pt씩 분리한다. 사진이 없으면 빈 칸도 없다.
  compactSymbolCard: { gap: spacing.md },
  compactHit: { flex: 1, minWidth: 0 },
  compactRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: touchSize + 12 },
  compactStripWrap: { position: 'relative' },
  // 접힌 카드 사진: 카드 폭을 꽉 채우는 칸으로 앞의 3장을 나란히. 나머지는 `+N` 배지.
  compactStrip: { flexDirection: 'row', gap: 8 },
  // 2026-12-20 시안: 접힌 카드 사진 줄은 120px 높이, 모서리 16px.
  compactShotSlot: { flex: 1, height: 120, minWidth: 0 },
  compactShotInner: { flex: 1, borderRadius: 12, borderCurve: 'continuous', overflow: 'hidden', backgroundColor: colors.surfaceMuted },
  compactShotImage: { width: '100%', height: '100%' },
  compactShotMore: {
    position: 'absolute', top: 0, right: 0, bottom: 0, left: 0,
    alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.42)',
  },
  compactShotMoreText: { ...typography.title, color: colors.white, fontFamily: fontFamily.bold },
  compactBody: { flex: 1, minWidth: 0, gap: 4 },
  // 2026-12-20 시안: 이름 21px 굵게 · 카테고리/영업 13.5px · 주소 12.5px.
  compactName: { ...typography.heading, color: colors.ink, fontSize: 21, fontFamily: fontFamily.bold, letterSpacing: -0.45, lineHeight: 27, flexShrink: 1 },
  compactMeta: { ...typography.caption, color: colors.inkSoft, fontSize: 13, lineHeight: 20, fontFamily: fontFamily.medium },
  compactAddress: { ...typography.caption, color: colors.inkFaint, fontSize: 12, lineHeight: 18, fontFamily: fontFamily.regular },
  compactPagerText: { ...typography.caption, color: colors.inkFaint, marginLeft: spacing.xs, fontSize: 12, lineHeight: 18, fontVariant: ['tabular-nums'] },
  compactActions: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  // 이름표 카드 안의 버튼 묶음(2026-12-13).
  compactActionBlock: { gap: spacing.xs },
  // 2026-12-22 언슬롭 1차: 보이는 40px 원형 테두리 버튼(히트영역 hitSlop 2 = 44px).
  compactAction: {
    width: 40,
    height: 40,
    borderRadius: radius.control, borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.lineStrong,
  },
  // 좌우 스와이프 안내(‹ 3/12 ›). 카드를 넘겨도 같은 자리에서 몇 번째인지 보인다.
  previewPager: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 2 },
  previewPagerArrow: { width: 32, height: touchSize, alignItems: 'center', justifyContent: 'center' },
  previewPagerText: { ...typography.caption, color: colors.inkSoft, minWidth: 32, textAlign: 'center', fontVariant: ['tabular-nums'] },
  previewClose: {
    width: touchSize, height: touchSize, borderRadius: radius.control, borderCurve: 'continuous',
    alignItems: 'center', justifyContent: 'center',
  },
  previewCollapse: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    // 2026-12-17 AI 테스터(현식): 32pt 로 손가락 목표보다 작았다. 높이만 44pt 로 올린다.
    paddingHorizontal: spacing.sm, height: 44, borderRadius: radius.control, borderCurve: 'continuous',
    backgroundColor: colors.surfaceMuted,
  },
  previewCollapseText: { ...typography.caption, color: colors.inkSoft },
  previewBody: { flex: 1, minWidth: 0, gap: 4 },
  previewHeadlineButton: { minHeight: touchSize, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  previewNameRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  previewName: { ...typography.heading, flexShrink: 1, color: colors.ink },
  previewMeta: { ...typography.body, fontSize: 13, lineHeight: 20, color: colors.inkSoft },
  previewError: { ...typography.small, color: colors.danger },
  symbolActions: { flexDirection: 'row', gap: spacing.sm },
  symbolAction: { flex: 1, minWidth: 0 },
  previewButton: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: spacing.xs, minHeight: 48, borderRadius: radius.control, borderCurve: 'continuous', backgroundColor: colors.primary,
  },
  previewButtonText: { ...typography.heading, color: colors.onPrimary },
  previewButtonFlex: { flex: 1 },
  /** 버튼 폭은 바깥 Pressable 이 정한다(PressableScale 의 style 은 안쪽 View 로 간다). */
  previewButtonSlot: { flex: 1 },
  previewFooterRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  stampButton: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    minHeight: 48, borderRadius: radius.control, borderCurve: 'continuous', backgroundColor: colors.accentSoft,
  },
  stampButtonOn: { backgroundColor: colors.accentDark },
  stampButtonText: { ...typography.heading, color: colors.accentDark },
  stampButtonTextOn: { color: colors.onPrimary },
  /** '같이 가자'(1탭 공유): 도장·길찾기 옆에서 무겁지 않게 흰 바탕 + 헤어라인. */
  togetherButton: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    minHeight: 48, borderRadius: radius.control, borderCurve: 'continuous', backgroundColor: colors.card,
    borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line,
  },
  togetherButtonText: { ...typography.heading, color: colors.ink },
  visitNotice: { ...typography.caption, color: colors.inkSoft, fontFamily: fontFamily.regular, textAlign: 'center' },
  previewDetails: { paddingTop: spacing.xs, gap: spacing.sm },
  previewDetailRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: touchSize, paddingVertical: spacing.xs },
  previewMenus: { gap: spacing.sm, padding: spacing.md, borderRadius: radius.control, borderCurve: 'continuous', backgroundColor: colors.surfaceMuted },
  previewMenuRow: { flexDirection: 'row', alignItems: 'baseline', gap: spacing.md },
  previewSectionTitle: { ...typography.heading, color: colors.ink },
  previewDetailLabel: { ...typography.body, color: colors.ink, flex: 1 },
  previewMenuPrice: { ...typography.body, color: colors.inkSoft, flexShrink: 0 },
  // 검색 결과 '모두 보기'(#3).
  moreMatches: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4,
    paddingVertical: spacing.sm, minHeight: touchSize,
  },
  moreMatchesText: { ...typography.small, color: colors.accentDark, fontFamily: fontFamily.bold },
  // 오프라인 캐시를 그려 두고 서버와 맞추는 중(#1).
  syncNote: { ...typography.caption, color: colors.inkSoft, textAlign: 'center', paddingBottom: spacing.xs },
  // 지도 위 오류 안내 자리(상단 검색·칩 아래).
  errorFloat: { position: 'absolute', left: spacing.md, right: spacing.md, zIndex: 6 },
  // 여러 곳 한 번에(#11): 고른 줄은 옅은 앰버로 표시.
  savedRowPicked: { backgroundColor: colors.peanutSoft },
  // 2주 넘게 안 간 곳(#51) 카드.
  smartCard: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
    padding: spacing.md, borderRadius: radius.card, borderCurve: 'continuous', backgroundColor: colors.surfaceMuted,
  },
  smartText: { flex: 1, minWidth: 0, gap: 2 },
  smartTitle: { ...typography.heading, color: colors.ink, fontFamily: fontFamily.bold },
  smartAction: { minHeight: 36, justifyContent: 'center', paddingHorizontal: spacing.sm, borderRadius: radius.control, borderCurve: 'continuous', backgroundColor: colors.surface },
  smartActionText: { ...typography.caption, color: colors.accentDark, fontFamily: fontFamily.bold },
  smartClose: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center' },
});
