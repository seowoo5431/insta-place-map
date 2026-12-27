import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, BackHandler, Modal, Platform, StyleSheet, View } from 'react-native';
import * as Linking from 'expo-linking';
import { useFonts } from 'expo-font';
import { StatusBar } from 'expo-status-bar';
import { ShareIntentProvider } from 'expo-share-intent';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Camera } from '@mj-studio/react-native-naver-map';

import { api } from './src/api';
import { toUserMessage } from './src/api/client';
import type { AiQuota, MeResponse, Place, PublicAuthConfig } from './src/api/types';
import { AdBannerSlot } from './src/components/AdBannerSlot';
import { AppErrorBoundary } from './src/components/AppErrorBoundary';
import { CrashOverlayHost } from './src/components/CrashOverlayHost';
import { AppText as Text } from './src/components/AppText';
import { EdgeSwipeBack } from './src/components/EdgeSwipeBack';
import { AdFreeSheet } from './src/components/AdFreeSheet';
import { AiQuotaSheet } from './src/components/AiQuotaSheet';
import { OnboardingGuide } from './src/components/OnboardingGuide';
import { PasteLinkSheet } from './src/components/PasteLinkSheet';
import { PlaceFolderSheet } from './src/components/PlaceFolderSheet';
import { PressableScale } from './src/components/PressableScale';
import { TabIconBounce } from './src/components/TabIconBounce';
import { ScreenEnter } from './src/components/ScreenEnter';
import { SplashIntro } from './src/components/splash/SplashIntro';
import type { LoginIntroPhase } from './src/screens/LoginScreen';
import { useMeta } from './src/hooks/useMeta';
import { usePlaces } from './src/hooks/usePlaces';
import { useShareReceiver } from './src/hooks/useShareReceiver';
import { readAcceptedBanner, writeAcceptedBanner } from './src/services/shareDefaults';
import { AccountScreen } from './src/screens/AccountScreen';
import { AnalysisInboxScreen } from './src/screens/AnalysisInboxScreen';
import { FoldersScreen } from './src/screens/FoldersScreen';
import { SharedFolderScreen } from './src/screens/SharedFolderScreen';
import { HomeScreen } from './src/screens/HomeScreen';
import { LoginScreen } from './src/screens/LoginScreen';
import { PlaceDetailScreen } from './src/screens/PlaceDetailScreen';
import { RouteScreen } from './src/screens/RouteScreen';
import { PartyListScreen } from './src/screens/PartyListScreen';
import { PartyRoomScreen } from './src/screens/PartyRoomScreen';
import { Snackbar, type SnackbarTone } from './src/components/Snackbar';
import { AppDialog, AppDialogLayer } from './src/components/AppDialog';
import { useHostToast, useModalOverlayOpen } from './src/hooks/useOverlayHost';
import { dismissToast, showToast } from './src/services/appFeedback';
import { identify as identifyAnalytics, track } from './src/services/analytics';
import { hydrateVenueInfo } from './src/services/venueInfoCache';
import { readViewState, writeViewState, type SavedViewState } from './src/services/viewState';
import { DELETE_UNDO_MS, deleteRestoredNotice, deletedNotice } from './src/utils/userCopy';
import { ShareConfirmScreen } from './src/screens/ShareConfirmScreen';
import { ShareMapScreen } from './src/screens/ShareMapScreen';
import { SharedMapScreen } from './src/screens/SharedMapScreen';
import { SharedPlaceScreen } from './src/screens/SharedPlaceScreen';
import { radius, shadow, spacing, typography, fontFamily } from './src/theme';
import type { ThemeColors } from './src/theme/dark';
import { ThemeProvider, useTheme } from './src/hooks/useTheme';
import { MotionSettingsProvider } from './src/hooks/useMotionSettings';
import { ADMOB_ENABLED, AD_FREE_SALE_ENABLED, AUTH_REDIRECT_URIS, GOOGLE_CLIENT_ID, KAKAO_CLIENT_ID, NAVER_CLIENT_ID } from './src/config';
import { AD_FREE_PRICE_LABEL, AD_FREE_PRODUCT_ID, isStorePurchaseAvailable, purchaseProviderForPlatform, requestAdFreePurchase } from './src/services/monetization';
import { canSellAdFree, showsAdFreeUpsell, type AdFreeSaleState } from './src/services/adFreeSale';
import { watchRewardedForQuota } from './src/services/aiQuota';
import { initializeAds, isAdsAvailable, showRewardedAd } from './src/services/adsNative';
import { clearPendingAdFreePurchase, finalizeAdFreePurchase, initializeIap, reconcilePendingAdFreePurchase, restoreAdFreeReceipt, setAdFreeAccountTokenSource, setLateAdFreePurchaseHandler, warmAdFreeAccountToken } from './src/services/iap';
import { parseCollectionDeepLink, parseFolderDeepLink, parseInviteDeepLink, parsePartyDeepLink, parsePlaceDeepLink, parseSharedPlaceDeepLink } from './src/utils/deepLink';
import { receiptCleanupKey, rememberLinkedReceipts, linkedReceipts, forgetLinkedReceipt } from './src/services/linkedReceipts';
import { peekPendingShares, removePendingShares, type PendingShare } from './src/services/shareQueue';
import { clearShareFoldersCache, syncShareFoldersCache } from './src/services/shareFoldersCache';
import { canRetryReceipt, itemsWithFolder, itemsWithoutFolder, partitionUploadingShares, resolvePendingFolder, splitPendingShares } from './src/services/pendingShareQueue';
import { clearPlaceCache } from './src/services/placeCache';
import { parseSharedIntent } from './src/utils/shareInput';
import { confirmQueuedAction } from './src/utils/confirmAction';
import { authSessionStorageKey, clearIosShareCredential, createAuthStorage, type AuthStorage, type StoredSession } from './src/services/authStorage';
import {
  deleteAccount,
  deletionMessage,
  linkMessage,
  linkWithApple,
  linkWithGoogle,
  linkWithKakao,
  linkWithNaver,
  resumeSocialSignIn,
  signInWithApple,
  signInWithGoogle,
  signInWithGuest,
  signInWithKakao,
  signInWithNaver,
  signOut,
  type GuestLinkResult,
} from './src/services/authActions';
import { createExpoAppleSignIn, createGoogleOAuthSignIn, createOAuthSignIn } from './src/services/authProviders';
import { restoreSession } from './src/services/session';
import { createPendingOAuthStore } from './src/services/pendingOAuth';
import { parseAuthRedirect } from './src/services/oauthRedirect';
import { hasSeenOnboarding, markOnboardingSeen } from './src/services/onboarding';
import { platformForAttribution, rememberAttributionRef, reportFirstOpen } from './src/services/attribution';
import { getViewerKey } from './src/services/viewerKey';
import { hasUnreadAnalysisResult } from './src/services/analysisQueue';
import { preventNativeSplashAutoHide } from './src/services/splashScreen';
import { clearPhotoCaches } from './src/services/imageCache';
import { runLegacyCleanupOnce } from './src/services/legacyCleanupNative';

// 네이티브 스플래시(흰 바탕 #FFFFFF, 그림 없음)를 JS 첫 화면(SplashIntro)이 그려질 때까지 붙잡아 둔다.
preventNativeSplashAutoHide();

type Tab = 'home' | 'saved';

/** 홈이 `onFiltersChange`로 돌려주는 마지막 화면 상태(기기에 저장). */
type HomeFilters = {
  status: SavedViewState['status'];
  category: SavedViewState['category'];
  tag: string | null;
  sort: SavedViewState['sort'];
};

/** 앱 시작 → 세션 복원 → (로그인 화면 | 탭 화면) (issue #4). */
type AuthState =
  | { status: 'booting' }
  | { status: 'anonymous' }
  | { status: 'signedIn'; session: StoredSession };

