import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, AppState, BackHandler, Modal, Platform, StyleSheet, View } from 'react-native';
import * as Linking from 'expo-linking';
import { StatusBar } from 'expo-status-bar';
import { ShareIntentProvider } from 'expo-share-intent';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Camera } from '@mj-studio/react-native-naver-map';

import { api } from './src/api';
import { toUserMessage } from './src/api/client';
import { clearRetiredVisitReminders } from './src/services/visitReminderNative';
import { toReminderPlace } from './src/services/nearbyReminder';
import type { AiQuota, MeResponse, Place, PublicAuthConfig } from './src/api/types';
import { AdBannerSlot } from './src/components/AdBannerSlot';
import { AppText as Text } from './src/components/AppText';
import { EdgeSwipeBack } from './src/components/EdgeSwipeBack';
import { AdFreeSheet } from './src/components/AdFreeSheet';
import { AiQuotaSheet } from './src/components/AiQuotaSheet';
import { clearCaptureRetry, rememberCaptureRetry, takeCaptureRetry } from './src/utils/captureRetry';
import { OnboardingGuide } from './src/components/OnboardingGuide';
import { PasteLinkSheet } from './src/components/PasteLinkSheet';
import { PlaceFolderSheet } from './src/components/PlaceFolderSheet';
import { PressableScale } from './src/components/PressableScale';
import { ScreenEnter } from './src/components/ScreenEnter';
import { SplashIntro } from './src/components/splash/SplashIntro';
import { useMeta } from './src/hooks/useMeta';
import { usePlaces } from './src/hooks/usePlaces';
import { useShareReceiver } from './src/hooks/useShareReceiver';
import { AccountScreen } from './src/screens/AccountScreen';
import { ExploreScreen } from './src/screens/ExploreScreen';
import { AnalysisInboxScreen } from './src/screens/AnalysisInboxScreen';
import { CaptureBatchScreen } from './src/screens/CaptureBatchScreen';
import { FoldersScreen } from './src/screens/FoldersScreen';
import { SharedFolderScreen } from './src/screens/SharedFolderScreen';
import { HomeScreen } from './src/screens/HomeScreen';
import { LoginScreen } from './src/screens/LoginScreen';
import { PlaceDetailScreen } from './src/screens/PlaceDetailScreen';
import { RankingScreen } from './src/screens/RankingScreen';
import { RecommendationScreen } from './src/screens/RecommendationScreen';
import { RecapScreen } from './src/screens/RecapScreen';
import { ThemeScreen } from './src/screens/ThemeScreen';
import { PartyScreen } from './src/screens/PartyScreen';
import { Snackbar, type SnackbarTone } from './src/components/Snackbar';
import { AppDialog } from './src/components/AppDialog';
import { registerToastHandler } from './src/services/appFeedback';
import { readViewState, writeViewState, type SavedViewState } from './src/services/viewState';
import { clearSmartReminders, refreshSmartReminders } from './src/services/smartReminderNative';
import { DELETE_UNDO_MS, deleteRestoredNotice, deletedNotice } from './src/utils/userCopy';
import { RoutePlannerScreen, type RoutePlannerDraft } from './src/screens/RoutePlannerScreen';
import { ReminderSettingsScreen } from './src/screens/ReminderSettingsScreen';
import { ShareConfirmScreen } from './src/screens/ShareConfirmScreen';
import { ShareMapScreen } from './src/screens/ShareMapScreen';
import { SharedMapScreen } from './src/screens/SharedMapScreen';
import { SharedPlaceScreen } from './src/screens/SharedPlaceScreen';
import { shadow, spacing, typography } from './src/theme';
import type { ThemeColors } from './src/theme/dark';
import { ThemeProvider, useTheme } from './src/hooks/useTheme';
import { hapticLight } from './src/services/haptics';
import { MotionSettingsProvider } from './src/hooks/useMotionSettings';
import { ADMOB_ENABLED, AUTH_REDIRECT_URIS, GOOGLE_CLIENT_ID, KAKAO_CLIENT_ID, NAVER_CLIENT_ID } from './src/config';
import { AD_FREE_PRICE_LABEL, AD_FREE_PRODUCT_ID, isStorePurchaseAvailable, purchaseProviderForPlatform, requestAdFreePurchase } from './src/services/monetization';
import { watchRewardedForQuota } from './src/services/aiQuota';
import { initializeAds, isAdsAvailable, showRewardedAd } from './src/services/adsNative';
import { clearPendingAdFreePurchase, finalizeAdFreePurchase, initializeIap, reconcilePendingAdFreePurchase, restoreAdFreeReceipt, setAdFreeAccountTokenSource, setLateAdFreePurchaseHandler, warmAdFreeAccountToken } from './src/services/iap';
import { parseCollectionDeepLink, parseFolderDeepLink, parseInviteDeepLink, parsePlaceDeepLink, parseSharedPlaceDeepLink } from './src/utils/deepLink';
import { parseQuickCaptureDeepLink } from './src/utils/quickCapture';
import { clearWidgetSnapshot, peekPendingShares, removePendingShares, syncWidgetSnapshot, type PendingShare } from './src/services/widgetBridge';
import { itemsWithFolder, itemsWithoutFolder, promoteGuestShares, resolvePendingFolder, splitPendingShares } from './src/services/pendingShareQueue';
import { clearPlaceCache } from './src/services/placeCache';
import { clearPendingInvite, loadPendingInvite, savePendingInvite } from './src/services/pendingInvite';
import { parseSharedIntent } from './src/utils/shareInput';
import { confirmAction } from './src/utils/confirmAction';
import { getNearbyReminderService } from './src/services/nearbyReminderNative';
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
import { getViewerKey } from './src/services/viewerKey';
import { hasUnreadAnalysisResult } from './src/services/analysisQueue';
import { preventNativeSplashAutoHide } from './src/services/splashScreen';

// 네이티브 스플래시(흰 바탕 + 땅콩)를 JS 첫 화면(SplashIntro)이 그려질 때까지 붙잡아 둔다.
preventNativeSplashAutoHide();