function Root() {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [auth, setAuth] = useState<AuthState>({ status: 'booting' });
  // 첫 화면 인트로(브랜드 스플래시)가 끝났는가. 끝나면 화면에서 벗긴다.
  const [introDone, setIntroDone] = useState(false);
  // 인트로와 로그인 화면의 이음새(playing → revealing → landed).
  const [introPhase, setIntroPhase] = useState<LoginIntroPhase>('playing');
  const startupCurrent = useRef(true);
  const sessionOwner = auth.status === 'signedIn' ? auth.session.user.id : null;
  const { meta } = useMeta(api, sessionOwner);
  const [publicAuth, setPublicAuth] = useState<PublicAuthConfig | null>(null);
  const isAnonymous = auth.status === 'anonymous';
  // 사진·메뉴·영업시간 캐시를 기기 저장소에서 메모리로 한 번 올린다(2026-12-13).
  // 앱을 껐다 켜도 첫 핀부터 사진·메뉴가 네트워크 응답 전에 바로 뜬다.
  useEffect(() => {
    void hydrateVenueInfo();
  }, []);
  // 첫 실행 어트리뷰션(D, 2026-12-18): 공유 링크의 ref(또는 기본 ref)를 설치당 한 번 서버에 알린다.
  // 서버에는 (ref, 플랫폼, 날짜) 횟수만 쌓이고 계정·기기 id는 남지 않는다.
  useEffect(() => {
    void (async () => {
      try {
        await rememberAttributionRef(await Linking.getInitialURL());
      } catch {
        // 초기 링크를 못 읽어도 기본 ref로 보고한다.
      }
      await reportFirstOpen(api, { platform: platformForAttribution(Platform.OS) });
    })();
  }, []);
  useEffect(() => {
    if (!isAnonymous) return;
    const controller = new AbortController();
    void api.getPublicAuthConfig({ signal: controller.signal }).then((settings) => {
      if (!controller.signal.aborted) setPublicAuth(settings);
    }).catch(() => undefined);
    return () => controller.abort();
  }, [isAnonymous]);
  const [tab, setTab] = useState<Tab>('home');
  const [savedTabVisited, setSavedTabVisited] = useState(false);
  // 마지막 화면 상태 복원(#16): 탭·카메라·필터. 계정이 정해지면 한 번 읽는다.
  const [initialFilters, setInitialFilters] = useState<SavedViewState | null>(null);
  const filtersRef = useRef<{ status: SavedViewState['status']; category: SavedViewState['category']; tag: string | null; sort: SavedViewState['sort'] } | null>(null);
  const viewRestored = useRef<string | null>(null);
  const [revision, setRevision] = useState(0);
  const basePlaces = usePlaces(api, { tag: null, status: null, category: null, q: '' }, revision, Boolean(sessionOwner), sessionOwner);
  // 2026-12-08: 저장·삭제마다 `/api/meta`를 통째로 다시 받지 않는다. meta 는 태그·카테고리·
  // 상태 목록처럼 하루 단위로만 바뀌고, 장소 수는 홈이 목록에서 바로 계산한다(아래 total).
  // 예전에는 저장할 때마다 목록·사진·폴더 다음에 meta(원격 DB 접속 2회)까지 연달아 불렀다.
  const [deletedPlaceIds, setDeletedPlaceIds] = useState<ReadonlySet<string>>(() => new Set());
  const [selected, setSelected] = useState<Place | null>(null);
  const [mapFocusId, setMapFocusId] = useState<string | null>(null);
  const [mapFocusPlace, setMapFocusPlace] = useState<Place | null>(null);
  const mapCamera = useRef<Camera | undefined>(undefined);
  const [mapFolderId, setMapFolderId] = useState<string | null>(null);
  const [savedFolderId, setSavedFolderId] = useState<string | null>(null);
  const [savedFolderOpen, setSavedFolderOpen] = useState(false);
  const [analysisInboxOpen, setAnalysisInboxOpen] = useState(false);
  const activeReviewRef = useRef<string | null>(null);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [addSearchQuery, setAddSearchQuery] = useState<string | null>(null);
  // 직접 붙여넣기 입력 비우기 신호: 저장이 끝났을 때만 올린다(추출 실패·닫기로는 비우지 않는다).
  const [pasteClearSignal, setPasteClearSignal] = useState(0);
  const [shareMapOpen, setShareMapOpen] = useState(false);
  // 계정 시트를 닫은 **뒤에** 광고 제거 시트를 연다(iOS 에서 Modal 을 같은 프레임에
  // 갈아끼우면 빈 모달 창이 남아 터치를 삼키는 문제).
  const [afterSettings, setAfterSettings] = useState<"adFree" | "guide" | "link" | null>(null);
  // 게스트가 로그인해 저장한 장소를 이어가는 화면(설정 → 계정 이어가기).
  const [linkLoginOpen, setLinkLoginOpen] = useState(false);
  // 공유 지도에서 비로그인 열람자를 구분하는 기기 키.
  const [viewerKey, setViewerKey] = useState<string | null>(null);
  // 한 줄 안내(스낵바): 성공·실패·되돌리기(#39). 시스템 알림창 대신 앱 톤으로.
  // 안내는 `services/appFeedback` 한 곳에 두고, 루트 스낵바와 모달 안 레이어가 같은 것을 본다
  // (모달이 떠 있으면 루트에 그린 스낵바는 모달 창 뒤로 가려진다, 2026-12-15).
  const snackbar = useHostToast();
  const modalOverlayOpen = useModalOverlayOpen();
  const [foldersOpen, setFoldersOpen] = useState(false);
  /** 폴더 화면을 열 때 '만들기 폼부터' 인지(2026-12-18 AI 테스터 소라). */
  const [foldersStartCreating, setFoldersStartCreating] = useState(false);
  // 동선(2026-12-15): 지도·폴더에서 넘긴 장소들로 짜는 화면. 탭 위를 덮는 전체 화면이다.
  const [routeOpen, setRouteOpen] = useState<{ title: string; places: Place[] } | null>(null);
  // 파티(2026-12-14): 목록 → 방. 딥링크(pinmap://party/{code})로 오면 방부터 열고 뒤로 가면 목록.
  const [partyListOpen, setPartyListOpen] = useState(false);
  const [partyCode, setPartyCode] = useState<string | null>(null);
  // 나가기·담기·투표 뒤 목록 카드의 명수·곳 수를 다시 읽게 하는 신호.
  const [partyRefresh, setPartyRefresh] = useState(0);
  const [folderPlace, setFolderPlace] = useState<Place | null>(null);
  const [sharedFolderCode, setSharedFolderCode] = useState<string | null>(null);
  const [sharedSlug, setSharedSlug] = useState<string | null>(null);
  // 공유된 장소 하나(pinmap://p/{slug}) — 링크로 들어온 사람에게 그 장소만 보여 준다.
  const [sharedPlaceSlug, setSharedPlaceSlug] = useState<string | null>(null);
  // 광고 제거(issue #13): 로그인 계정의 `ad_free`를 읽고, 구매가 끝나면 슬롯이 즉시 사라진다.
  const [adFree, setAdFree] = useState(false);
  // AdMob 초기화가 실제로 끝났는지. 끝나기 전에는 배너·보상형 광고를 요청하지 않는다.
  const [adsReady, setAdsReady] = useState(false);
  const [adFreeOpen, setAdFreeOpen] = useState(false);
  // AI 분석 무료 한도(수익화): 한도를 다 쓰면 광고(+)·광고 제거(무제한)를 고르는 시트를 띄운다.
  const [quota, setQuota] = useState<AiQuota | null>(null);
  const [quotaSheetOpen, setQuotaSheetOpen] = useState(false);
  const [quotaRewarding, setQuotaRewarding] = useState(false);
  const [quotaMessage, setQuotaMessage] = useState<string | null>(null);
  const quotaHandledRef = useRef<string | null>(null);
  // 공유 확장이 오프라인·로그아웃 때 보관한 링크를 로그인 상태에서 이어서 보낸다(2차 점검 F3).
  // 동시에 두 번 돌지 않게 진행 중인 드레인을 기억한다(3차 점검 #3).
  const retryPendingDrain = useRef(false);
  const pendingDrain = useRef<Promise<number | void> | null>(null);
  // 백그라운드 전송 중이라 미뤄 둔 접수가 있을 때 결과 반영 뒤 다시 확인하려고 쓴다(2026-12-19).
  const drainPendingSharesRef = useRef<() => void>(() => undefined);
  // 스토어 결제 어댑터(광고 제거)가 준비됐는지. Expo Go·웹에서는 끝까지 false.
  const [iapReady, setIapReady] = useState(isStorePurchaseAvailable());
  // ── '광고 제거(4,900원)' 판매 노출 (2026-12-14 무료 출시) ─────────────────
  // 빌드 스위치가 꺼져 있거나(무료 출시 빌드), 스토어가 상품을 돌려주지 않으면(미승인·비활성)
  // 구매 버튼·가격 안내를 **화면에 그리지 않는다**. App Store 는 작동하지 않는 구매 버튼을
  // 리젝 사유로 잡는다. 켜는 법: 사업자등록·유료 계약·상품 승인 뒤 `PINMAP_AD_FREE_SALE=on`.
  const adFreeSale: AdFreeSaleState = {
    enabled: AD_FREE_SALE_ENABLED,
    storeReady: iapReady || isStorePurchaseAvailable(),
    adFree,
  };
  const adFreeCanSell = canSellAdFree(adFreeSale);
  const adFreeUpsell = showsAdFreeUpsell(adFreeSale);
  // 계정(issue #4): 로그인 세션·계정 시트·로그인 화면 안내.
  const [accountOpen, setAccountOpen] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  // 첫 사용 안내는 인증이 끝난 뒤에만 열린다.
  const [guideOpen, setGuideOpen] = useState(false);
  // 사용 방법이 '처음 한 번' 안내로 자동으로 열린 것인지(설정에서 다시 연 것은 온보딩이 아니다).
  const guideOnboarding = useRef(false);
  const guideAccount = auth.status === 'signedIn' && auth.session.user.provider !== 'guest' ? sessionOwner : null;
  const openSharedFolder = useCallback((code: string) => {
    setFoldersOpen(false);
    setSharedSlug(null);
    setSelected(null);
    setShareMapOpen(false);
    setPasteOpen(false);
    setSharedFolderCode(code);
  }, []);

  const openSharedPlace = useCallback((slug: string) => {
    setFoldersOpen(false);
    setSharedSlug(null);
    setSharedFolderCode(null);
    setSelected(null);
    setShareMapOpen(false);
    setPasteOpen(false);
    setSharedPlaceSlug(slug);
  }, []);

  // 로그인 화면을 보고 있는 동안에도 링크를 기억한다.
  const handleFolderLink = useCallback((url: string | null) => {
    const parsed = parseFolderDeepLink(url);
    if (!parsed) return false;
    openSharedFolder(parsed.code);
    return true;
  }, [openSharedFolder]);

  const focusAnalysis = useCallback(() => {
    setPasteOpen(false);
    setAccountOpen(false);
    setAfterSettings(null);
    setAdFreeOpen(false);
  }, []);
  const showSavedOnMap = useCallback((place: Place) => {
    if (!place.has_coords || place.lat == null || place.lng == null) {
      setSelected(place);
      return;
    }
    setSelected(null);
    setMapFocusPlace(place);
    setMapFocusId(place.id);
    setTab('home');
  }, []);
  const openSharedResultOnMap = useCallback((place: Place) => {
    setAnalysisInboxOpen(false);
    setShareMapOpen(false);
    setFoldersOpen(false);
    setFolderPlace(null);
    setSharedSlug(null);
    setSharedFolderCode(null);
    setGuideOpen(false);
    showSavedOnMap(place);
  }, [showSavedOnMap]);
  // 12차 S2: 확장의 "찾고 있어요" 배너는 기본 켜짐(#186). 설정에서 끄면 확장이 키체인 값으로 읽는다.
  const shareOwnerKey = auth.status === 'signedIn' ? auth.session.user.id : 'legacy';
  const [acceptedBanner, setAcceptedBanner] = useState(true);
  useEffect(() => {
    let active = true;
    void readAcceptedBanner(AsyncStorage, shareOwnerKey).then((value) => {
      if (active) setAcceptedBanner(value);
    });
    return () => { active = false; };
  }, [shareOwnerKey]);
  const toggleAcceptedBanner = useCallback((value: boolean) => {
    setAcceptedBanner(value);
    void writeAcceptedBanner(AsyncStorage, shareOwnerKey, value);
  }, [shareOwnerKey]);
  const share = useShareReceiver(api, handleFolderLink, {
    enabled: auth.status === 'signedIn',
    ownerKey: auth.status === 'signedIn' ? auth.session.user.id : null,
    acceptedBanner,
    onOpen: focusAnalysis,
    onOpenSaved: openSharedResultOnMap,
  });
  const autoSavedPlaces = share.jobs.filter((job) => job.status === 'saved' && job.result?.auto_save === 'created')
    .map((job) => job.savedPlaceId).join(',');
  useEffect(() => {
    if (autoSavedPlaces) setRevision((value) => value + 1);
  }, [autoSavedPlaces]);
  activeReviewRef.current = share.reviewId ?? null;
  const storage = useMemo<AuthStorage>(() => createAuthStorage({
    key: authSessionStorageKey(api.baseUrl),
    clearShareCredential: Platform.OS === 'ios' ? clearIosShareCredential : undefined,
  }), []);
  const pendingOAuth = useMemo(() => createPendingOAuthStore(), []);
  const apple = useMemo(() => createExpoAppleSignIn(), []);
  const kakaoId = KAKAO_CLIENT_ID ?? publicAuth?.client_ids.kakao ?? null;
  const naverId = NAVER_CLIENT_ID ?? publicAuth?.client_ids.naver ?? null;
  const googleId = GOOGLE_CLIENT_ID ?? publicAuth?.client_ids.google ?? null;
  // 카카오·네이버: 인가 URL → 시스템 브라우저 → `pinmap://auth/{provider}` 딥링크(새 네이티브 모듈 없음).
  const kakao = useMemo(
    () => createOAuthSignIn('kakao', { clientId: kakaoId, redirectUri: AUTH_REDIRECT_URIS.kakao, pendingStore: pendingOAuth }),
    [kakaoId, pendingOAuth],
  );
  const naver = useMemo(
    () => createOAuthSignIn('naver', { clientId: naverId, redirectUri: AUTH_REDIRECT_URIS.naver, pendingStore: pendingOAuth }),
    [naverId, pendingOAuth],
  );
  // Google 은 딥링크가 돌려준 idToken 을 그대로 서버(`/api/auth/google`)가 검증한다.
  const google = useMemo(
    () => createGoogleOAuthSignIn({ clientId: googleId, redirectUri: AUTH_REDIRECT_URIS.google, pendingStore: pendingOAuth }),
    [googleId, pendingOAuth],
  );

  // 예전 버전(2026-12-07 단순화 이전)에서 켜 둔 근처 감시·스마트 알림만 첫 실행에서 정리한다.
  // 지금 쓰는 분석 결과 알림·채널과 지도 '내 위치' 권한은 건드리지 않는다(services/legacyCleanup.ts).
  useEffect(() => {
    void runLegacyCleanupOnce();
  }, []);

  // 공유 핀 좋아요는 계정 없이도 구분해야 해서, 기기 키를 한 번만 만들어 둔다.
  useEffect(() => {
    let cancelled = false;
    void getViewerKey(AsyncStorage).then((key) => {
      if (!cancelled) setViewerKey(key);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  // 안드로이드 기기 뒤로가기: 전체화면(상세·공유·공유 지도)은 각 화면이
  // `useAndroidBack` 으로 스스로 닫는다. 여기서는 저장 탭에서 지도 탭으로만 돌리고,
  // 지도 탭에서는 기본 동작(앱 나가기)을 그대로 둔다.
  const tabRef = useRef<Tab>(tab);
  tabRef.current = tab;
  useEffect(() => {
    if (Platform.OS !== 'android') return undefined;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (tabRef.current === 'home') return false;
      setTab('home');
      return true;
    });
    return () => subscription.remove();
  }, []);

  const signedIn = auth.status === 'signedIn';
  const ownerId = auth.status === 'signedIn' ? auth.session.user.id : null;
  const sessionReady = auth.status !== 'booting';

  // iOS 공유 시트가 폴더 줄을 바로 그릴 수 있게 App Group(`folders.json`)에 폴더 목록을 동기화한다(2026-12-21).
  // 로그아웃하면 지운다 — 확장은 계정 id 가 다르면 캐시를 그리지 않는다.
  useEffect(() => {
    if (!ownerId) {
      void clearShareFoldersCache();
      return undefined;
    }
    let active = true;
    void api.listFolders()
      .then(({ items }) => {
        if (active) return syncShareFoldersCache(ownerId, items);
        return undefined;
      })
      .catch(() => undefined);
    return () => { active = false; };
  }, [api, ownerId, revision]);

  // 마지막으로 보던 탭·지도 위치·필터를 되살린다(#16). 계정이 바뀌면 그 계정의 상태만.
  useEffect(() => {
    if (!ownerId) {
      setInitialFilters(null);
      filtersRef.current = null;
      viewRestored.current = null;
      return undefined;
    }
    let active = true;
    void readViewState(AsyncStorage, api.baseUrl, ownerId).then((saved) => {
      if (!active) return;
      viewRestored.current = ownerId;
      if (!saved) return;
      setInitialFilters(saved);
      filtersRef.current = { status: saved.status, category: saved.category, tag: saved.tag, sort: saved.sort };
      if (saved.camera) mapCamera.current = saved.camera;
      // 이제 지도·폴더 두 탭만 있다(예전 저장본의 다른 탭은 지도로).
      setTab(saved.tab === 'saved' ? 'saved' : 'home');
      if (saved.tab === 'saved') setSavedTabVisited(true);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [ownerId]);

  // 바뀔 때마다 기기에 저장한다(카메라는 지도 화면이 onRememberCamera 로 계속 갱신).
  const persistViewState = useCallback((next?: Partial<SavedViewState>) => {
    if (!ownerId) return;
    // 복원이 끝나기 전의 기본값으로 저장본을 덮어쓰지 않는다.
    if (viewRestored.current !== ownerId) return;
    const filters = filtersRef.current;
    if (!filters) return;
    void writeViewState(AsyncStorage, api.baseUrl, ownerId, {
      tab: next?.tab ?? tabRef.current,
      camera: next?.camera ?? mapCamera.current ?? null,
      status: filters.status,
      category: filters.category,
      tag: filters.tag,
      sort: filters.sort,
    }).catch(() => undefined);
  }, [ownerId]);
  useEffect(() => { setFolderPlace(null); }, [ownerId]);

  // 앱 시작 시 키체인의 토큰을 복원하고 `GET /api/auth/me` 로 서버 기준 유효성을 확인한다.
  // Expo Go 등에서 키체인/네트워크가 지연되더라도 스플래시에 갇히지 않게 2.5초 제한을 둔다.
  useEffect(() => {
    let cancelled = false;
    let settled = false;
    startupCurrent.current = true;
    const finish = (next: AuthState, notice?: string | null) => {
      if (cancelled || settled) return;
      settled = true;
      setAuth(next);
      if (notice) setAuthNotice(notice);
    };
    const fallbackTimer = setTimeout(() => {
      if (!startupCurrent.current) return;
      startupCurrent.current = false;
      api.setAccessToken(null);
      finish({ status: 'anonymous' });
      // 세션 확인 자체가 8초에서 끊기므로(services/session.ts) 이 폴백은 그보다 여유를 둔다.
      // 2.5초였을 때는 서버가 조금만 느려도 저장된 로그인을 버리고 로그아웃 화면을 띄웠다.
    }, 10_000);
    void restoreSession(api, storage, {
      isCurrent: () => !cancelled && !settled && startupCurrent.current,
      // 저장본 토큰이 살아 있으면 서버 확인(0.5초)을 기다리지 않고 지도를 먼저 그린다.
      // 확인이 401로 끝나면 아래 `finish(anonymous)` 가 로그인 화면으로 바로잡는다.
      onStoredSession: (stored) => {
        if (cancelled || settled || !startupCurrent.current) return;
        api.setAccessToken(stored.access_token);
        setAdFree(Boolean(stored.user.ad_free));
        setAuth({ status: 'signedIn', session: stored });
      },
    })
      .then((result) => {
        clearTimeout(fallbackTimer);
        if (result.cancelled || cancelled || settled || !startupCurrent.current) return;
        if (result.status === 'authenticated' && result.session) {
          api.setAccessToken(result.session.access_token);
          setAdFree(Boolean(result.session.user.ad_free));
          finish({ status: 'signedIn', session: result.session }, result.message);
        } else {
          finish({ status: 'anonymous' }, result.message);
        }
      })
      .catch(() => {
        clearTimeout(fallbackTimer);
        finish({ status: 'anonymous' });
      });
    return () => {
      cancelled = true;
      startupCurrent.current = false;
      clearTimeout(fallbackTimer);
    };
  }, [storage]);

  // 계정마다 처음 한 번 안내한다. 게스트는 기존 첫 사용 기록을 읽는다.
  useEffect(() => {
    setGuideOpen(false);
    if (!sessionOwner) return;
    let cancelled = false;
    void hasSeenOnboarding(AsyncStorage, guideAccount).then((seen) => {
      if (!cancelled && !seen) {
        guideOnboarding.current = true;
        setGuideOpen(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [guideAccount, sessionOwner]);

  // 어느 요청이든 401(만료·삭제된 계정)이면 저장본을 지우고 로그인 화면으로 안전하게 넘긴다.
  useEffect(() => {
    api.setUnauthorizedHandler(() => {
      startupCurrent.current = false;
      const rejectedToken = api.getAccessToken();
      void storage.clear().finally(() => {
        if (api.getAccessToken() !== rejectedToken) return;
        api.setAccessToken(null);
        setAuth((current) => (current.status === 'signedIn' ? { status: 'anonymous' } : current));
        setAccountOpen(false);
        setSelected(null);
        setMapFocusId(null);
        setMapFocusPlace(null);
        mapCamera.current = undefined;
        setMapFolderId(null);
        setSavedFolderId(null);
        setSavedFolderOpen(false);
        setSavedTabVisited(false);
        setAnalysisInboxOpen(false);
        setPartyListOpen(false);
        setPartyCode(null);
        setAdFree(false);
        // 만료·삭제로 세션이 끊긴 경우에도 이전 계정의 사진이 캐시에 남지 않게 한다.
        void clearPhotoCaches();
      });
    });
    return () => api.setUnauthorizedHandler(null);
  }, [storage]);

  const handleApple = useCallback(async (): Promise<string | null> => {
    startupCurrent.current = false;
    api.setAccessToken(null);
    try {
      const session = await signInWithApple(api, storage, apple);
      if (!session) return null; // 사용자가 로그인 창을 닫음
      track('login_apple');
      setAuth({ status: 'signedIn', session });
      setAuthNotice(null);
      setAdFree(Boolean(session.user.ad_free));
      setRevision((value) => value + 1);
      return null;
    } catch (error) {
      return toUserMessage(error);
    }
  }, [api, apple, storage]);

  const handleKakao = useCallback(async (): Promise<string | null> => {
    startupCurrent.current = false;
    api.setAccessToken(null);
    try {
      const session = await signInWithKakao(api, storage, kakao);
      if (!session) return null; // 사용자가 로그인 창을 닫음
      track('login_kakao');
      setAuth({ status: 'signedIn', session });
      setAuthNotice(null);
      setAdFree(Boolean(session.user.ad_free));
      setRevision((value) => value + 1);
      return null;
    } catch (error) {
      return toUserMessage(error);
    }
  }, [api, kakao, storage]);

  const handleNaver = useCallback(async (): Promise<string | null> => {
    startupCurrent.current = false;
    api.setAccessToken(null);
    try {
      const session = await signInWithNaver(api, storage, naver);
      if (!session) return null;
      track('login_naver');
      setAuth({ status: 'signedIn', session });
      setAuthNotice(null);
      setAdFree(Boolean(session.user.ad_free));
      setRevision((value) => value + 1);
      return null;
    } catch (error) {
      return toUserMessage(error);
    }
  }, [api, naver, storage]);

  const handleGoogle = useCallback(async (): Promise<string | null> => {
    startupCurrent.current = false;
    api.setAccessToken(null);
    try {
      const session = await signInWithGoogle(api, storage, google);
      if (!session) return null;
      track('login_google');
      setAuth({ status: 'signedIn', session });
      setAuthNotice(null);
      setAdFree(Boolean(session.user.ad_free));
      setRevision((value) => value + 1);
      return null;
    } catch (error) {
      return toUserMessage(error);
    }
  }, [api, google, storage]);

  const handleGuest = useCallback(async (): Promise<string | null> => {
    startupCurrent.current = false;
    api.setAccessToken(null);
    try {
      const session = await signInWithGuest(api, storage);
      track('login_guest');
      setAuth({ status: 'signedIn', session });
      setAuthNotice(null);
      setAdFree(Boolean(session.user.ad_free));
      setRevision((value) => value + 1);
      return null;
    } catch (error) {
      return toUserMessage(error);
    }
  }, [api, storage]);

  // 로그인한 사람은 계정 id 로, 로그아웃하면 임의의 설치 id 로 분석을 이어 센다.
  // (이름·이메일은 보내지 않는다 — services/analytics.ts 참고.)
  useEffect(() => {
    identifyAnalytics(auth.status === 'signedIn' ? auth.session.user.id : null);
  }, [auth]);

  const resetToAnonymous = useCallback((notice: string | null) => {
    startupCurrent.current = false;
    const owner = auth.status === 'signedIn' ? auth.session.user.id : null;
    // 공유 기기에서 이전 사용자의 장소 이름 알림·캐시가 남지 않게 지운다(2차 점검 F7).
    if (owner) void clearPlaceCache(AsyncStorage, api.baseUrl, owner);
    setAccountOpen(false);
    setLinkLoginOpen(false);
    setAdFree(false);
    setSelected(null);
    setMapFocusId(null);
    setMapFocusPlace(null);
    mapCamera.current = undefined;
    setMapFolderId(null);
    setSavedFolderId(null);
    setSavedFolderOpen(false);
    setSavedTabVisited(false);
    setAnalysisInboxOpen(false);
    setPasteOpen(false);
    setShareMapOpen(false);
    setSharedSlug(null);
    setSharedFolderCode(null);
    setFoldersOpen(false);
    setPartyListOpen(false);
    setPartyCode(null);
    setRouteOpen(null);
    setTab('home');
    setAuthNotice(notice);
    setAuth({ status: 'anonymous' });
    // 내 사진·공유 사진은 기기 캐시에 남기지 않는다 — 다음 계정으로 넘어가기 전에 지운다.
    void clearPhotoCaches();
  }, []);

  const handleSignOut = useCallback(async () => {
    await signOut(api, storage);
    resetToAnonymous(null);
  }, [api, resetToAnonymous, storage]);

  const handleDeleteAccount = useCallback(async (): Promise<string | null> => {
    try {
      const result = await deleteAccount(api, storage);
      resetToAnonymous(deletionMessage(result));
      return null;
    } catch (error) {
      return toUserMessage(error);
    }
  }, [api, resetToAnonymous, storage]);

  // 계정 화면이 서버에서 읽은 최신 계정 정보로 광고 제거 표시를 맞춘다.
  const handleUserLoaded = useCallback((me: MeResponse) => {
    setAdFree(Boolean(me.user.ad_free));
  }, []);

  // 오늘 AI 분석 한도를 서버에서 다시 읽는다(없으면 기존 값 유지).
  const refreshQuota = useCallback(async () => {
    try {
      const response = await api.getAiQuota();
      setQuota(response.quota);
    } catch {
      // 오프라인·401은 기존 화면 그대로 둔다.
    }
  }, [api]);

  // 공유 확장이 보관한 링크를 로그인 상태에서 이어서 담는다(2차 점검 F3).
  // 3차 점검 #3: 업로드에 **성공한 항목만** 큐에서 지우고, 실패한 항목은 다음 기회에 다시 보낸다.
  // 4차 점검: 계정을 섞지 않는다 — 내 계정 항목만 자동 전송하고, 다른 계정 것은 그대로 두며,
  // 로그인 전·예전 항목은 사용자에게 한 번 확인한 뒤 보낸다.
  const legacySharesAsked = useRef(false);

  /** 큐의 한 항목을 보내고, 성공하면 큐에서 지운다. 반환값은 성공 여부. */
  const sendPendingShare = useCallback(async (item: PendingShare, folderId: string | null): Promise<boolean> => {
    // Folder prompts and old drains can outlive the authorizing session.
    if (auth.status !== 'signedIn' || api.getAccessToken() !== auth.session.access_token) return false;
    try {
      const cleanupKey = receiptCleanupKey(api.baseUrl, item, auth.session.user.id);
      const cleanupOnly = (await AsyncStorage.getItem(cleanupKey)) === '1';
      const latest = await peekPendingShares();
      if (api.getAccessToken() !== auth.session.access_token || !canRetryReceipt(item, latest)) return false;
      if (!cleanupOnly) {
        const response = await api.startPlaceAnalysis({
          url: item.url,
          text: item.text || null,
          idempotency_key: item.idempotency_key,
          folder_id: folderId,
          // 공유 시트의 '새 폴더 만들기'로 적은 이름(2026-12-21). 폴더를 골랐으면 보내지 않는다.
          new_folder_name: folderId ? null : (item.new_folder_name ?? null),
          // Match the share extension's strict save rules on retry.
          source: 'ios_share',
        });
        // 접수 성공(응답 job id)을 확인한 뒤에만, 그 계정·그 접수(receipt UUID)와 맞는 항목만 지운다(2026-12-19).
        if (!response?.job?.id) return false;
      }
      const removed = await removePendingShares([{ idempotency_key: item.idempotency_key, account_id: item.account_id ?? null }]);
      if (removed && cleanupOnly) {
        await AsyncStorage.removeItem(cleanupKey).catch(() => {});
      } else if (!removed && !cleanupOnly && canRetryReceipt(item, await peekPendingShares())) {
        // 서버에서 접수한 항목은 다음 복귀 때 파일 정리만 다시 시도한다.
        await AsyncStorage.setItem(cleanupKey, '1').catch(() => {});
      }
      if (removed && item.account_id && item.account_id !== auth.session.user.id) {
        await forgetLinkedReceipt(AsyncStorage, api.baseUrl, item).catch(() => {});
      }
      return true;
    } catch {
      // 오프라인·서버 오류·토큰 만료: 큐에 그대로 두고 다음(앱 복귀·다음 실행)에 다시 보낸다.
      return false;
    }
  }, [api, auth]);

  /** 저장해 둔 폴더가 사라졌을 때: 링크를 버리지 않고 '폴더 없이 담기'를 물은 뒤 보낸다. */
  const askSendWithoutFolder = useCallback(async (item: PendingShare) => {
    const accepted = await confirmQueuedAction({
      title: '폴더를 찾을 수 없어요',
      message: '공유할 때 고른 폴더가 없어졌어요. 폴더 없이 담고, 저장할 때 폴더를 다시 고를 수 있어요.',
      confirmLabel: '폴더 없이 담기',
      cancelLabel: '나중에',
      destructive: false,
    });
    if (accepted) await sendPendingShare(item, null);
  }, [sendPendingShare]);

  /**
   * 공유 큐 항목을 서버로 보낸다.
   *
   * - 폴더를 고르지 않은 링크는 **폴더 목록 조회를 기다리지 않고 바로** 보낸다.
   *   (공유가 끊긴 뒤 앱을 열었을 때, 폴더 목록이 늦거나 실패해도 분석 재시도가 늦지 않게)
   * - 폴더 목록 조회가 실패하면(`null`) "폴더가 없어졌어요"라고 단정하지 않고 공유할 때
   *   고른 폴더를 그대로 유지해 보낸다(서버가 폴더를 못 찾으면 폴더 없이 담는다).
   * - 목록을 읽었는데 그 폴더만 진짜 사라졌으면 지금처럼 폴더 없이 담을지 물어본다.
   */
  const sendQueuedShares = useCallback(async (items: PendingShare[]) => {
    for (const item of itemsWithoutFolder(items)) await sendPendingShare(item, null);
    const needFolder = itemsWithFolder(items);
    if (needFolder.length === 0) return;
    const folderIds = await api.listFolders()
      .then((response) => new Set(response.items.map((folder) => folder.id)))
      .catch(() => null);
    for (const item of needFolder) {
      if (auth.status !== 'signedIn' || api.getAccessToken() !== auth.session.access_token) return;
      const resolved = resolvePendingFolder(item, folderIds);
      if (resolved.missing) {
        await askSendWithoutFolder(item);
        continue;
      }
      await sendPendingShare(item, resolved.folderId);
    }
  }, [api, auth, askSendWithoutFolder, sendPendingShare]);

  /** 서버가 연결한 게스트의 기존 접수만 기억한다. 실제 전송은 로그인 후 공통 큐에서 한다. */
  const finishLink = useCallback(
    async (result: GuestLinkResult) => {
      const guestId = auth.status === 'signedIn' && auth.session.user.provider === 'guest'
        ? auth.session.user.id : null;
      let linkPending = false;
      if (guestId) {
        try {
          await rememberLinkedReceipts(AsyncStorage, api.baseUrl, await peekPendingShares(), guestId, result.session.user.id);
        } catch {
          linkPending = true;
        }
      }
      if (api.getAccessToken() !== result.session.access_token) return;
      startupCurrent.current = false;
      setAuth({ status: 'signedIn', session: result.session });
      setAuthNotice(null);
      setAdFree(Boolean(result.session.user.ad_free));
      setRevision((value) => value + 1);
      setLinkLoginOpen(false);
      setAccountOpen(false);
      // 성공 안내는 시스템 알림창 대신 한 줄 스낵바로(A-3).
      if (linkPending) {
        showToast('계정을 연결했지만 일부 공유 항목은 다시 확인해 주세요.', { tone: 'error' });
      } else {
        showToast(linkMessage(result.linked), { tone: 'success' });
      }
    },
    [api, auth],
  );

  const handleLinkApple = useCallback(async (): Promise<string | null> => {
    try {
      const result = await linkWithApple(api, storage, apple);
      if (result) await finishLink(result);
      return null;
    } catch (error) {
      return toUserMessage(error);
    }
  }, [api, apple, finishLink, storage]);

  const handleLinkGoogle = useCallback(async (): Promise<string | null> => {
    try {
      const result = await linkWithGoogle(api, storage, google);
      if (result) await finishLink(result);
      return null;
    } catch (error) {
      return toUserMessage(error);
    }
  }, [api, finishLink, google, storage]);

  const handleLinkKakao = useCallback(async (): Promise<string | null> => {
    try {
      const result = await linkWithKakao(api, storage, kakao);
      if (result) await finishLink(result);
      return null;
    } catch (error) {
      return toUserMessage(error);
    }
  }, [api, finishLink, kakao, storage]);

  const handleLinkNaver = useCallback(async (): Promise<string | null> => {
    try {
      const result = await linkWithNaver(api, storage, naver);
      if (result) await finishLink(result);
      return null;
    } catch (error) {
      return toUserMessage(error);
    }
  }, [api, finishLink, naver, storage]);

  /** 로그인 전(계정 정보 없는) 공유: 자동으로 보내지 않고 한 번 물어본다. */
  const askImportLegacyShares = useCallback(async (items: PendingShare[]) => {
    if (items.length === 0) return;
    const accepted = await confirmQueuedAction({
      title: `로그인 전에 공유한 링크가 ${items.length}개 있어요`,
      message: '지금 계정으로 이어서 담을까요? 다른 계정에서 공유한 링크는 건드리지 않아요.',
      confirmLabel: '이 계정으로 담기',
      cancelLabel: '그냥 두기',
      destructive: false,
    });
    if (!accepted) return;
    for (const item of items) await sendPendingShare(item, item.collection_id ?? null);
  }, [sendPendingShare]);

  const drainPendingShares = useCallback(() => {
    if (auth.status !== 'signedIn') return;
    if (pendingDrain.current) {
      retryPendingDrain.current = true;
      return;
    } // 진행 중이면 겹쳐 돌지 않는다(중복 전송 방지).
    const accountId = auth.session.user.id;
    pendingDrain.current = (async () => {
      const queued = await peekPendingShares();
      if (queued.length === 0) return 0;
      const { mine, legacy, others } = splitPendingShares(queued, accountId);
      mine.push(...await linkedReceipts(AsyncStorage, api.baseUrl, others, accountId));
      if (api.getAccessToken() !== auth.session.access_token) return 0;
      // 2026-12-19: 확장이 백그라운드 URLSession 으로 보내는 중인 접수는 곧바로 다시 보내지 않는다
      // (완료 200/202+job_id → 큐에서 제거되거나, 실패 → failed 상태가 되면 그때 보낸다).
      const { ready, inFlight } = partitionUploadingShares(mine);
      // 폴더를 고르지 않은 링크는 폴더 목록을 기다리지 않고 바로 분석을 다시 시작한다.
      await sendQueuedShares(ready);
      if (api.getAccessToken() !== auth.session.access_token) return 0;
      if (legacy.length > 0 && !legacySharesAsked.current) {
        legacySharesAsked.current = true;
        await askImportLegacyShares(legacy);
      }
      return inFlight.length;
    })().then((inFlightCount) => {
      if ((inFlightCount ?? 0) > 0) {
        // 백그라운드 전송 결과(완료 → 제거, 실패 → failed)가 반영된 뒤 다시 확인한다.
        setTimeout(() => { drainPendingSharesRef.current(); }, 3000);
      }
    }).catch(() => {}).finally(() => {
      pendingDrain.current = null;
      if (retryPendingDrain.current) {
        retryPendingDrain.current = false;
        drainPendingSharesRef.current();
      }
    });
  }, [api, askImportLegacyShares, auth, sendQueuedShares]);
  drainPendingSharesRef.current = drainPendingShares;

  // 로그인 직후 한 번, 그리고 앱으로 다시 돌아올 때마다 큐를 확인한다.
  useEffect(() => {
    if (auth.status !== 'signedIn') return;
    drainPendingShares();
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') drainPendingShares();
    });
    return () => subscription.remove();
  }, [drainPendingShares, auth.status]);

  // 앱 시작: AdMob 초기화, 스토어 결제(광고 제거) 연결. 둘 다 실패해도 앱은 그대로 동작한다.
  // 광고가 꺼진 빌드에서는 initializeAds() 가 모듈을 부르지 않고 즉시 false 를 돌려준다(요청 0회).
  useEffect(() => {
    void initializeAds().then(setAdsReady);
    void initializeIap().then((ready) => setIapReady(ready || isStorePurchaseAvailable()));
  }, []);

  // 광고 제거 결제를 이 계정에 묶는다(StoreKit appAccountToken).
  // 계정을 바꿔도 다른 계정이 이 결제의 혜택을 받지 않고, 예전 결제는 자동으로 붙지 않는다.
  useEffect(() => {
    if (!signedIn || !ownerId) {
      setAdFreeAccountTokenSource(null, null);
      return;
    }
    setAdFreeAccountTokenSource(ownerId, async () => {
      const result = await api.getBillingAccountToken();
      return result.app_account_token ?? null;
    });
    // 결제 시트가 토큰을 기다리지 않게 미리 받아 둔다(실패해도 결제는 그대로 진행된다).
    void warmAdFreeAccountToken();
  }, [api, ownerId, signedIn]);

  // 3차 점검 #6: 시작 때 한 번 실패한 AdMob 초기화를 한도 시트를 열 때 다시 시도한다.
  // 그래야 이 세션 내내 보상형 광고 버튼이 사라지는 일이 없다(버튼이 없으면 재시도 경로도 없다).
  useEffect(() => {
    if (!quotaSheetOpen || !ADMOB_ENABLED || adsReady) return;
    void initializeAds().then(setAdsReady);
  }, [adsReady, quotaSheetOpen]);

  // 앱으로 다시 돌아왔을 때(네트워크가 돌아왔을 수 있다)도 아직 준비가 안 됐으면 한 번 더 시도한다.
  useEffect(() => {
    if (!ADMOB_ENABLED || adsReady) return;
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') void initializeAds().then(setAdsReady);
    });
    return () => subscription.remove();
  }, [adsReady]);

  // 실제로 분석이 한도에 막혔을 때만 시트를 띄운다(맵 링크·직접 검색은 막히지 않는다).
  const quotaReviewKey = share.jobs.find((job) => job.id === share.reviewId && job.errorCode === 'ai_daily_limit_reached');
  useEffect(() => {
    if (!quotaReviewKey) return;
    const key = `${quotaReviewKey.id}:${quotaReviewKey.attempts}`;
    if (quotaHandledRef.current === key) return;
    quotaHandledRef.current = key;
    setQuotaMessage(null);
    setQuotaSheetOpen(true);
    void refreshQuota();
  }, [quotaReviewKey, refreshQuota]);

  /** 광고를 끝까지 보고 +5회를 받은 뒤, 막혔던 분석을 자동으로 다시 돌린다. */
  const handleWatchRewardedQuota = useCallback(async () => {
    if (quotaRewarding) return;
    setQuotaRewarding(true);
    setQuotaMessage(null);
    const outcome = await watchRewardedForQuota(api, showRewardedAd);
    if (outcome.quota) setQuota(outcome.quota);
    setQuotaRewarding(false);
    setQuotaMessage(outcome.message);
    if (outcome.ok) {
      setQuotaSheetOpen(false);
      await share.retry();
    }
  }, [api, quotaRewarding, share]);

  /** 한도 시트에서 '광고 제거'를 고르면 구매 시트로 넘긴다(iOS Modal 겹침을 피해 한 박자 늦게). */
  const openAdFreeFromQuota = useCallback(() => {
    // 판매 중이 아니면(무료 출시 빌드) 구매 시트로 가지 않는다.
    if (!adFreeCanSell) return;
    setQuotaSheetOpen(false);
    setTimeout(() => setAdFreeOpen(true), 240);
  }, [adFreeCanSell]);

  const purchaseAdFree = useCallback(async (): Promise<string | null> => {
    try {
      const provider = purchaseProviderForPlatform(Platform.OS);
      const result = await requestAdFreePurchase(api, provider);
      await finalizeAdFreePurchase();
      setAdFree(Boolean(result.ad_free));
      void refreshQuota();
      // 한도에 막혀 있던 분석이 있으면 바로 다시 돌린다.
      if (quotaReviewKey) {
        setQuotaSheetOpen(false);
        await share.retry();
      }
      return null;
    } catch (error) {
      // 결제는 남았지만 이 계정에 적용하지 못했다(다른 계정·검증 실패). 마무리하지 않고
      // 그 계정으로 로그인했을 때 '구매 복원'으로 이어 간다.
      clearPendingAdFreePurchase();
      return toUserMessage(error);
    }
  }, [api, quotaReviewKey, refreshQuota, share]);

  /** 새 기기에서 이미 산 광고 제거를 복원한다(App Store 필수 흐름). */
  const restorePurchases = useCallback(async (): Promise<string | null> => {
    try {
      const receipt = await restoreAdFreeReceipt();
      if (!receipt) {
        return '복원할 구매를 찾지 못했어요. 결제했던 Apple/Google 계정으로 로그인했는지 확인해 주세요.';
      }
      const provider = purchaseProviderForPlatform(Platform.OS);
      // 직접 누른 복원이다: 계정 식별값이 없는 예전 결제(Google Play)도 이 요청에서만 적용된다.
      const result = await api.verifyAdFreePurchase({ provider, receipt, productId: AD_FREE_PRODUCT_ID, restore: true });
      await finalizeAdFreePurchase();
      setAdFree(Boolean(result.ad_free));
      void refreshQuota();
      return null;
    } catch (error) {
      // 적용되지 않은 결제는 마무리하지 않는다(그 계정으로 로그인하면 다시 복원할 수 있다).
      clearPendingAdFreePurchase();
      return toUserMessage(error);
    }
  }, [api, refreshQuota]);

  // 딥링크 처리(아래 effect)는 `showSnackbar` 보다 먼저 만들어져, 최신 함수를 ref로 본다.
  const showSnackbarRef = useRef<(message: string, options?: { tone?: SnackbarTone }) => void>(() => undefined);

  // 딥링크로 받은 장소 id. 세션 복원 전에는 부르지 않는다(401 이면 로그아웃 처리로 이어진다).
  const [pendingPlaceLinkId, setPendingPlaceLinkId] = useState<string | null>(null);
  const signedInRef = useRef(signedIn);
  signedInRef.current = signedIn;

  /** 위젯에서 저장한 장소 링크(`pinmap://p/pl_...`)를 상세로 연다. */
  const openPlaceById = useCallback((placeId: string) => {
    if (!signedInRef.current) {
      setPendingPlaceLinkId(placeId);
      return;
    }
    void api.getPlace(placeId).then((place) => {
      setSelected(place);
      setTab('home');
    }).catch((error: unknown) => {
      showSnackbarRef.current(toUserMessage(error), { tone: 'error' });
    });
  }, [api]);

  // 로그인이 끝나면 기다리던 장소 링크를 이어서 연다.
  useEffect(() => {
    if (!signedIn || !pendingPlaceLinkId) return;
    const id = pendingPlaceLinkId;
    setPendingPlaceLinkId(null);
    openPlaceById(id);
  }, [openPlaceById, pendingPlaceLinkId, signedIn]);

  // 공유 링크로 들어오면 지도나 폴더 미리보기를 연다.
  useEffect(() => {
    let active = true;
    const open = (url: string | null) => {
      // 공유 링크로 들어오면 그 ref를 기억해 둔다(첫 실행 보고가 늦어도 잃지 않게).
      void rememberAttributionRef(url);
      if (!active || handleFolderLink(url)) return;
      // 홈 위젯의 `pinmap://add`(+예전 capture): 담기 시트를 연다.
      // (위젯 타깃을 켜면 이 링크로 들어오는데, 단순화 때 처리를 지워 눌러도 홈만 열렸다.)
      if (/^pinmap:\/{0,3}(?:add|capture)(?:[/?#]|$)/i.test((url ?? '').trim())) {
        setAddSearchQuery(null);
        setPasteOpen(true);
        return;
      }
      // 공유 시트의 '앱에서 열기'(2026-12-21): 접수한 링크를 보는 받은 링크 화면을 연다.
      if (/^pinmap:\/{0,3}share(?:[/?#]|$)/i.test((url ?? '').trim())) {
        setSelected(null);
        setShareMapOpen(false);
        setSharedSlug(null);
        setSharedFolderCode(null);
        setSharedPlaceSlug(null);
        setFoldersOpen(false);
        setRouteOpen(null);
        setPasteOpen(false);
        setAnalysisInboxOpen(true);
        setTab('home');
        return;
      }
      // 공유된 장소 하나(/p/{slug} → pinmap://p/{slug}): 그 장소 미리보기를 연다.
      const sharedPlace = parseSharedPlaceDeepLink(url);
      if (sharedPlace) {
        openSharedPlace(sharedPlace.slug);
        return;
      }
      // 위젯에서 저장한 장소(`pinmap://p/pl_...`)를 누르면 그 장소를 연다.
      const placeLink = parsePlaceDeepLink(url);
      if (placeLink) {
        openPlaceById(placeLink.placeId);
        return;
      }
      // 파티 초대 링크(`pinmap://party/{code}`, `…/party/{code}`): 그 파티 방을 바로 연다(2026-12-14).
      // 참여하지 않은 사람이면 방이 미리보기로 뜨고, 아래 `파티 참여하기` 한 번으로 들어간다.
      const partyLink = parsePartyDeepLink(url);
      if (partyLink) {
        setSelected(null);
        setShareMapOpen(false);
        setSharedSlug(null);
        setSharedFolderCode(null);
        setSharedPlaceSlug(null);
        setFoldersOpen(false);
        setRouteOpen(null);
        setPartyListOpen(true);
        setPartyCode(partyLink.code);
        setTab('home');
        return;
      }
      // 예전 추천코드 초대만 담긴 링크: 앱이 조용히 홈만 열지 않게 한 줄로 알린다.
      if (parseInviteDeepLink(url)) {
        showSnackbarRef.current('추천코드 초대는 지금 쓰지 않아요.', { tone: 'info' });
        return;
      }
      const parsed = parseCollectionDeepLink(url);
      if (!parsed) return;
      setSharedFolderCode(null);
      setSharedSlug(parsed.slug);
      setSelected(null);
      setShareMapOpen(false);
    };
    const controller = new AbortController();
    let resumeCurrent = true;
    let restoringExisting = false;
    let resumeTimer: ReturnType<typeof setTimeout> | undefined;
    const restoreExisting = async (notice: string | null) => {
      if (!active || restoringExisting) return;
      restoringExisting = true;
      resumeCurrent = false;
      controller.abort();
      if (resumeTimer) clearTimeout(resumeTimer);
      const result = await restoreSession(api, storage, { isCurrent: () => active });
      if (!active || result.cancelled) return;
      setAdFree(result.session?.user.ad_free ?? false);
      setAuth(result.session ? { status: 'signedIn', session: result.session } : { status: 'anonymous' });
      setAuthNotice(notice ?? result.message);
    };
    void Linking.getInitialURL().then(async (url) => {
      if (!active) return;
      if (!url || !parseAuthRedirect(url)) { open(url); return; }
      startupCurrent.current = false;
      api.setAccessToken(null);
      setAuth({ status: 'booting' });
      resumeTimer = setTimeout(() => {
        void restoreExisting('로그인 응답 확인이 지연됐어요. 다시 시도해 주세요.');
      }, 15_000);
      try {
        const session = await resumeSocialSignIn(api, storage, pendingOAuth, url, {
          isCurrent: () => active && resumeCurrent,
          signal: controller.signal,
        });
        if (!active || !resumeCurrent) return;
        if (!session) { await restoreExisting(null); return; }
        resumeCurrent = false;
        if (resumeTimer) clearTimeout(resumeTimer);
        setAdFree(session.user.ad_free);
        setAuth({ status: 'signedIn', session });
        setAuthNotice(null);
        setRevision((value) => value + 1);
      } catch (error) {
        await restoreExisting(toUserMessage(error));
      }
    }).catch(() => undefined);
    const subscription = Linking.addEventListener('url', (event) => open(event.url));
    return () => {
      active = false;
      resumeCurrent = false;
      controller.abort();
      if (resumeTimer) clearTimeout(resumeTimer);
      subscription.remove();
    };
  }, [handleFolderLink, openPlaceById, openSharedPlace, pendingOAuth, storage]);

  const closeShare = useCallback(() => {
    share.dismiss();
  }, [share]);

  const clearPasteInput = useCallback(() => setPasteClearSignal((value) => value + 1), []);

  const handleSaved = useCallback(
    (place: Place) => {
      clearPasteInput();
      share.dismiss();
      setRevision((value) => value + 1);
      openSharedResultOnMap(place);
    },
    [clearPasteInput, openSharedResultOnMap, share],
  );

  // 저장이 끝난 순간(화면에 머무는 완료 카드): 새 링크를 받을 수 있게 입력을 비우고 목록을 새로고침한다.
  const handleSaveCommitted = useCallback((place: Place) => {
    if (activeReviewRef.current === (share.reviewId ?? null)) clearPasteInput();
    void share.markSaved(place).catch(() => undefined);
    setRevision((value) => value + 1);
  }, [clearPasteInput, share]);

  // “계속 저장하기”: 초안 화면을 닫고 새 링크 입력을 연다.
  const handleContinue = useCallback(() => {
    clearPasteInput();
    share.dismiss();
    setTab('home');
    setAddSearchQuery(null);
    setPasteOpen(true);
  }, [clearPasteInput, share]);

  /** 사용 방법을 닫은 시각. 닫히는 순간의 두 번째 탭이 아래 '담기' 버튼에 떨어져 시트가 스스로 열리던 제보(2026-12-17). */
  const guideClosedAt = useRef(0);
  const openAdd = useCallback((searchQuery: string | null = null) => {
    // 사용 방법을 방금 닫았다면(400ms) 아래 탭바로 떨어진 같은 탭을 무시한다.
    // 안내에서 '복사한 링크로 담아보기'를 누른 길은 아래에서 시각을 지워 지나간다.
    if (Date.now() - guideClosedAt.current < 400) return;
    setAddSearchQuery(searchQuery);
    setPasteOpen(true);
  }, []);

  const handlePasted = useCallback(
    (input: { url: string; text: string }) => {
      setPasteOpen(false);
      // 직접 붙여넣은 값도 공유 시트와 같은 정규화·추출 경로를 탄다.
      void share.openPayload(parseSharedIntent({ text: input.text, webUrl: input.url || null }));
    },
    [share],
  );

  /** 직접 검색으로 담았다: 지도·목록을 바로 새로고침한다(시트는 완료 카드를 보여 준다). */
  const handleSearchSaved = useCallback((place: Place) => {
    setRevision((value) => value + 1);
    showSavedOnMap(place);
  }, [showSavedOnMap]);

  // 한 줄 안내(스낵바). 같은 문구가 연달아 와도 다시 보이도록 id 를 새로 주고, 시간이 지나면 내려간다.
  const showSnackbar = useCallback(
    (
      message: string,
      options: { tone?: SnackbarTone; actionLabel?: string; onAction?: () => void; durationMs?: number } = {},
    ) => {
      showToast(message, options);
    },
    [],
  );
  showSnackbarRef.current = showSnackbar;

  // 결제 시트(120초)가 닫힌 뒤 늦게 도착한 결제도 서버 확인 뒤 마무리한다(5차 점검 F10).
  // 예전에는 그 결제를 아무도 받지 않아 사용자는 실패로 보지만 결제는 남았다.
  useEffect(() => {
    if (!signedIn) return undefined;
    setLateAdFreePurchaseHandler((receipt) => {
      void (async () => {
        try {
          const provider = purchaseProviderForPlatform(Platform.OS);
          const result = await api.verifyAdFreePurchase({ provider, receipt, productId: AD_FREE_PRODUCT_ID });
          await finalizeAdFreePurchase();
          setAdFree(Boolean(result.ad_free));
          void refreshQuota();
          showSnackbar('결제가 확인됐어요. 광고 제거를 적용했어요.', { tone: 'info' });
        } catch {
          // 아직 확인하지 못했으면 다음 앱 복귀·실행에서 다시 시도한다. 이번에 적용되지 않은
          // 결제는 마무리하지 않는다(그 계정으로 로그인하면 '구매 복원'으로 적용된다).
          clearPendingAdFreePurchase();
        }
      })();
    });
    return () => setLateAdFreePurchaseHandler(null);
  }, [api, refreshQuota, showSnackbar, signedIn]);

  // 앱이 켜지거나 돌아올 때, 서버 확인을 마치지 못한 결제가 남아 있으면 정리한다(F10).
  useEffect(() => {
    if (!signedIn || adFree) return undefined;
    void reconcilePendingAdFreePurchase();
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') void reconcilePendingAdFreePurchase();
    });
    return () => subscription.remove();
  }, [adFree, signedIn]);

  // 탭이 바뀌면 마지막 탭을 기기에 남긴다(#16).
  useEffect(() => {
    if (!sessionReady || !ownerId) return;
    persistViewState({ tab });
  }, [ownerId, persistViewState, sessionReady, tab]);

  /** 목록·지도에서 즉시 숨긴다(서버 삭제는 되돌리기 시간이 지난 뒤). */
  const hidePlaceEverywhere = useCallback((id: string) => {
    setDeletedPlaceIds((current) => new Set(current).add(id));
    setMapFocusId((current) => (current === id ? null : current));
    setMapFocusPlace((current) => current?.id === id ? null : current);
    setSelected((current) => (current && current.id === id ? null : current));
  }, []);

  // 장소 삭제 5초 되돌리기(#10): 화면에서는 바로 사라지지만, 5초 안에 누르면 서버에 지우지 않는다.
  // (이 시간이 지나면 실제 DELETE — 앱을 그 사이에 끄면 지워지지 않는다. 카드에 그 사실을 알린다.)
  // 5초 안에 여러 곳을 지울 수 있으므로 항목을 id 별로 들고 있는다(예전에는 하나만 들어
  // 두 번째 삭제가 첫 번째의 되돌리기를 지웠다).
  const pendingDeletes = useRef(new Map<string, { timer: ReturnType<typeof setTimeout>; place: Place }>());
  const undoDelete = useCallback((place: Place) => {
    const pending = pendingDeletes.current.get(place.id);
    if (!pending) return;
    clearTimeout(pending.timer);
    pendingDeletes.current.delete(place.id);
    setDeletedPlaceIds((current) => {
      const next = new Set(current);
      next.delete(place.id);
      return next;
    });
    setRevision((value) => value + 1);
    showSnackbar(deleteRestoredNotice(place.name), { tone: 'success' });
  }, [showSnackbar]);

  const handleDeleteRequest = useCallback(
    (place: Place) => {
      hidePlaceEverywhere(place.id);
      const timer = setTimeout(() => {
        pendingDeletes.current.delete(place.id);
        void api
          .deletePlace(place.id)
          .then(() => setRevision((value) => value + 1))
          .catch((error: unknown) => {
            // 지우지 못했으면 목록에 되살린다(사라진 걸로 오해하지 않게).
            setDeletedPlaceIds((current) => {
              const next = new Set(current);
              next.delete(place.id);
              return next;
            });
            setRevision((value) => value + 1);
            showSnackbar(toUserMessage(error), { tone: 'error' });
          });
      }, DELETE_UNDO_MS);
      pendingDeletes.current.set(place.id, { timer, place });
      showSnackbar(deletedNotice(place.name), {
        actionLabel: '되돌리기', onAction: () => undoDelete(place), durationMs: DELETE_UNDO_MS,
      });
    },
    [api, hidePlaceEverywhere, showSnackbar, undoDelete],
  );

  const handleDeleted = useCallback((id: string) => {
    hidePlaceEverywhere(id);
    setRevision((value) => value + 1);
  }, [hidePlaceEverywhere]);

  // ── 훅은 반드시 여기서 끝난다(아래 조기 return 보다 위) ────────────────────
  // 2026-12-09 TestFlight 1200 크래시: `if (auth.status !== 'signedIn') return` 아래에
  // useCallback 10개를 두었더니, 첫 렌더(부팅/로그인 전)보다 다음 렌더(세션 복원 후)에
  // 훅이 10개 더 호출되어 `Rendered more hooks than during the previous render.` 로 죽었다.
  // Root 는 화면(부팅·로그인·홈)을 return 으로 고르므로, 그 return 보다 위에서 모든 훅을 부른다.
  // (src/utils/hooksOrder.test.ts 가 이 규칙을 전체 코드에 대해 검사한다.)
  // 저장 탭·지도 탭 각각의 HomeScreen 에 넘기는 함수는 한 번만 만들어 재사용한다.
  // (인라인 화살표를 넘기면 HomeScreen 이 memo 여도 매 렌더마다 새 props 로 다시 그린다.)
  const handleStartLink = useCallback(() => openAdd(null), [openAdd]);
  const handleShareMap = useCallback(() => setShareMapOpen(true), []);
  const handleOpenFolders = useCallback((options?: { create?: boolean }) => {
    setFoldersStartCreating(Boolean(options?.create));
    setFoldersOpen(true);
  }, []);
  const handleCloseFolders = useCallback(() => {
    setFoldersOpen(false);
    setFoldersStartCreating(false);
  }, []);
  /** 지도·폴더 화면에서 동선 화면을 연다(목록은 이미 받은 것을 그대로 넘긴다). */
  const handleOpenRoute = useCallback((places: Place[], title: string) => {
    setRouteOpen({ title, places });
  }, []);
  const handleCloseRoute = useCallback(() => setRouteOpen(null), []);
  // 파티(2026-12-14): 지도 시트 `파티` → 목록 → 방. 방에서 동선을 열면 방은 뒤에 남아 있다.
  const handleOpenParty = useCallback(() => {
    setPartyListOpen(true);
    setPartyCode(null);
  }, []);
  const handleOpenPartyRoom = useCallback((code: string) => {
    setPartyListOpen(true);
    setPartyCode(code);
  }, []);
  const handleClosePartyRoom = useCallback(() => {
    setPartyCode(null);
    setPartyRefresh((value) => value + 1);
  }, []);
  const handleClosePartyList = useCallback(() => {
    setPartyListOpen(false);
    setPartyCode(null);
    setPartyRefresh((value) => value + 1);
  }, []);
  const handlePartyGone = useCallback(() => {
    // 나가거나 지웠다: 목록 카드의 명수·곳 수를 다시 읽는다.
    setPartyCode(null);
    setPartyRefresh((value) => value + 1);
  }, []);
  const handlePartyNotice = useCallback((message: string, tone: SnackbarTone = 'info') => {
    showSnackbar(message, { tone });
  }, [showSnackbar]);
  const { refreshResults } = share;
  const handleOpenAnalysis = useCallback(() => {
    setAnalysisInboxOpen(true);
    void refreshResults();
  }, [refreshResults]);
  const handleRememberCamera = useCallback((camera: Camera) => {
    mapCamera.current = camera;
    persistViewState({ camera });
  }, [persistViewState]);
  const handleFocusHandled = useCallback(() => {
    setMapFocusId(null);
    setMapFocusPlace(null);
  }, []);
  const handleMapPlaceSaved = useCallback(() => setRevision((value) => value + 1), []);
  const handleFiltersChange = useCallback((filters: HomeFilters) => {
    filtersRef.current = filters;
    persistViewState();
  }, [persistViewState]);
  const handleShowPlaceOnMapHome = useCallback((place: Place) => {
    showSavedOnMap(place);
  }, [showSavedOnMap]);
  const handleShowPlaceOnMapSaved = useCallback((place: Place) => {
    setMapFolderId(savedFolderId);
    showSavedOnMap(place);
  }, [savedFolderId, showSavedOnMap]);

  // 인트로는 준비(세션 복원)가 끝나면 최소 시간을 채운 뒤 부드럽게 넘어간다(2026-12-14 캐릭터 없음).
  // - 로그인 상태: 흰 화면이 걷히며(onMorph) 그 아래에서 배지·버튼이 뜬다.
  // - 이미 로그인: 흰 화면이 그대로 걷히며 지도로 넘어간다.
  const splash = introDone ? null : (
    <SplashIntro
      leaving={auth.status !== 'booting'}
      onMorph={() => setIntroPhase('revealing')}
      onFinish={() => {
        setIntroPhase('landed');
        setIntroDone(true);
      }}
    />
  );

  if (auth.status !== 'signedIn') {
    return (
      <View style={styles.root}>
        {auth.status === 'anonymous' ? (
          <LoginScreen
            kakao={kakao}
            naver={naver}
            apple={apple}
            google={google}
            providers={meta?.auth_providers ?? publicAuth?.providers ?? null}
            notice={authNotice}
            introPhase={introPhase}
            onKakao={handleKakao}
            onNaver={handleNaver}
            onApple={handleApple}
            onGoogle={handleGoogle}
            onGuest={handleGuest}
          />
        ) : null}
        {splash}
      </View>
    );
  }

  const finishSettingsNavigation = () => {
    setAfterSettings(null);
    if (afterSettings === 'adFree' && adFreeCanSell) setAdFreeOpen(true);
    if (afterSettings === 'guide') setGuideOpen(true);
    if (afterSettings === 'link') setLinkLoginOpen(true);
  };

  const openFromSettings = (screen: 'adFree' | 'guide' | 'link') => {
    // 판매 중이 아닌 '광고 제거' 시트는 열지 않는다(무료 출시 빌드).
    if (screen === 'adFree' && !adFreeCanSell) return;
    // 설정에서 연 사용법은 '처음 안내'가 아니다(온보딩 퍼널을 다시 세지 않는다).
    if (screen === 'guide') guideOnboarding.current = false;
    setAccountOpen(false);
    if (Platform.OS === 'ios') {
      setAfterSettings(screen);
    } else {
      // Android Modal에는 onDismiss가 없어 닫힌 뒤 다음 화면을 연다.
      setTimeout(() => {
        if (screen === 'adFree') setAdFreeOpen(true);
        if (screen === 'guide') setGuideOpen(true);
        if (screen === 'link') setLinkLoginOpen(true);
      }, 280);
    }
  };

  const analysisResultCount = share.jobs.filter(hasUnreadAnalysisResult).length;
  const showTabs =
    !analysisInboxOpen &&
    !shareMapOpen &&
    !sharedSlug &&
    !sharedPlaceSlug &&
    !sharedFolderCode &&
    !routeOpen &&
    !partyListOpen &&
    !partyCode &&
    !foldersOpen;

  const placeDetail = selected ? (
    <EdgeSwipeBack onBack={() => setSelected(null)}>
      <ScreenEnter variant="push" replayKey={selected.id}>
        <PlaceDetailScreen
          key={selected.id}
          api={api}
          place={selected}
          active={!share.isActive}
          tagVocabulary={meta?.tags ?? []}
          onBack={() => setSelected(null)}
          onUpdated={(place) => {
            setSelected(place);
            setRevision((value) => value + 1);
          }}
          onDeleted={handleDeleted}
          onRequestDelete={handleDeleteRequest}
          onOpenPlaceFolders={() => setFolderPlace(selected)}
        />
      </ScreenEnter>
    </EdgeSwipeBack>
  ) : null;

  const homeScreen = (inSaved: boolean, visible: boolean) => (
    <HomeScreen
      api={api}
      meta={meta}
      revision={revision}
      basePlaces={basePlaces}
      sessionOwner={sessionOwner}
      deletedPlaceIds={deletedPlaceIds}
      active={visible && !selected && !share.isActive}
      onSelectPlace={setSelected}
      onSearchToAdd={openAdd}
      onStartLink={handleStartLink}
      onShareMap={handleShareMap}
      onOpenFolders={handleOpenFolders}
      onOpenRoute={handleOpenRoute}
      onOpenParty={handleOpenParty}
      onOpenPlaceFolders={setFolderPlace}
      onRequestDelete={handleDeleteRequest}
      focusPlaceId={inSaved ? null : mapFocusId}
      focusPlace={inSaved ? null : mapFocusPlace}
      rememberedCamera={inSaved ? undefined : mapCamera.current}
      onRememberCamera={handleRememberCamera}
      onFocusHandled={handleFocusHandled}
      startInSaved={inSaved}
      folderId={inSaved ? savedFolderId : mapFolderId}
      onFolderChange={inSaved ? setSavedFolderId : setMapFolderId}
      savedFolderOpen={savedFolderOpen}
      onSavedFolderOpenChange={setSavedFolderOpen}
      analysisResultCount={analysisResultCount}
      onOpenAnalysis={handleOpenAnalysis}
      onShowPlaceOnMap={inSaved ? handleShowPlaceOnMapSaved : handleShowPlaceOnMapHome}
      onMapPlaceSaved={handleMapPlaceSaved}
      initialFilters={initialFilters}
      onFiltersChange={handleFiltersChange}
    />
  );

  return (
    <View style={styles.root}>
      <View style={styles.tabContent}
        accessibilityElementsHidden={share.isActive || Boolean(selected) || guideOpen}
        importantForAccessibility={share.isActive || selected || guideOpen ? 'no-hide-descendants' : 'auto'}
        pointerEvents={share.isActive || selected ? 'none' : 'auto'}>
      <View style={styles.tabContent}>
      {/* 탭이나 전체 화면을 오갈 때 기본 화면의 지도와 목록 위치를 유지한다. */}
      <View style={StyleSheet.absoluteFill}
        pointerEvents={showTabs && tab === 'home' ? 'auto' : 'none'}
        accessibilityElementsHidden={!showTabs || tab !== 'home'}
        importantForAccessibility={showTabs && tab === 'home' ? 'auto' : 'no-hide-descendants'}>
        {homeScreen(false, showTabs && tab === 'home')}
      </View>
      {savedTabVisited || tab === 'saved' ? (
        <View style={[styles.tabContent, (!showTabs || tab !== 'saved') && styles.hiddenScreen]}
          accessibilityElementsHidden={!showTabs || tab !== 'saved'}
          importantForAccessibility={showTabs && tab === 'saved' ? 'auto' : 'no-hide-descendants'}>
          {homeScreen(true, showTabs && tab === 'saved')}
        </View>
      ) : null}
      {routeOpen ? (
        // 동선 화면은 지도를 왼쪽에서 오른쪽으로 끌 때 가장자리 스와이프 뒤로가기가 가로채지 않게 감싸지 않는다.
        // 닫기는 위쪽 `<` 버튼(Android는 기기 뒤로가기 포함)으로만 한다.
        <ScreenEnter variant="push">
          <RouteScreen
            api={api}
            title={routeOpen.title}
            places={routeOpen.places}
            onClose={handleCloseRoute}
            onPlacesChanged={handleMapPlaceSaved}
          />
        </ScreenEnter>
      ) : partyCode ? (
        <EdgeSwipeBack onBack={handleClosePartyRoom}>
          <ScreenEnter variant="push" replayKey={`party:${partyCode}`}>
            <PartyRoomScreen
              key={partyCode}
              api={api}
              code={partyCode}
              myPlaces={basePlaces.places}
              onClose={handleClosePartyRoom}
              onOpenRoute={handleOpenRoute}
              onNotice={handlePartyNotice}
              onGone={handlePartyGone}
            />
          </ScreenEnter>
        </EdgeSwipeBack>
      ) : partyListOpen ? (
        <EdgeSwipeBack onBack={handleClosePartyList}>
          <ScreenEnter variant="push">
            <PartyListScreen
              api={api}
              refreshKey={partyRefresh}
              onClose={handleClosePartyList}
              onOpenRoom={handleOpenPartyRoom}
              onNotice={handlePartyNotice}
            />
          </ScreenEnter>
        </EdgeSwipeBack>
      ) : sharedPlaceSlug ? (
        <EdgeSwipeBack onBack={() => setSharedPlaceSlug(null)}>
          <ScreenEnter variant="push" replayKey={`shared-place:${sharedPlaceSlug}`}>
            <SharedPlaceScreen
              api={api}
              slug={sharedPlaceSlug}
              onClose={() => setSharedPlaceSlug(null)}
              onImported={() => setRevision((value) => value + 1)}
            />
          </ScreenEnter>
        </EdgeSwipeBack>
      ) : sharedSlug ? (
        <EdgeSwipeBack onBack={() => setSharedSlug(null)}>
          <ScreenEnter variant="push" replayKey={`shared:${sharedSlug}`}>
            <SharedMapScreen
              api={api}
              slug={sharedSlug}
              viewerKey={viewerKey}
              onClose={() => setSharedSlug(null)}
              onImported={() => setRevision((value) => value + 1)}
            />
          </ScreenEnter>
        </EdgeSwipeBack>
      ) : sharedFolderCode ? (
        <EdgeSwipeBack onBack={() => setSharedFolderCode(null)}>
          <ScreenEnter variant="push" replayKey={`folder:${sharedFolderCode}`}>
            <SharedFolderScreen
              key={sharedFolderCode}
              api={api}
              code={sharedFolderCode}
              onClose={() => setSharedFolderCode(null)}
              onImported={() => setRevision((value) => value + 1)}
            />
          </ScreenEnter>
        </EdgeSwipeBack>
      ) : shareMapOpen ? (
        <EdgeSwipeBack onBack={() => setShareMapOpen(false)}>
          <ScreenEnter variant="push">
            <ShareMapScreen
              api={api}
              meta={meta}
              onClose={() => setShareMapOpen(false)}
              onOpenCollection={(slug) => {
                setShareMapOpen(false);
                setSharedSlug(slug);
              }}
              onChanged={() => setRevision((value) => value + 1)}
            />
          </ScreenEnter>
        </EdgeSwipeBack>
      ) : foldersOpen ? (
        <EdgeSwipeBack onBack={handleCloseFolders}>
          <ScreenEnter variant="push">
            <FoldersScreen
              api={api}
              onClose={handleCloseFolders}
              startCreating={foldersStartCreating}
              onSelectPlace={setSelected}
              onOpenSharedFolder={openSharedFolder}
              onOpenRoute={handleOpenRoute}
              onChanged={() => setRevision((value) => value + 1)}
            />
          </ScreenEnter>
        </EdgeSwipeBack>
      ) : analysisInboxOpen ? (
        <EdgeSwipeBack onBack={() => setAnalysisInboxOpen(false)}>
          <ScreenEnter variant="push">
            <AnalysisInboxScreen
              jobs={share.jobs}
              error={share.inboxError}
              alertPermission={share.alertPermission}
              onOpen={(id) => void share.openReview(id)}
              onClose={() => setAnalysisInboxOpen(false)}
              onRefresh={share.refreshResults}
              onEnableAlerts={share.requestResultAlerts}
            />
          </ScreenEnter>
        </EdgeSwipeBack>
      ) : null}
      </View>

      {showTabs && ADMOB_ENABLED ? (
        <AdBannerSlot
          enabled={ADMOB_ENABLED}
          ready={adsReady}
          adFree={adFree}
          // 판매 중이 아니면 '광고 제거' 입구를 그리지 않는다(무료 출시 빌드).
          onUpgrade={adFreeUpsell ? () => setAdFreeOpen(true) : undefined}
        />
      ) : null}

      {showTabs ? (
        <View style={[styles.tabBar, { paddingBottom: insets.bottom + spacing.sm }]}>
          {/* 쏙핀처럼 네 칸: 지도 · 폴더 · 담기(강조) · 내 정보. */}
          <TabButton
            label="지도"
            icon="map-outline"
            activeIcon="map"
            on={tab === 'home'}
            onPress={() => {
              if (tab === 'home') return;
              setTab('home');
            }}
          />
          <TabButton
            label="폴더"
            icon="folder-outline"
            activeIcon="folder"
            on={tab === 'saved'}
            onPress={() => {
              if (tab === 'saved') return;
              setSavedTabVisited(true);
              setTab('saved');
            }}
          />
          {/* 담기: 앱의 주 행동 — 한 화면에 하나뿐인 강조 버튼 (탭이 아닌 플로팅 액션). */}
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel="땅콩 담기"
            onPress={() => openAdd()}
            containerStyle={styles.tabSlot}
            style={styles.addTab}
          >
            <View style={styles.addTabIcon}>
              <Ionicons name="add" size={24} color={colors.onPrimary} />
            </View>
            <Text kind="tight" style={styles.addTabLabel}>담기</Text>
          </PressableScale>
          <TabButton
            label="내 정보"
            icon="person-outline"
            activeIcon="person"
            on={accountOpen}
            onPress={() => setAccountOpen(true)}
          />
        </View>
      ) : null}
      </View>

      {placeDetail ? (
        <View style={styles.analysisOverlay} accessibilityViewIsModal={!share.isActive}
          accessibilityElementsHidden={share.isActive}
          importantForAccessibility={share.isActive ? 'no-hide-descendants' : 'auto'}
          pointerEvents={share.isActive ? 'none' : 'auto'}>
          {placeDetail}
        </View>
      ) : null}

      {share.isActive ? (
        <View style={styles.analysisOverlay} accessibilityViewIsModal>
          <EdgeSwipeBack onBack={closeShare}>
            <ScreenEnter variant="push" replayKey={share.reviewId ?? 'incoming'}>
              <ShareConfirmScreen
                key={share.reviewId ?? 'incoming'}
                api={api}
                state={share}
                tagVocabulary={meta?.tags ?? []}
                onRetryWithCaption={(caption) => void share.retryWithCaption(caption)}
                onRetry={() => void share.retry()}
                onCancelExtract={share.cancelExtract}
                onDismiss={closeShare}
                onSaved={handleSaved}
                onSavedCommitted={handleSaveCommitted}
                onSaveDraft={share.saveDraft}
                knownPlaces={basePlaces.places}
                alertPermission={share.alertPermission}
                onEnableAlerts={share.requestResultAlerts}
                alertContextPrompt={share.alertFirstSharePrompt}
                onDismissAlertPrompt={share.dismissAlertPrompt}
                ownerKey={auth.status === 'signedIn' ? auth.session.user.id : 'legacy'}
                onUndoCommitted={() => void share.forgetSaved().catch(() => undefined)}
                onContinue={handleContinue}
                onChanged={() => setRevision((value) => value + 1)}
              />
            </ScreenEnter>
          </EdgeSwipeBack>
        </View>
      ) : null}

      {folderPlace ? (
        <PlaceFolderSheet key={folderPlace.id} api={api} place={folderPlace}
          onClose={() => setFolderPlace(null)} onChanged={() => setRevision((value) => value + 1)} />
      ) : null}
      <PasteLinkSheet
        visible={pasteOpen}
        onClose={() => setPasteOpen(false)}
        onSubmit={handlePasted}
        clearSignal={pasteClearSignal}
        initialSearchQuery={addSearchQuery}
        api={api}
        onPlaceSaved={handleSearchSaved}
      />
      {/* 게스트 → 로그인 이어가기: 설정의 '로그인하고 내 장소 이어가기'에서 연다. */}
      <Modal visible={linkLoginOpen} animationType="slide" onRequestClose={() => setLinkLoginOpen(false)}>
        <LoginScreen
          mode="link"
          kakao={kakao}
          naver={naver}
          apple={apple}
          google={google}
          providers={meta?.auth_providers ?? publicAuth?.providers ?? null}
          onKakao={handleLinkKakao}
          onNaver={handleLinkNaver}
          onApple={handleLinkApple}
          onGoogle={handleLinkGoogle}
          onClose={() => setLinkLoginOpen(false)}
        />
        {/* 모달 안 오버레이 호스트: 이 창이 떠 있는 동안 확인 카드·한 줄 안내를 여기서 그린다(2026-12-15). */}
        <AppDialogLayer />
      </Modal>
      <AccountScreen
        visible={accountOpen}
        api={api}
        user={auth.session.user}
        adFree={adFree}
        priceLabel={meta?.monetization?.ad_free.price_label ?? AD_FREE_PRICE_LABEL}
        adFreeSaleVisible={adFreeCanSell}
        onClose={() => setAccountOpen(false)}
        onDismiss={finishSettingsNavigation}
        onOpenAdFree={() => openFromSettings('adFree')}
        onRestorePurchases={adFreeCanSell ? restorePurchases : undefined}
        onOpenGuide={() => openFromSettings('guide')}
        onLinkAccount={() => openFromSettings('link')}
        onEnableAnalysisAlerts={() => { void share.requestResultAlerts(); }}
        analysisAlertsEnabled={share.alertPermission === 'granted'}
        acceptedBanner={acceptedBanner}
        onToggleAcceptedBanner={toggleAcceptedBanner}
        onSignOut={handleSignOut}
        onDeleteAccount={handleDeleteAccount}
        onUserLoaded={handleUserLoaded}
      />
      <AiQuotaSheet
        visible={quotaSheetOpen}
        quota={quota}
        rewarding={quotaRewarding}
        priceLabel={meta?.monetization?.ad_free.price_label ?? AD_FREE_PRICE_LABEL}
        rewardedAvailable={ADMOB_ENABLED && adsReady && isAdsAvailable()}
        // 판매 중이 아니면 '평생 광고 제거' 권유와 구매 버튼을 그리지 않는다(무료 출시 빌드).
        adFreeAvailable={adFreeUpsell}
        message={quotaMessage}
        onClose={() => {
          setQuotaSheetOpen(false);
        }}
        onWatchAd={() => void handleWatchRewardedQuota()}
        onBuyAdFree={openAdFreeFromQuota}
      />
      <AdFreeSheet
        // 판매 중이 아니면 구매 시트 자체를 그리지 않는다(무료 출시 빌드).
        visible={adFreeOpen && adFreeCanSell}
        adFree={adFree}
        priceLabel={meta?.monetization?.ad_free.price_label ?? AD_FREE_PRICE_LABEL}
        testMode={meta?.monetization?.ad_free.test_mode ?? false}
        purchaseAvailable={adFreeCanSell}
        onClose={() => setAdFreeOpen(false)}
        onPurchase={purchaseAdFree}
        onRestore={adFreeCanSell ? restorePurchases : undefined}
      />
      <OnboardingGuide
        visible={guideOpen && showTabs && !share.isActive && !pasteOpen && !accountOpen && !selected && !folderPlace}
        onTryLink={() => {
          // 안내에서 바로 이어지는 길은 막지 않는다(onClose 가 찍은 시각을 지운다).
          guideClosedAt.current = 0;
          openAdd();
        }}
        onExit={(reason) => {
          // 처음 한 번 뜬 안내만 온보딩 퍼널로 센다(설정에서 다시 연 '사용법'은 제외).
          if (!guideOnboarding.current) return;
          if (reason === 'try_link') track('onboarding_completed');
          else track('onboarding_skipped', { reason });
        }}
        onClose={() => {
          guideClosedAt.current = Date.now();
          guideOnboarding.current = false;
          setGuideOpen(false);
          void markOnboardingSeen(AsyncStorage, { accountId: guideAccount });
        }}
      />
      {/* 앱 안 확인 카드(#36): 시스템 알림창 대신 흰 카드로 한 번 묻는다. */}
      <AppDialog />
      {/* 모달이 떠 있으면 루트 스낵바는 그 창 뒤로 가려진다. 그때는 모달 안 AppDialogLayer 가 그린다. */}
      {snackbar && !modalOverlayOpen ? (
        <Snackbar
          key={snackbar.id}
          message={snackbar.message}
          tone={snackbar.tone}
          // 탭 바가 보일 때는 그 위로 띄운다. 예전에는 bottom:0 이라 스낵바가
          // 탭 바·‘담기’ 버튼을 덮어 2.6~5초 동안 눌리지 않았다.
          // 파티 화면은 하단 고정 버튼(담기·동선) 위로 띄운다.
          bottomOffset={showTabs ? 51 + spacing.md + (ADMOB_ENABLED && !adFree ? 96 : 0) : partyCode || partyListOpen ? 76 : 0}
          actionLabel={snackbar.actionLabel ?? null}
          onAction={snackbar.actionLabel && snackbar.onAction ? () => {
            const action = snackbar.onAction;
            dismissToast(snackbar.id);
            action?.();
          } : null}
        />
      ) : null}
      {splash}
    </View>
  );
}

export default function App() {
  // Pretendard 한글 서체(SIL OFL 1.1) — mobile/assets/fonts 에 번들.
  //
  // 2026-12-23 성능: 폰트 로딩이 첫 화면을 **막지 않는다**.
  // 예전에는 `if (!fontsLoaded && !fontError) return null;` 으로 4.7MB OTF 3종이 끝날 때까지
  // Root(세션 복원·스플래시·지도 캐시 읽기)를 통째로 미뤘다. 이제 글꼴은 app.config.ts 의 expo-font
  // 설정 플러그인으로 네이티브 번들에 심어 두어 첫 프레임부터 바로 쓸 수 있고, 아래 useFonts 는
  // Expo Go 처럼 네이티브 번들에 폰트가 없는 환경을 위한 예비 로딩이다(성공·실패와 무관하게
  // 화면은 즉시 그린다 — 실패하면 시스템 서체로 계속).
  const [, fontError] = useFonts({
    'Pretendard-Regular': require('./assets/fonts/Pretendard-Regular.otf'),
    'Pretendard-Medium': require('./assets/fonts/Pretendard-Medium.otf'),
    'Pretendard-Bold': require('./assets/fonts/Pretendard-Bold.otf'),
  });
  // 예비 로딩이 실패해도(fontError) 네이티브에 심은 글꼴로 계속 그리고 앱은 멈추지 않는다.
  void fontError;
  return (
    <SafeAreaProvider>
      <ShareIntentProvider>
        <ThemeProvider>
          <MotionSettingsProvider>
            <ThemedStatusBar />
            {/* 진단(2026-12-09): 첫 화면을 그리다 난 오류도 앱을 죽이지 않고
                흰 진단 화면(오류 전문·복사 버튼)으로 보여 준다. */}
            <AppErrorBoundary>
              <Root />
            </AppErrorBoundary>
            {/* 전역 예외·지난 실행에 남은 오류를 같은 진단 화면으로 얹는다. */}
            <CrashOverlayHost />
          </MotionSettingsProvider>
        </ThemeProvider>
      </ShareIntentProvider>
    </SafeAreaProvider>
  );
}

/** 밝기 설정에 맞춰 상태 표시줄 글자를 뒤집는다(밤에는 밝은 글자). */
function ThemedStatusBar() {
  const { scheme } = useTheme();
  return <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />;
}

/** 하단 탭 한 칸 — 아이콘 알약 + 짧은 이름(지도·폴더·내 정보). */
function TabButton({
  label,
  icon,
  activeIcon,
  on,
  onPress,
}: {
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  activeIcon: keyof typeof Ionicons.glyphMap;
  on: boolean;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <PressableScale
      accessibilityRole="tab"
      accessibilityState={{ selected: on }}
      onPress={onPress}
      hapticKind="select"
      containerStyle={styles.tabSlot}
      style={styles.tabItem}
    >
      {/* 켜질 때 알약이 부드럽게 차오르고 아이콘이 스프링으로 톡 튄다(2026-12-17). */}
      <TabIconBounce active={on} style={styles.tabIcon}>
        <Ionicons name={on ? activeIcon : icon} size={24} color={on ? colors.ink : colors.inkFaint} />
      </TabIconBounce>
      <Text kind="tight" style={[styles.tabLabel, on ? styles.tabLabelOn : null]}>{label}</Text>
    </PressableScale>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  analysisOverlay: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: colors.bg },
  hiddenScreen: { display: 'none' },
  root: { flex: 1, backgroundColor: colors.bg },
  tabContent: { flex: 1 },
  // 2026-12-20 시안: 흰 바탕 + 헤어라인 윗선, 높이 88(안전영역 별도), 활성 알약 32px · 담기 원형 48px(흰 테두리).
  tabBar: {
    flexDirection: 'row',
    backgroundColor: colors.surface,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.line,
    paddingTop: 0,
    paddingHorizontal: spacing.md,
  },
  tabSlot: { flex: 1 },
  tabItem: { alignItems: 'center', gap: 4, minHeight: 56, justifyContent: 'center' },
  tabIcon: { width: 56, height: 32, borderRadius: radius.control, borderCurve: 'continuous' },
  tabLabel: { ...typography.caption, color: colors.inkFaint, fontFamily: fontFamily.medium },
  tabLabelOn: { color: colors.ink, fontFamily: fontFamily.bold },
  addTab: { alignItems: 'center', gap: 4, minHeight: 48, justifyContent: 'center' },
  addTabIcon: {
    width: 48,
    height: 48,
    borderRadius: 24, borderCurve: 'continuous',
    backgroundColor: colors.primary,
    borderWidth: 4,
    borderColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: -16,
    ...shadow.sm,
  },
  addTabLabel: { ...typography.caption, color: colors.inkSoft, fontFamily: fontFamily.bold },
});