type Tab = 'home' | 'saved' | 'explore' | 'rankings' | 'recommend';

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
  const startupCurrent = useRef(true);
  const sessionOwner = auth.status === 'signedIn' ? auth.session.user.id : null;
  const { meta, reload: reloadMeta } = useMeta(api, sessionOwner);
  const [publicAuth, setPublicAuth] = useState<PublicAuthConfig | null>(null);
  const isAnonymous = auth.status === 'anonymous';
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
  useEffect(() => { if (revision > 0) reloadMeta(); }, [revision, reloadMeta]);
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
  // 동선 짜기(핀맵 보완): 저장한 곳 2곳 이상으로 코스를 만든다.
  const [routeOpen, setRouteOpen] = useState(false);
  // AI 코스 입구(#54)로 열면 'ai' 탭부터 보여 준다.
  const [routeInitialTab, setRouteInitialTab] = useState<'mine' | 'ai'>('mine');
  const [routePlaces, setRoutePlaces] = useState<Place[]>([]);
  // 나의 기록(#19) · 테마 지도(#29).
  const [recapOpen, setRecapOpen] = useState(false);
  const [themeId, setThemeId] = useState<string | null>(null);
  const routeDraft = useRef<RoutePlannerDraft | null>(null);
  const rememberRouteDraft = useCallback((draft: RoutePlannerDraft | null) => { routeDraft.current = draft; }, []);
  // 파티(모임): 초대 코드로 같이 고르고 투표한다.
  const [partyOpen, setPartyOpen] = useState(false);
  const [partyCode, setPartyCode] = useState<string | null>(null);
  // 초대 링크로 들어왔을 때 로그인 화면에 보여 줄 한 줄.
  const [inviteNotice, setInviteNotice] = useState<string | null>(null);
  // 초대(추천코드·파티)는 로그인 뒤 한 번만 뒤에서 처리한다.
  const inviteSettled = useRef(false);
  // 캡처로 담기(Central Save + 피드맵): 스크린샷 최대 10장을 한 번에.
  const [captureOpen, setCaptureOpen] = useState(false);
  // 계정 시트를 닫은 **뒤에** 광고 제거 시트를 연다(iOS 에서 Modal 을 같은 프레임에
  // 갈아끼우면 빈 모달 창이 남아 터치를 삼키는 문제).
  const [afterSettings, setAfterSettings] = useState<"adFree" | "guide" | "link" | null>(null);
  // 게스트가 로그인해 저장한 장소를 이어가는 화면(설정 → 계정 이어가기).
  const [linkLoginOpen, setLinkLoginOpen] = useState(false);
  // 공유 지도에서 비로그인 열람자를 구분하는 기기 키.
  const [viewerKey, setViewerKey] = useState<string | null>(null);
  const [remindersOpen, setRemindersOpen] = useState(false);
  // '내 주변'을 열 때 처음 보여 줄 면(주변 행사 입구, #15).
  const [remindersKind, setRemindersKind] = useState<'food' | 'events'>('food');
  // 한 줄 안내(스낵바): 성공·실패·되돌리기(#39). 시스템 알림창 대신 앱 톤으로.
  const [snackbar, setSnackbar] = useState<{ id: number; message: string; tone: SnackbarTone; actionLabel?: string; onAction?: () => void } | null>(null);
  const [foldersOpen, setFoldersOpen] = useState(false);
  const [folderPlace, setFolderPlace] = useState<Place | null>(null);
  const [sharedFolderCode, setSharedFolderCode] = useState<string | null>(null);
  const [sharedSlug, setSharedSlug] = useState<string | null>(null);
  // 공유된 장소 하나(pinmap://p/{slug}) — 링크로 들어온 사람에게 그 장소만 보여 준다.
  const [sharedPlaceSlug, setSharedPlaceSlug] = useState<string | null>(null);
  const [remindersEnabled, setRemindersEnabled] = useState(false);
  const [pendingNotificationUrl, setPendingNotificationUrl] = useState<string | null>(null);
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
  // 캡처 화면에서 한도에 막힌 '읽기'를 보관했다가, 광고 보상 뒤 자동으로 다시 돌린다(2차 점검 F4).
  const pendingCaptureRetry = useRef<(() => void) | null>(null);
  // 공유 확장이 오프라인·로그아웃 때 보관한 링크를 로그인 상태에서 이어서 보낸다(2차 점검 F3).
  // 동시에 두 번 돌지 않게 진행 중인 드레인을 기억한다(3차 점검 #3).
  const pendingDrain = useRef<Promise<void> | null>(null);
  // 스토어 결제 어댑터(광고 제거)가 준비됐는지. Expo Go·웹에서는 끝까지 false.
  const [iapReady, setIapReady] = useState(isStorePurchaseAvailable());
  // 계정(issue #4): 로그인 세션·계정 시트·로그인 화면 안내.
  const [accountOpen, setAccountOpen] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  // 첫 사용 안내는 인증이 끝난 뒤에만 열린다.
  const [guideOpen, setGuideOpen] = useState(false);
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
    setRouteOpen(false);
    setCaptureOpen(false);
    setPartyOpen(false);
    setShareMapOpen(false);
    setRemindersOpen(false);
    setFoldersOpen(false);
    setFolderPlace(null);
    setSharedSlug(null);
    setSharedFolderCode(null);
    setGuideOpen(false);
    showSavedOnMap(place);
  }, [showSavedOnMap]);
  const share = useShareReceiver(api, handleFolderLink, {
    enabled: auth.status === 'signedIn',
    ownerKey: auth.status === 'signedIn' ? auth.session.user.id : null,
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
  const reminders = useMemo(() => getNearbyReminderService(), []);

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
  // 안드로이드 기기 뒤로가기: 전체화면(상세·공유·동선·캡처·공유 지도·알림)은 각 화면이
  // `useAndroidBack` 으로 스스로 닫는다. 여기서는 홈이 아닌 탭에서 홈 탭으로만 돌리고,
  // 홈에서는 기본 동작(앱 나가기)을 그대로 둔다.
  const tabRef = useRef<Tab>(tab);
  tabRef.current = tab;
  useEffect(() => {
    if (Platform.OS !== 'android') return undefined;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (tabRef.current === 'home') return false;
      setTab(tabRef.current === 'rankings' || tabRef.current === 'recommend' ? 'explore' : 'home');
      return true;
    });
    return () => subscription.remove();
  }, []);

  const signedIn = auth.status === 'signedIn';
  const ownerId = auth.status === 'signedIn' ? auth.session.user.id : null;
  const sessionReady = auth.status !== 'booting';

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
      setTab(saved.tab);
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
  useEffect(() => {
    if (!sessionReady) return;
    void clearRetiredVisitReminders().catch(() => undefined);
    if (!ownerId) {
      setRemindersEnabled(false);
      void reminders.setEnabled(false).catch(() => undefined);
    }
  }, [ownerId, reminders, sessionReady]);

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
    }, 2500);
    void restoreSession(api, storage, { isCurrent: () => !cancelled && !settled && startupCurrent.current })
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
      if (!cancelled && !seen) setGuideOpen(true);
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
        setRouteOpen(false);
        setRoutePlaces([]);
        routeDraft.current = null;
        setAnalysisInboxOpen(false);
        setAdFree(false);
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
      setAuth({ status: 'signedIn', session });
      setAuthNotice(null);
      setAdFree(Boolean(session.user.ad_free));
      setRevision((value) => value + 1);
      return null;
    } catch (error) {
      return toUserMessage(error);
    }
  }, [api, storage]);

  const resetToAnonymous = useCallback((notice: string | null) => {
    startupCurrent.current = false;
    const owner = auth.status === 'signedIn' ? auth.session.user.id : null;
    // 위젯에 남은 이름이 다음 사람에게 보이지 않게 지운다(#52).
    void clearWidgetSnapshot(api.baseUrl, owner);
    // 공유 기기에서 이전 사용자의 장소 이름 알림·지오펜스·캐시가 남지 않게 지운다(2차 점검 F7).
    if (owner) void clearPlaceCache(AsyncStorage, api.baseUrl, owner);
    void getNearbyReminderService().stopGeofencing();
    void clearSmartReminders();
    clearCaptureRetry(pendingCaptureRetry);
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
    setRemindersOpen(false);
    setRouteOpen(false);
    setRoutePlaces([]);
    routeDraft.current = null;
    setCaptureOpen(false);
    setPartyOpen(false);
    setPartyCode(null);
    inviteSettled.current = false;
    setSharedSlug(null);
    setSharedFolderCode(null);
    setFoldersOpen(false);
    setTab('home');
    setAuthNotice(notice);
    setAuth({ status: 'anonymous' });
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
    try {
      await api.startPlaceAnalysis({
        url: item.url,
        text: item.text || null,
        idempotency_key: item.idempotency_key,
        folder_id: folderId,
        // iOS 공유는 서버가 접수할 때와 같은 규칙으로 **수동 저장**이다(7차 점검).
        // 장소를 확실히 찾았어도 '저장'을 누르기 전에는 핀이 생기면 안 된다.
        manual_save: true,
      });
      await removePendingShares([item.idempotency_key]);
      return true;
    } catch {
      // 오프라인·서버 오류·토큰 만료: 큐에 그대로 두고 다음(앱 복귀·다음 실행)에 다시 보낸다.
      return false;
    }
  }, [api]);

  /** 저장해 둔 폴더가 사라졌을 때: 링크를 버리지 않고 '폴더 없이 담기'를 물은 뒤 보낸다. */
  const askSendWithoutFolder = useCallback((item: PendingShare) => {
    confirmAction({
      title: '폴더를 찾을 수 없어요',
      message: '공유할 때 고른 폴더가 없어졌어요. 폴더 없이 담고, 저장할 때 폴더를 다시 고를 수 있어요.',
      confirmLabel: '폴더 없이 담기',
      cancelLabel: '나중에',
      destructive: false,
      onConfirm: () => { void sendPendingShare(item, null); },
    });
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
      const resolved = resolvePendingFolder(item, folderIds);
      if (resolved.missing) {
        askSendWithoutFolder(item);
        continue;
      }
      await sendPendingShare(item, resolved.folderId);
    }
  }, [api, askSendWithoutFolder, sendPendingShare]);

  /**
   * 게스트 → 로그인 '이어가기' 성공: 게스트 계정으로 쌓인 대기 링크를 새 계정으로 보낸다(6차 점검 G).
   *
   * 서버는 게스트 장소를 새 계정으로 옮겼지만, 공유 확장 큐 항목에는 옛 게스트 id가 남아
   * '다른 계정 것'으로 분류돼 영원히 보내지지 않았다. 이어가기 전 계정 id 를 알면 그 항목만
   * 새 세션으로 바로 보낸다(큐 전체를 지우지 않고, 실패한 항목은 큐에 남겨 다시 시도한다).
   */
  const migrateGuestPendingShares = useCallback(async (guestAccountId: string, newAccountId: string) => {
    try {
      const queued = await peekPendingShares();
      const targets = promoteGuestShares(queued, guestAccountId, newAccountId);
      if (targets.length === 0) return;
      await sendQueuedShares(targets);
    } catch {
      // 읽기 실패: 항목은 큐에 그대로 남는다(다음 앱 복귀 때 다시 시도).
    }
  }, [sendQueuedShares]);

  /** 게스트 → 로그인 이어가기가 끝났을 때: 새 계정 세션으로 바꾸고 이관 숫자를 알린다. */
  const finishLink = useCallback(
    (result: GuestLinkResult) => {
      // 이어가기 전 세션(게스트)의 id — 공유 확장 큐 항목이 이 계정으로 쌓여 있다(6차 점검 G).
      const guestId = auth.status === 'signedIn' ? auth.session.user.id : null;
      startupCurrent.current = false;
      setAuth({ status: 'signedIn', session: result.session });
      setAuthNotice(null);
      setAdFree(Boolean(result.session.user.ad_free));
      setRevision((value) => value + 1);
      setLinkLoginOpen(false);
      setAccountOpen(false);
      if (guestId) void migrateGuestPendingShares(guestId, result.session.user.id);
      Alert.alert('장소를 이어왔어요', linkMessage(result.linked));
    },
    [auth, migrateGuestPendingShares],
  );

  const handleLinkApple = useCallback(async (): Promise<string | null> => {
    try {
      const result = await linkWithApple(api, storage, apple);
      if (result) finishLink(result);
      return null;
    } catch (error) {
      return toUserMessage(error);
    }
  }, [api, apple, finishLink, storage]);

  const handleLinkGoogle = useCallback(async (): Promise<string | null> => {
    try {
      const result = await linkWithGoogle(api, storage, google);
      if (result) finishLink(result);
      return null;
    } catch (error) {
      return toUserMessage(error);
    }
  }, [api, finishLink, google, storage]);

  const handleLinkKakao = useCallback(async (): Promise<string | null> => {
    try {
      const result = await linkWithKakao(api, storage, kakao);
      if (result) finishLink(result);
      return null;
    } catch (error) {
      return toUserMessage(error);
    }
  }, [api, finishLink, kakao, storage]);

  const handleLinkNaver = useCallback(async (): Promise<string | null> => {
    try {
      const result = await linkWithNaver(api, storage, naver);
      if (result) finishLink(result);
      return null;
    } catch (error) {
      return toUserMessage(error);
    }
  }, [api, finishLink, naver, storage]);

  /** 로그인 전(계정 정보 없는) 공유: 자동으로 보내지 않고 한 번 물어본다. */
  const askImportLegacyShares = useCallback((items: PendingShare[]) => {
    if (items.length === 0) return;
    confirmAction({
      title: `로그인 전에 공유한 링크가 ${items.length}개 있어요`,
      message: '지금 계정으로 이어서 담을까요? 다른 계정에서 공유한 링크는 건드리지 않아요.',
      confirmLabel: '이 계정으로 담기',
      cancelLabel: '그냥 두기',
      destructive: false,
      onConfirm: () => {
        void (async () => {
          for (const item of items) await sendPendingShare(item, item.collection_id ?? null);
        })();
      },
    });
  }, [sendPendingShare]);

  const drainPendingShares = useCallback(() => {
    if (auth.status !== 'signedIn') return;
    if (pendingDrain.current) return; // 진행 중이면 겹쳐 돌지 않는다(중복 전송 방지).
    const accountId = auth.session.user.id;
    pendingDrain.current = (async () => {
      const queued = await peekPendingShares();
      if (queued.length === 0) return;
      const { mine, legacy } = splitPendingShares(queued, accountId);
      // 폴더를 고르지 않은 링크는 폴더 목록을 기다리지 않고 바로 분석을 다시 시작한다.
      await sendQueuedShares(mine);
      if (legacy.length > 0 && !legacySharesAsked.current) {
        legacySharesAsked.current = true;
        askImportLegacyShares(legacy);
      }
    })().finally(() => {
      pendingDrain.current = null;
    });
  }, [askImportLegacyShares, auth, sendQueuedShares]);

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

  // 캡처 화면이 닫히거나 언마운트되면 보관해 둔 재시도를 버린다(6차 점검 D).
  // 뒤로가기·강제 언마운트처럼 onClose를 거치지 않는 닫힘도 여기서 정리된다.
  useEffect(() => {
    if (!captureOpen) clearCaptureRetry(pendingCaptureRetry);
  }, [captureOpen]);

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
      const captureRetry = takeCaptureRetry(pendingCaptureRetry);
      if (captureRetry) captureRetry();
      else await share.retry();
    }
  }, [api, quotaRewarding, share]);

  /** 한도 시트에서 '광고 제거'를 고르면 구매 시트로 넘긴다(iOS Modal 겹침을 피해 한 박자 늦게). */
  const openAdFreeFromQuota = useCallback(() => {
    setQuotaSheetOpen(false);
    setTimeout(() => setAdFreeOpen(true), 240);
  }, []);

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

  // 근처 알림(issue #12): 설정을 읽고, 알림을 누르면 그 장소 상세를 연다.
  useEffect(() => {
    let cancelled = false;
    void reminders.init().then(() => {
      if (!cancelled) setRemindersEnabled(reminders.getSettings().enabled);
    });
    const unsubscribe = reminders.onNotificationResponse((url) => setPendingNotificationUrl(url));
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [reminders]);

  // 알림으로 앱이 켜져도 세션 복원 전에는 인증 API를 호출하지 않는다.
  const dismissShare = share.dismiss;
  useEffect(() => {
    if (!signedIn || !pendingNotificationUrl) return undefined;
    const parsed = parsePlaceDeepLink(pendingNotificationUrl);
    if (!parsed) { setPendingNotificationUrl(null); return undefined; }
    let active = true;
    void api.getPlace(parsed.placeId).then((place) => {
      if (!active) return;
      dismissShare();
      setCaptureOpen(false);
      setPartyOpen(false);
      setShareMapOpen(false);
      setRemindersOpen(false);
      setSharedSlug(null);
      setSharedFolderCode(null);
      setPasteOpen(false);
      setAccountOpen(false);
      setAfterSettings(null);
      setAdFreeOpen(false);
      setSelected(place);
      setTab('home');
      setPendingNotificationUrl(null);
    }).catch((error) => {
      if (!active) return;
      setPendingNotificationUrl(null);
      Alert.alert('장소를 열지 못했어요', toUserMessage(error));
    });
    return () => { active = false; };
  }, [api, dismissShare, pendingNotificationUrl, signedIn]);

  // 저장 장소가 바뀌거나 앱으로 돌아오면 최신 위치에 가까운 장소를 다시 고른다.
  useEffect(() => {
    if (!remindersEnabled || !signedIn) return;
    let cancelled = false;
    let places: ReturnType<typeof toReminderPlace>[] | null = null;
    const sync = () => {
      if (cancelled || !places) return;
      void reminders.syncGeofences(places).then(() => {
        if (!cancelled) setRemindersEnabled(reminders.getSettings().enabled);
      }).catch(() => undefined);
    };
    void api.listPlaces({ limit: 500 }).then((response) => {
      places = response.items.map(toReminderPlace);
      sync();
    }).catch(() => undefined);
    const subscription = AppState.addEventListener('change', (next) => { if (next === 'active') sync(); });
    return () => {
      cancelled = true;
      subscription.remove();
    };
  }, [api, reminders, remindersEnabled, revision, signedIn]);

  // 공유 링크로 들어오면 지도나 폴더 미리보기를 연다.
  const incomingUrl = Linking.useURL();
  useEffect(() => {
    let active = true;
    const open = (url: string | null) => {
      if (!active || handleFolderLink(url)) return;
      // 위젯의 '담기'·'캡처' 버튼(#52). 로그인 전이면 상태만 남겨 두고, 로그인 뒤에 이어서 연다.
      const quick = parseQuickCaptureDeepLink(url);
      if (quick) {
        setShareMapOpen(false);
        setSharedSlug(null);
        setSharedFolderCode(null);
        setSelected(null);
        setTab('home');
        if (quick.kind === 'capture') {
          setCaptureOpen(true);
        } else if (quick.text) {
          setQuickCapture(quick);
        } else {
          setAddSearchQuery(null);
          setPasteOpen(true);
        }
        return;
      }
      // 공유된 장소 하나(/p/{slug} → pinmap://p/{slug}): 그 장소 미리보기를 연다.
      const sharedPlace = parseSharedPlaceDeepLink(url);
      if (sharedPlace) {
        openSharedPlace(sharedPlace.slug);
        return;
      }
      // 홈 위젯에서 저장한 장소를 누르면 `pinmap://p/{place.id}`(`pl_...`)로 온다.
      // 슬러그 문자집합과 겹치지 않는 id라 위 공유 장소 해석이 실패하고, 예전에는 앱만 열렸다.
      // 알림과 같은 경로로 장소 상세를 연다(5차 점검 F4).
      if (parsePlaceDeepLink(url)) {
        setPendingNotificationUrl(url);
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
  }, [handleFolderLink, openSharedPlace, pendingOAuth, storage]);

  // 위젯·퀵캡처 딥링크(#52): 위젯이 넘긴 링크·문장을 담기 흐름으로 넘긴다.
  const [quickCapture, setQuickCapture] = useState<{ kind: 'link' | 'capture'; text: string | null } | null>(null);
  // 위젯이 함께 넘긴 링크·문장: 로그인된 상태에서 담기 시트를 닫고 바로 추출을 시작한다.
  useEffect(() => {
    if (!signedIn || !quickCapture) return;
    const text = quickCapture.text;
    setQuickCapture(null);
    if (!text) return;
    setPasteOpen(false);
    setSelected(null);
    void share.openPayload(parseSharedIntent({ text, webUrl: text }));
    // share 는 매 렌더 새 객체라 의존성에 넣지 않는다(리스너 중복 등록 방지).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quickCapture, signedIn]);

  // 위젯 데이터(#52): 저장·삭제·로그인 때마다 최근 4곳·개수를 다시 써 둔다. 위젯이 없으면 저장만.
  useEffect(() => {
    if (!sessionReady) return;
    const visited = basePlaces.places.filter((place) => place.visited ?? place.status === 'visited').length;
    void syncWidgetSnapshot({
      baseUrl: api.baseUrl,
      ownerId,
      places: basePlaces.places,
      total: basePlaces.matched ?? basePlaces.places.length,
      visited,
      signature: String(revision),
    }).catch(() => undefined);
  }, [api.baseUrl, basePlaces.matched, basePlaces.places, ownerId, revision, sessionReady]);

  // 초대 링크(pinmap://party/{code}?ref=PN-AB3K, https://…/join?ref=…)는 로그인 전에 잡아 둔다.
  useEffect(() => {
    const invite = parseInviteDeepLink(incomingUrl);
    if (!invite) return;
    void savePendingInvite(AsyncStorage, {
      partyCode: invite.party?.code,
      referralCode: invite.referral?.code,
    });
    setInviteNotice(
      invite.party
        ? '초대받은 파티가 있어요. 1초 만에 들어가 함께 골라요!'
        : '친구 추천코드가 도착했어요. 시작하면 둘 다 7일 패스!',
    );
    if (signedIn) {
      inviteSettled.current = false;
      setPartyCode(invite.party?.code ?? null);
      setPartyOpen(true);
    }
  }, [incomingUrl, signedIn]);

  // 로그인 직후(1초 진입): 초대 링크가 있으면 추천 적용·파티 참여를 뒤에서 조용히 끝낸다.
  useEffect(() => {
    if (!signedIn || inviteSettled.current) return;
    inviteSettled.current = true;
    void (async () => {
      const pending = await loadPendingInvite(AsyncStorage);
      if (!pending) return;
      if (pending.referralCode) {
        try {
          await api.applyReferral(pending.referralCode);
        } catch {
          /* 이미 적용했거나 없는 코드 — 로그인은 그대로 둔다. */
        }
      }
      if (pending.partyCode) {
        try {
          await api.joinParty(pending.partyCode);
        } catch {
          /* 파티가 사라졌어도 지도는 열린다. */
        }
        setPartyCode(pending.partyCode);
        setPartyOpen(true);
      }
      await clearPendingInvite(AsyncStorage);
      setInviteNotice(null);
    })();
  }, [api, signedIn]);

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

  const openAdd = (searchQuery: string | null = null) => {
    setAddSearchQuery(searchQuery);
    setPasteOpen(true);
  };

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

  /** 캡처 일괄 담기에서 "이미 있던 곳"을 지도에서 연다(서버에서 장소를 받아 핀을 세운다). */
  const openSavedPlaceById = useCallback(async (id: string) => {
    try {
      const place = await api.getPlace(id);
      setCaptureOpen(false);
      showSavedOnMap(place);
    } catch {
      // 목록에서 지워진 곳이면 조용히 무시한다(화면은 그대로).
    }
  }, [api, showSavedOnMap]);

  // 한 줄 안내(스낵바). 같은 문구가 연달아 와도 다시 보이도록 id 를 올린다.
  const snackbarTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showSnackbar = useCallback(
    (
      message: string,
      options: { tone?: SnackbarTone; actionLabel?: string; onAction?: () => void; durationMs?: number } = {},
    ) => {
      if (snackbarTimer.current) clearTimeout(snackbarTimer.current);
      const id = Date.now();
      setSnackbar({
        id, message, tone: options.tone ?? 'info',
        actionLabel: options.actionLabel, onAction: options.onAction,
      });
      snackbarTimer.current = setTimeout(() => {
        setSnackbar((current) => (current?.id === id ? null : current));
      }, options.durationMs ?? 2600);
    },
    [],
  );
  useEffect(() => () => {
    if (snackbarTimer.current) clearTimeout(snackbarTimer.current);
  }, []);

  // 어느 화면에서든 부르는 한 줄 안내(#36)를 이 스낵바로 모은다.
  useEffect(() => registerToastHandler((message, options) => showSnackbar(message, options)), [showSnackbar]);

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

  // 스마트 리마인더(#51): 2주 넘은 안 간 곳·주말·파티 D-1을 기기 로컬 알림으로 예약한다.
  useEffect(() => {
    if (!sessionReady || !ownerId) return undefined;
    let active = true;
    const timer = setTimeout(() => {
      void api.listParties()
        .then((result) => (active ? result.items : []))
        .catch(() => [])
        .then((items) => {
          if (!active) return;
          void refreshSmartReminders({
            places: basePlaces.places,
            parties: items.map((party) => ({ code: party.invite_code, title: party.title ?? null, meet_date: party.meet_date ?? null })),
          }).catch(() => undefined);
        });
    }, 4000);
    return () => { active = false; clearTimeout(timer); };
  }, [ownerId, sessionReady, revision, basePlaces.places]);

  /** 목록·지도에서 즉시 숨긴다(서버 삭제는 되돌리기 시간이 지난 뒤). */
  const hidePlaceEverywhere = useCallback((id: string) => {
    setDeletedPlaceIds((current) => new Set(current).add(id));
    setMapFocusId((current) => (current === id ? null : current));
    setMapFocusPlace((current) => current?.id === id ? null : current);
    setSelected((current) => (current && current.id === id ? null : current));
  }, []);

  // 장소 삭제 5초 되돌리기(#10): 화면에서는 바로 사라지지만, 5초 안에 누르면 서버에 지우지 않는다.
  // (이 시간이 지나면 실제 DELETE — 앱을 그 사이에 끄면 지워지지 않는다. 카드에 그 사실을 알린다.)
  const pendingDelete = useRef<{ timer: ReturnType<typeof setTimeout>; place: Place } | null>(null);
  const undoDelete = useCallback(() => {
    const pending = pendingDelete.current;
    if (!pending) return;
    clearTimeout(pending.timer);
    pendingDelete.current = null;
    setDeletedPlaceIds((current) => {
      const next = new Set(current);
      next.delete(pending.place.id);
      return next;
    });
    setRevision((value) => value + 1);
    showSnackbar(deleteRestoredNotice(pending.place.name), { tone: 'success' });
  }, [showSnackbar]);

  const handleDeleteRequest = useCallback(
    (place: Place) => {
      hidePlaceEverywhere(place.id);
      const timer = setTimeout(() => {
        pendingDelete.current = null;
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
      pendingDelete.current = { timer, place };
      showSnackbar(deletedNotice(place.name), {
        actionLabel: '되돌리기', onAction: undoDelete, durationMs: DELETE_UNDO_MS,
      });
    },
    [api, hidePlaceEverywhere, showSnackbar, undoDelete],
  );

  const handleDeleted = useCallback((id: string) => {
    hidePlaceEverywhere(id);
    setRevision((value) => value + 1);
  }, [hidePlaceEverywhere]);

  // 인트로는 준비(세션 복원)가 끝나면 최소 인사 시간을 채운 뒤 부드럽게 사라진다.
  const splash = introDone ? null : (
    <SplashIntro leaving={auth.status !== 'booting'} onFinish={() => setIntroDone(true)} />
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
            notice={inviteNotice ?? authNotice}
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
    if (afterSettings === 'adFree') setAdFreeOpen(true);
    if (afterSettings === 'guide') setGuideOpen(true);
    if (afterSettings === 'link') setLinkLoginOpen(true);
  };

  const openFromSettings = (screen: 'adFree' | 'guide' | 'link') => {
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
    !foldersOpen &&
    !remindersOpen &&
    !routeOpen &&
    !captureOpen &&
    !partyOpen &&
    !recapOpen &&
    !themeId;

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

  const renderHome = (inSaved: boolean, visible: boolean) => (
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
      onStartLink={() => openAdd(null)}
      onShareMap={() => setShareMapOpen(true)}
      onOpenFolders={() => setFoldersOpen(true)}
      onOpenPlaceFolders={setFolderPlace}
      onOpenRoute={(places) => { routeDraft.current = null; setRouteInitialTab('mine'); setRoutePlaces(places); setRouteOpen(true); }}
      onOpenCourse={() => { routeDraft.current = null; setRouteInitialTab('ai'); setRoutePlaces([]); setRouteOpen(true); }}
      onResumeRoute={routeDraft.current ? () => {
        setRoutePlaces(routeDraft.current?.places.filter((place) => !deletedPlaceIds.has(place.id)) ?? []);
        setRouteOpen(true);
      } : undefined}
      onOpenExplore={() => setTab('explore')}
      onOpenParty={() => { setPartyCode(null); setPartyOpen(true); }}
      onOpenCapture={() => setCaptureOpen(true)}
      onOpenNearbyEvents={() => { setRemindersKind('events'); setRemindersOpen(true); }}
      onOpenSettings={() => setAccountOpen(true)}
      focusPlaceId={inSaved ? null : mapFocusId}
      focusPlace={inSaved ? null : mapFocusPlace}
      rememberedCamera={inSaved ? undefined : mapCamera.current}
      onRememberCamera={(camera) => { mapCamera.current = camera; persistViewState({ camera }); }}
      onFocusHandled={() => { setMapFocusId(null); setMapFocusPlace(null); }}
      startInSaved={inSaved}
      folderId={inSaved ? savedFolderId : mapFolderId}
      onFolderChange={inSaved ? setSavedFolderId : setMapFolderId}
      savedFolderOpen={savedFolderOpen}
      onSavedFolderOpenChange={setSavedFolderOpen}
      analysisResultCount={analysisResultCount}
      onOpenAnalysis={() => { setAnalysisInboxOpen(true); void share.refreshResults(); }}
      onShowPlaceOnMap={(place) => {
        if (inSaved) setMapFolderId(savedFolderId);
        showSavedOnMap(place);
      }}
      onMapPlaceSaved={() => setRevision((value) => value + 1)}
      initialFilters={initialFilters}
      onFiltersChange={(filters) => {
        filtersRef.current = filters;
        persistViewState();
      }}
    />
  );

  return (
    <View style={styles.root}>
      <View style={styles.tabContent}
        accessibilityElementsHidden={share.isActive || Boolean(selected)}
        importantForAccessibility={share.isActive || selected ? 'no-hide-descendants' : 'auto'}
        pointerEvents={share.isActive || selected ? 'none' : 'auto'}>
      <View style={styles.tabContent}>
      {/* 탭이나 전체 화면을 오갈 때 기본 화면의 지도와 목록 위치를 유지한다. */}
      <View style={StyleSheet.absoluteFill}
        pointerEvents={showTabs && tab === 'home' ? 'auto' : 'none'}
        accessibilityElementsHidden={!showTabs || tab !== 'home'}
        importantForAccessibility={showTabs && tab === 'home' ? 'auto' : 'no-hide-descendants'}>
        {renderHome(false, showTabs && tab === 'home')}
      </View>
      {savedTabVisited || tab === 'saved' ? (
        <View style={[styles.tabContent, (!showTabs || tab !== 'saved') && styles.hiddenScreen]}
          accessibilityElementsHidden={!showTabs || tab !== 'saved'}
          importantForAccessibility={showTabs && tab === 'saved' ? 'auto' : 'no-hide-descendants'}>
          {renderHome(true, showTabs && tab === 'saved')}
        </View>
      ) : null}
      {sharedPlaceSlug ? (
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
      ) : captureOpen ? (
        <EdgeSwipeBack onBack={() => setCaptureOpen(false)}>
          <ScreenEnter variant="push">
            <CaptureBatchScreen
              api={api}
              tagVocabulary={meta?.tags ?? []}
              onClose={() => {
                // 닫힌 캡처는 이후 광고 보상 재시도를 가로채지 않는다(6차 점검 D).
                clearCaptureRetry(pendingCaptureRetry);
                setCaptureOpen(false);
              }}
              onSaved={() => setRevision((value) => value + 1)}
              onOpenPlace={(id) => void openSavedPlaceById(id)}
              onQuotaReached={(retry) => {
                // 광고를 보고 오면 막혔던 캡처 '읽기'를 그대로 다시 돌린다(F4).
                rememberCaptureRetry(pendingCaptureRetry, retry);
                setQuotaSheetOpen(true);
                void refreshQuota();
              }}
            />
          </ScreenEnter>
        </EdgeSwipeBack>
      ) : routeOpen ? (
        <>
          <EdgeSwipeBack onBack={() => setRouteOpen(false)} enabled={!selected}>
            <ScreenEnter variant="push" style={selected ? styles.hiddenScreen : undefined}>
              <RoutePlannerScreen
                api={api}
                revision={revision}
                initialPlaces={routePlaces}
                draft={routeDraft.current}
                initialTab={routeInitialTab}
                onDraftChange={rememberRouteDraft}
                active={!selected && !share.isActive}
                onClose={() => setRouteOpen(false)}
                onSaved={() => setRevision((value) => value + 1)}
                onOpenPlace={setSelected}
              />
            </ScreenEnter>
          </EdgeSwipeBack>
        </>
      ) : partyOpen ? (
        <EdgeSwipeBack onBack={() => { setPartyOpen(false); setPartyCode(null); }}>
          <ScreenEnter variant="push">
            <PartyScreen
              api={api}
              active={!share.isActive}
              initialCode={partyCode}
              viewerKey={viewerKey}
              onClose={() => {
                setPartyOpen(false);
                setPartyCode(null);
                setRevision((value) => value + 1);
              }}
              onChanged={() => setRevision((value) => value + 1)}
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
      ) : remindersOpen ? (
        <EdgeSwipeBack onBack={() => setRemindersOpen(false)}>
          <ScreenEnter variant="push">
            <ReminderSettingsScreen
              api={api}
              reminders={reminders}
              initialKind={remindersKind}
              onSaved={() => setRevision((value) => value + 1)}
              onClose={() => {
                setRemindersOpen(false);
                setRemindersKind('food');
                setRemindersEnabled(reminders.getSettings().enabled);
                setRevision((value) => value + 1);
              }}
              onSelectPlace={(place) => {
                setRemindersOpen(false);
                setSelected(place);
              }}
            />
          </ScreenEnter>
        </EdgeSwipeBack>
      ) : foldersOpen ? (
        <EdgeSwipeBack onBack={() => setFoldersOpen(false)}>
          <ScreenEnter variant="push">
            <FoldersScreen
              api={api}
              onClose={() => setFoldersOpen(false)}
              onSelectPlace={setSelected}
              onOpenSharedFolder={openSharedFolder}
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
      ) : recapOpen ? (
        <EdgeSwipeBack onBack={() => setRecapOpen(false)}>
          <ScreenEnter variant="push">
            <RecapScreen
              api={api}
              onClose={() => setRecapOpen(false)}
              onSelectPlace={setSelected}
            />
          </ScreenEnter>
        </EdgeSwipeBack>
      ) : themeId ? (
        <EdgeSwipeBack onBack={() => setThemeId(null)}>
          <ScreenEnter variant="push" replayKey={`theme:${themeId}`}>
            <ThemeScreen
              api={api}
              themeId={themeId}
              onClose={() => setThemeId(null)}
              onSelectPlace={setSelected}
              onSaved={() => setRevision((value) => value + 1)}
              onToast={(message) => showSnackbar(message, { tone: 'info' })}
            />
          </ScreenEnter>
        </EdgeSwipeBack>
      ) : tab === 'home' || tab === 'saved' ? null : (
        <View style={styles.tabContent}>
          <ScreenEnter variant="rise" replayKey={tab}>
            {tab === 'explore' ? (
              <ExploreScreen
                api={api}
                revision={revision}
                onClose={() => setTab('home')}
                onNearby={() => setRemindersOpen(true)}
                onRankings={() => setTab('rankings')}
                onRecommendations={() => setTab('recommend')}
                onOpenCourse={() => { routeDraft.current = null; setRouteInitialTab('ai'); setRoutePlaces([]); setRouteOpen(true); }}
                onOpenTheme={(id) => setThemeId(id)}
                onOpenCollection={(slug) => setSharedSlug(slug)}
                onSelectPlace={setSelected}
                onToast={(message) => showSnackbar(message, { tone: 'info' })}
                onSaved={() => setRevision((value) => value + 1)}
              />
            ) : tab === 'rankings' ? (
              <RankingScreen
                api={api}
                meta={meta}
                revision={revision}
                onBack={() => setTab('explore')}
                onSelectPlace={setSelected}
                onSaved={() => setRevision((value) => value + 1)}
              />
            ) : (
              <RecommendationScreen
                api={api}
                meta={meta}
                revision={revision}
                onBack={() => setTab('explore')}
                onSelectPlace={setSelected}
                adFree={adFree}
                onOpenAdFree={() => setAdFreeOpen(true)}
              />
            )}
          </ScreenEnter>
        </View>
      )}
      </View>

      {showTabs && ADMOB_ENABLED ? (
        <AdBannerSlot enabled={ADMOB_ENABLED} ready={adsReady} adFree={adFree} onUpgrade={() => setAdFreeOpen(true)} />
      ) : null}

      {showTabs ? (
        <View style={[styles.tabBar, { paddingBottom: insets.bottom + spacing.sm }]}>
          {(
            [
              { key: 'home', label: '지도', icon: 'map-outline', activeIcon: 'map' },
              { key: 'saved', label: '저장', icon: 'bookmark-outline', activeIcon: 'bookmark' },
            ] as const
          ).map((item) => {
            const on = tab === item.key;
            return (
              <PressableScale
                key={item.key}
                accessibilityRole="tab"
                accessibilityState={{ selected: on }}
                onPress={() => {
                  if (on) return;
                  if (item.key === 'saved') setSavedTabVisited(true);
                  hapticLight('select');
                  setTab(item.key);
                }}
                containerStyle={styles.tabSlot}
                style={styles.tabItem}
              >
                <View style={[styles.tabIcon, on && styles.tabIconOn]}>
                  <Ionicons name={on ? item.activeIcon : item.icon} size={21} color={on ? colors.accentDark : colors.inkFaint} />
                </View>
                <Text kind="tight" style={[styles.tabLabel, on ? styles.tabLabelOn : null]}>{item.label}</Text>
              </PressableScale>
            );
          })}
          {/* 담기: 앱의 주 행동 — 한 화면에 하나뿐인 강조 버튼 (탭이 아닌 플로팅 액션). */}
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel="땅콩 담기"
            onPress={() => { hapticLight('tap'); openAdd(); }}
            containerStyle={styles.tabSlot}
            style={styles.addTab}
          >
            <View style={styles.addTabIcon}>
              <Ionicons name="add" size={26} color={colors.onPrimary} />
            </View>
            <Text kind="tight" style={styles.addTabLabel}>담기</Text>
          </PressableScale>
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
        onOpenCapture={() => setCaptureOpen(true)}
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
      </Modal>
      <AccountScreen
        visible={accountOpen}
        onOpenRecap={() => { setAccountOpen(false); setRecapOpen(true); }}
        api={api}
        user={auth.session.user}
        adFree={adFree}
        priceLabel={meta?.monetization?.ad_free.price_label ?? AD_FREE_PRICE_LABEL}
        onClose={() => setAccountOpen(false)}
        onDismiss={finishSettingsNavigation}
        onOpenAdFree={() => openFromSettings('adFree')}
        onRestorePurchases={iapReady ? restorePurchases : undefined}
        onOpenGuide={() => openFromSettings('guide')}
        onLinkAccount={() => openFromSettings('link')}
        onEnableAnalysisAlerts={() => { void share.requestResultAlerts(); }}
        analysisAlertsEnabled={share.alertPermission === 'granted'}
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
        message={quotaMessage}
        onClose={() => {
          // 시트를 그냥 닫았으면 보관해 둔 캡처 재시도도 함께 버린다(6차 점검 D).
          clearCaptureRetry(pendingCaptureRetry);
          setQuotaSheetOpen(false);
        }}
        onWatchAd={() => void handleWatchRewardedQuota()}
        onBuyAdFree={openAdFreeFromQuota}
      />
      <AdFreeSheet
        visible={adFreeOpen}
        adFree={adFree}
        priceLabel={meta?.monetization?.ad_free.price_label ?? AD_FREE_PRICE_LABEL}
        testMode={meta?.monetization?.ad_free.test_mode ?? false}
        purchaseAvailable={iapReady || isStorePurchaseAvailable()}
        onClose={() => setAdFreeOpen(false)}
        onPurchase={purchaseAdFree}
        onRestore={iapReady ? restorePurchases : undefined}
      />
      <OnboardingGuide
        visible={guideOpen && showTabs && !share.isActive && !pasteOpen && !accountOpen && !selected && !folderPlace}
        onTryLink={() => openAdd()}
        onClose={() => {
          setGuideOpen(false);
          void markOnboardingSeen(AsyncStorage, { accountId: guideAccount });
        }}
      />
      {/* 앱 안 확인 카드(#36): 시스템 알림창 대신 흰 카드로 한 번 묻는다. */}
      <AppDialog />
      {snackbar ? (
        <Snackbar
          key={snackbar.id}
          message={snackbar.message}
          tone={snackbar.tone}
          actionLabel={snackbar.actionLabel ?? null}
          onAction={snackbar.actionLabel && snackbar.onAction ? () => {
            const action = snackbar.onAction;
            setSnackbar(null);
            action?.();
          } : null}
        />
      ) : null}
      {splash}
    </View>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <ShareIntentProvider>
        <ThemeProvider>
          <MotionSettingsProvider>
            <ThemedStatusBar />
            <Root />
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

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  analysisOverlay: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: colors.bg },
  hiddenScreen: { display: 'none' },
  root: { flex: 1, backgroundColor: colors.bg },
  tabContent: { flex: 1 },
  tabBar: {
    flexDirection: 'row',
    backgroundColor: colors.surface,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.line,
    paddingTop: spacing.sm,
  },
  tabSlot: { flex: 1 },
  tabItem: { alignItems: 'center', gap: 3, minHeight: 51, justifyContent: 'center' },
  tabIcon: { width: 54, height: 29, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  tabIconOn: { backgroundColor: colors.peanutSoft },
  tabLabel: { ...typography.micro, color: colors.inkFaint },
  tabLabelOn: { color: colors.accentDark, fontWeight: '700' },
  addTab: { alignItems: 'center', gap: 2, minHeight: 48, justifyContent: 'center' },
  addTabIcon: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: -14,
    ...shadow.cta,
  },
  addTabLabel: { ...typography.micro, color: colors.ink, fontWeight: '700' },
});
