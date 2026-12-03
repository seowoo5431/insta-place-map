import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, Platform, StyleSheet, Text, View } from 'react-native';
import * as Linking from 'expo-linking';
import { StatusBar } from 'expo-status-bar';
import { ShareIntentProvider } from 'expo-share-intent';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';

import { api } from './src/api';
import { toUserMessage } from './src/api/client';
import type { MeResponse, Place } from './src/api/types';
import { AdBannerSlot } from './src/components/AdBannerSlot';
import { AdFreeSheet } from './src/components/AdFreeSheet';
import { OnboardingGuide } from './src/components/OnboardingGuide';
import { PasteLinkSheet } from './src/components/PasteLinkSheet';
import { PeanutCharacter } from './src/components/PeanutCharacter';
import { PressableScale } from './src/components/PressableScale';
import { ScreenEnter } from './src/components/ScreenEnter';
import { useMeta } from './src/hooks/useMeta';
import { useShareReceiver } from './src/hooks/useShareReceiver';
import { AccountScreen } from './src/screens/AccountScreen';
import { AnalysisInboxScreen } from './src/screens/AnalysisInboxScreen';
import { CaptureBatchScreen } from './src/screens/CaptureBatchScreen';
import { FoldersScreen } from './src/screens/FoldersScreen';
import { SharedFolderScreen } from './src/screens/SharedFolderScreen';
import { HomeScreen } from './src/screens/HomeScreen';
import { LoginScreen } from './src/screens/LoginScreen';
import { PlaceDetailScreen } from './src/screens/PlaceDetailScreen';
import { RankingScreen } from './src/screens/RankingScreen';
import { RecommendationScreen } from './src/screens/RecommendationScreen';
import { PartyScreen } from './src/screens/PartyScreen';
import { RoutePlannerScreen } from './src/screens/RoutePlannerScreen';
import { ReminderSettingsScreen } from './src/screens/ReminderSettingsScreen';
import { ShareConfirmScreen } from './src/screens/ShareConfirmScreen';
import { ShareMapScreen } from './src/screens/ShareMapScreen';
import { SharedMapScreen } from './src/screens/SharedMapScreen';
import { characterSize, colors, shadow, spacing, typography } from './src/theme';
import { MotionSettingsProvider, useMotionSettings } from './src/hooks/useMotionSettings';
import { ADMOB_ENABLED, AUTH_REDIRECT_URIS, GOOGLE_CLIENT_ID, KAKAO_CLIENT_ID, NAVER_CLIENT_ID } from './src/config';
import { AD_FREE_PRICE_LABEL, isStorePurchaseAvailable, purchaseProviderForPlatform, requestAdFreePurchase } from './src/services/monetization';
import { parseCollectionDeepLink, parseFolderDeepLink, parseInviteDeepLink, parsePlaceDeepLink } from './src/utils/deepLink';
import { clearPendingInvite, loadPendingInvite, savePendingInvite } from './src/services/pendingInvite';
import { parseSharedIntent } from './src/utils/shareInput';
import { getNearbyReminderService } from './src/services/nearbyReminderNative';
import { authSessionStorageKey, createAuthStorage, type AuthStorage, type StoredSession } from './src/services/authStorage';
import { parseAnalysisReviewLink } from './src/services/analysisQueue';
import { deleteAccount, deletionMessage, resumeSocialSignIn, signInWithApple, signInWithGoogle, signInWithGuest, signInWithKakao, signInWithNaver, signOut } from './src/services/authActions';
import { createExpoAppleSignIn, createGoogleOAuthSignIn, createOAuthSignIn } from './src/services/authProviders';
import { restoreSession } from './src/services/session';
import { createPendingOAuthStore } from './src/services/pendingOAuth';
import { parseAuthRedirect } from './src/services/oauthRedirect';
import { hasSeenOnboarding, markOnboardingSeen } from './src/services/onboarding';
import { getViewerKey } from './src/services/viewerKey';

type Tab = 'home' | 'rankings' | 'recommend';

/** 앱 시작 → 세션 복원 → (로그인 화면 | 탭 화면) (issue #4). */
type AuthState =
  | { status: 'booting' }
  | { status: 'anonymous' }
  | { status: 'signedIn'; session: StoredSession };

function Root() {
  const insets = useSafeAreaInsets();
  const motion = useMotionSettings();
  const [auth, setAuth] = useState<AuthState>({ status: 'booting' });
  const startupCurrent = useRef(true);
  const { meta } = useMeta(api, auth.status === 'signedIn' ? auth.session.user.id : null);
  const [tab, setTab] = useState<Tab>('home');
  const [revision, setRevision] = useState(0);
  const [selected, setSelected] = useState<Place | null>(null);
  const [mapFocusId, setMapFocusId] = useState<string | null>(null);
  const [analysisInboxOpen, setAnalysisInboxOpen] = useState(false);
  const activeReviewRef = useRef<string | null>(null);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteRequest, setPasteRequest] = useState(0);
  // 직접 붙여넣기 입력 비우기 신호: 저장이 끝났을 때만 올린다(추출 실패·닫기로는 비우지 않는다).
  const [pasteClearSignal, setPasteClearSignal] = useState(0);
  const [shareMapOpen, setShareMapOpen] = useState(false);
  // 동선 짜기(핀맵 보완): 저장한 곳 2곳 이상으로 코스를 만든다.
  const [routeOpen, setRouteOpen] = useState(false);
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
  const [adFreeAfterAccount, setAdFreeAfterAccount] = useState(false);
  // 공유 지도에서 비로그인 열람자를 구분하는 기기 키.
  const [viewerKey, setViewerKey] = useState<string | null>(null);
  const [remindersOpen, setRemindersOpen] = useState(false);
  const [foldersOpen, setFoldersOpen] = useState(false);
  const [sharedFolderCode, setSharedFolderCode] = useState<string | null>(null);
  const [sharedSlug, setSharedSlug] = useState<string | null>(null);
  const [remindersEnabled, setRemindersEnabled] = useState(false);
  const [pendingNotificationUrl, setPendingNotificationUrl] = useState<string | null>(null);
  // 광고 제거(issue #13): 로그인 계정의 `ad_free`를 읽고, 구매가 끝나면 슬롯이 즉시 사라진다.
  const [adFree, setAdFree] = useState(false);
  const [adFreeOpen, setAdFreeOpen] = useState(false);
  // 계정(issue #4): 로그인 세션·계정 시트·로그인 화면 안내.
  const [accountOpen, setAccountOpen] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  // 첫 사용 3컷 온보딩: 앱을 처음 열었을 때 홈 위에만 띄운다(공유 지도에는 띄우지 않는다).
  const [guideOpen, setGuideOpen] = useState(false);
  const openSharedFolder = useCallback((code: string) => {
    setFoldersOpen(false);
    setSharedSlug(null);
    setSelected(null);
    setShareMapOpen(false);
    setPasteOpen(false);
    setSharedFolderCode(code);
  }, []);

  // 로그인 화면을 보고 있는 동안에도 링크를 기억한다.
  const handleFolderLink = useCallback((url: string | null) => {
    const parsed = parseFolderDeepLink(url);
    if (!parsed) return false;
    openSharedFolder(parsed.code);
    return true;
  }, [openSharedFolder]);

  const focusAnalysis = useCallback(() => {
    setAnalysisInboxOpen(false);
    setPasteOpen(false);
    setTab('home');
  }, []);
  const share = useShareReceiver(api, handleFolderLink, {
    enabled: auth.status === 'signedIn',
    ownerKey: auth.status === 'signedIn' ? auth.session.user.id : null,
    onOpen: focusAnalysis,
    reviewObscured: Boolean(selected || sharedSlug || sharedFolderCode || captureOpen || routeOpen || partyOpen || shareMapOpen || remindersOpen || foldersOpen || accountOpen || adFreeOpen),
  });
  activeReviewRef.current = share.reviewId ?? null;
  const storage = useMemo<AuthStorage>(() => createAuthStorage({ key: authSessionStorageKey(api.baseUrl) }), []);
  const pendingOAuth = useMemo(() => createPendingOAuthStore(), []);
  const apple = useMemo(() => createExpoAppleSignIn(), []);
  // 카카오·네이버: 인가 URL → 시스템 브라우저 → `pinmap://auth/{provider}` 딥링크(새 네이티브 모듈 없음).
  const kakao = useMemo(
    () => createOAuthSignIn('kakao', { clientId: KAKAO_CLIENT_ID, redirectUri: AUTH_REDIRECT_URIS.kakao, pendingStore: pendingOAuth }),
    [pendingOAuth],
  );
  const naver = useMemo(
    () => createOAuthSignIn('naver', { clientId: NAVER_CLIENT_ID, redirectUri: AUTH_REDIRECT_URIS.naver, pendingStore: pendingOAuth }),
    [pendingOAuth],
  );
  // Google 은 딥링크가 돌려준 idToken 을 그대로 서버(`/api/auth/google`)가 검증한다.
  const google = useMemo(
    () => createGoogleOAuthSignIn({ clientId: GOOGLE_CLIENT_ID, redirectUri: AUTH_REDIRECT_URIS.google, pendingStore: pendingOAuth }),
    [pendingOAuth],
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
      setTab('home');
      return true;
    });
    return () => subscription.remove();
  }, []);

  const signedIn = auth.status === 'signedIn';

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

  // 로그인 뒤 처음 한 번만 온보딩을 띄운다. 저장소를 읽지 못하면 띄우지 않는다.
  useEffect(() => {
    if (!signedIn) return;
    let cancelled = false;
    void hasSeenOnboarding(AsyncStorage).then((seen) => {
      if (!cancelled && !seen) setGuideOpen(true);
    });
    return () => {
      cancelled = true;
    };
  }, [signedIn]);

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
    setAccountOpen(false);
    setAdFree(false);
    setSelected(null);
    setMapFocusId(null);
    setAnalysisInboxOpen(false);
    setPasteOpen(false);
    setShareMapOpen(false);
    setRemindersOpen(false);
    setRouteOpen(false);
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

  const purchaseAdFree = useCallback(async (): Promise<string | null> => {    try {
      const provider = purchaseProviderForPlatform(Platform.OS);
      const result = await requestAdFreePurchase(api, provider);
      setAdFree(Boolean(result.ad_free));
      return null;
    } catch (error) {
      return toUserMessage(error);
    }
  }, []);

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
  useEffect(() => {
    if (!signedIn || !pendingNotificationUrl) return undefined;
    const analysisId = parseAnalysisReviewLink(pendingNotificationUrl);
    if (analysisId) {
      setSelected(null); setSharedSlug(null); setSharedFolderCode(null);
      setCaptureOpen(false); setRouteOpen(false); setPartyOpen(false);
      setShareMapOpen(false); setRemindersOpen(false); setFoldersOpen(false);
      setAccountOpen(false); setAdFreeAfterAccount(false); setAdFreeOpen(false);
      setPendingNotificationUrl(null);
      void share.openReview(analysisId);
      return undefined;
    }
    const parsed = parsePlaceDeepLink(pendingNotificationUrl);
    if (!parsed) { setPendingNotificationUrl(null); return undefined; }
    let active = true;
    void api.getPlace(parsed.placeId).then((place) => {
      if (!active) return;
      setRemindersOpen(false);
      setSharedSlug(null);
      setSharedFolderCode(null);
      setSelected(place);
      setTab('home');
      setPendingNotificationUrl(null);
    }).catch(() => { if (active) setPendingNotificationUrl(null); });
    return () => { active = false; };
  }, [pendingNotificationUrl, share.openReview, signedIn]);

  // 저장 장소가 바뀌면 지오펜스를 다시 등록한다(꺼져 있거나 로그인 전이면 아무 것도 하지 않는다).
  useEffect(() => {
    if (!remindersEnabled || !signedIn) return;
    let cancelled = false;
    void api
      .listPlaces({ limit: 500 })
      .then((response) => (cancelled ? undefined : reminders.syncGeofences(response.items)))
      .then(() => { if (!cancelled) setRemindersEnabled(reminders.getSettings().enabled); })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [api, reminders, remindersEnabled, revision, signedIn]);

  // 공유 링크로 들어오면 지도나 폴더 미리보기를 연다.
  const incomingUrl = Linking.useURL();
  useEffect(() => {
    let active = true;
    const open = (url: string | null) => {
      if (!active || handleFolderLink(url)) return;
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
  }, [handleFolderLink, pendingOAuth, storage]);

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
      setSelected(null);
      setMapFocusId(place.id);
      setAnalysisInboxOpen(false);
      setTab('home');
    },
    [clearPasteInput, share],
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
    setPasteOpen(true);
  }, [clearPasteInput, share]);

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
    setMapFocusId(place.id);
    setRevision((value) => value + 1);
    // 새로 담은 곳이 바로 보이도록 홈 탭으로 돌아간다.
    setTab('home');
  }, []);

  const handleDeleted = useCallback((id: string) => {
    setMapFocusId((current) => current === id ? null : current);
    setSelected((current) => (current && current.id === id ? null : current));
    setRevision((value) => value + 1);
  }, []);

  if (auth.status === 'booting') {
    // 스플래시: 앱이 준비되는 동안만 땅콩이 잠깐 움직인다(홈에서는 움직이지 않는다).
    return (
      <View style={styles.boot}>
        <PeanutCharacter state="idle" size={characterSize.splash} animated={motion.animated} />
        <Text style={styles.bootText}>잠깐만요</Text>
      </View>
    );
  }

  if (auth.status === 'anonymous') {
    return (
      <LoginScreen
        kakao={kakao}
        naver={naver}
        apple={apple}
        google={google}
        providers={meta?.auth_providers ?? null}
        notice={inviteNotice ?? authNotice}
        onKakao={handleKakao}
        onNaver={handleNaver}
        onApple={handleApple}
        onGoogle={handleGoogle}
        onGuest={handleGuest}
      />
    );
  }

  const showTabs =
    !selected &&
    !analysisInboxOpen &&
    !share.isActive &&
    !shareMapOpen &&
    !sharedSlug &&
    !sharedFolderCode &&
    !foldersOpen &&
    !remindersOpen &&
    !routeOpen &&
    !captureOpen &&
    !partyOpen;

  return (
    <View style={styles.root}>
      {sharedSlug ? (
        <ScreenEnter variant="push" replayKey={`shared:${sharedSlug}`}>
          <SharedMapScreen
            api={api}
            slug={sharedSlug}
            viewerKey={viewerKey}
            onClose={() => setSharedSlug(null)}
            onImported={() => setRevision((value) => value + 1)}
          />
        </ScreenEnter>
      ) : sharedFolderCode ? (
        <ScreenEnter variant="push" replayKey={`folder:${sharedFolderCode}`}>
          <SharedFolderScreen
            key={sharedFolderCode}
            api={api}
            code={sharedFolderCode}
            onClose={() => setSharedFolderCode(null)}
            onImported={() => setRevision((value) => value + 1)}
          />
        </ScreenEnter>
      ) : captureOpen ? (
        <ScreenEnter variant="push">
          <CaptureBatchScreen
            api={api}
            tagVocabulary={meta?.tags ?? []}
            onClose={() => setCaptureOpen(false)}
            onSaved={() => setRevision((value) => value + 1)}
          />
        </ScreenEnter>
      ) : routeOpen ? (
        <ScreenEnter variant="push">
          <RoutePlannerScreen
            api={api}
            revision={revision}
            onClose={() => setRouteOpen(false)}
            onSaved={() => setRevision((value) => value + 1)}
            onOpenPlace={(place) => {
              setRouteOpen(false);
              setSelected(place);
            }}
          />
        </ScreenEnter>
      ) : partyOpen ? (
        <ScreenEnter variant="push">
          <PartyScreen
            api={api}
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
      ) : shareMapOpen ? (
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
      ) : remindersOpen ? (
        <ScreenEnter variant="push">
          <ReminderSettingsScreen
            api={api}
            reminders={reminders}
            onClose={() => {
              setRemindersOpen(false);
              setRemindersEnabled(reminders.getSettings().enabled);
              setRevision((value) => value + 1);
            }}
            onSelectPlace={(place) => {
              setRemindersOpen(false);
              setSelected(place);
            }}
          />
        </ScreenEnter>
      ) : selected ? (
        <ScreenEnter variant="push" replayKey={selected.id}>
          <PlaceDetailScreen
            api={api}
            place={selected}
            tagVocabulary={meta?.tags ?? []}
            onBack={() => setSelected(null)}
            onUpdated={(place) => {
              setSelected(place);
              setRevision((value) => value + 1);
            }}
            onDeleted={handleDeleted}
            onFoldersChanged={() => setRevision((value) => value + 1)}
          />
        </ScreenEnter>
      ) : foldersOpen ? (
        <ScreenEnter variant="push">
          <FoldersScreen
            api={api}
            onClose={() => setFoldersOpen(false)}
            onSelectPlace={setSelected}
            onOpenSharedFolder={openSharedFolder}
            onChanged={() => setRevision((value) => value + 1)}
          />
        </ScreenEnter>
      ) : share.isActive ? (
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
            alertPermission={share.alertPermission}
            onEnableAlerts={share.requestResultAlerts}
            onUndoCommitted={() => void share.forgetSaved().catch(() => undefined)}
            onContinue={handleContinue}
            onChanged={() => setRevision((value) => value + 1)}
          />
        </ScreenEnter>
      ) : analysisInboxOpen ? (
        <ScreenEnter variant="push">
          <AnalysisInboxScreen
            nativeBackgroundAvailable={share.nativeBackgroundAvailable}
            jobs={share.jobs}
            error={share.inboxError}
            alertPermission={share.alertPermission}
            onOpen={(id) => void share.openReview(id)}
            onClose={() => setAnalysisInboxOpen(false)}
            onRefresh={share.refreshResults}
            onEnableAlerts={share.requestResultAlerts}
          />
        </ScreenEnter>
      ) : (
        <View style={styles.tabContent}>
          <ScreenEnter variant="rise" replayKey={tab}>
            {tab === 'home' ? (
              <HomeScreen
                api={api}
                meta={meta}
                revision={revision}
                onSelectPlace={setSelected}
                onOpenShare={() => setPasteOpen(true)}
                onPasteLink={() => { setPasteOpen(true); setPasteRequest((value) => value + 1); }}
                onShareMap={() => setShareMapOpen(true)}
                onOpenFolders={() => setFoldersOpen(true)}
                onOpenReminders={() => setRemindersOpen(true)}
                onOpenRoute={() => setRouteOpen(true)}
                onOpenCapture={() => setCaptureOpen(true)}
                onOpenParty={() => {
                  setPartyCode(null);
                  setPartyOpen(true);
                }}
                onOpenAccount={() => setAccountOpen(true)}
                onOpenGuide={() => setGuideOpen(true)}
                onOpenAnalysisInbox={() => setAnalysisInboxOpen(true)}
                analysisResultCount={share.jobs.filter((job) => job.status !== 'saved' && job.status !== 'canceled').length}
                focusPlaceId={mapFocusId}
                onFocusHandled={() => setMapFocusId(null)}
                remindersEnabled={remindersEnabled}
              />
            ) : tab === 'rankings' ? (
              <RankingScreen
                api={api}
                meta={meta}
                revision={revision}
                onSelectPlace={setSelected}
                onSaved={() => setRevision((value) => value + 1)}
              />
            ) : (
              <RecommendationScreen
                api={api}
                meta={meta}
                revision={revision}
                onSelectPlace={setSelected}
                adFree={adFree}
                onOpenAdFree={() => setAdFreeOpen(true)}
              />
            )}
          </ScreenEnter>
        </View>
      )}

      {showTabs ? (
        <AdBannerSlot enabled={ADMOB_ENABLED} adFree={adFree} onUpgrade={() => setAdFreeOpen(true)} />
      ) : null}

      {showTabs ? (
        <View style={[styles.tabBar, { paddingBottom: insets.bottom + spacing.sm }]}>
          {(
            [
              { key: 'home', label: '지도', icon: 'map-outline', activeIcon: 'map' },
              { key: 'rankings', label: '핫플', icon: 'trophy-outline', activeIcon: 'trophy' },
              { key: 'recommend', label: '추천', icon: 'sparkles-outline', activeIcon: 'sparkles' },
            ] as const
          ).map((item) => {
            const on = tab === item.key;
            return (
              <PressableScale
                key={item.key}
                accessibilityRole="tab"
                accessibilityState={{ selected: on }}
                onPress={() => setTab(item.key)}
                containerStyle={styles.tabSlot}
                style={styles.tabItem}
              >
                <Ionicons name={on ? item.activeIcon : item.icon} size={22} color={on ? colors.ink : colors.inkFaint} />
                <Text style={[styles.tabLabel, on ? styles.tabLabelOn : null]}>{item.label}</Text>
              </PressableScale>
            );
          })}
          {/* 담기: 앱의 주 행동 — 한 화면에 하나뿐인 강조 버튼 (탭이 아닌 플로팅 액션). */}
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel="땅콩 담기"
            onPress={() => setPasteOpen(true)}
            containerStyle={styles.tabSlot}
            style={styles.addTab}
          >
            <View style={styles.addTabIcon}>
              <Ionicons name="add" size={26} color={colors.onPrimary} />
            </View>
            <Text style={styles.addTabLabel}>담기</Text>
          </PressableScale>
        </View>
      ) : null}

      <PasteLinkSheet
        visible={pasteOpen}
        onClose={() => setPasteOpen(false)}
        onSubmit={handlePasted}
        clearSignal={pasteClearSignal}
        pasteRequestSignal={pasteRequest}
        onOpenCapture={() => setCaptureOpen(true)}
        api={api}
        onPlaceSaved={handleSearchSaved}
      />
      <AccountScreen
        visible={accountOpen}
        api={api}
        user={auth.session.user}
        adFree={adFree}
        priceLabel={meta?.monetization?.ad_free.price_label ?? AD_FREE_PRICE_LABEL}
        onClose={() => setAccountOpen(false)}
        onDismiss={() => {
          if (!adFreeAfterAccount) return;
          setAdFreeAfterAccount(false);
          setAdFreeOpen(true);
        }}
        onOpenAdFree={() => {
          setAccountOpen(false);
          setAdFreeAfterAccount(true);
          if (Platform.OS !== 'ios') {
            // 안드로이드 Modal 은 onDismiss 가 없어 짧은 지연으로 같은 순서를 만든다.
            setTimeout(() => {
              setAdFreeAfterAccount(false);
              setAdFreeOpen(true);
            }, 180);
          }
        }}
        onSignOut={handleSignOut}
        onDeleteAccount={handleDeleteAccount}
        onUserLoaded={handleUserLoaded}
      />
      <AdFreeSheet
        visible={adFreeOpen}
        adFree={adFree}
        priceLabel={meta?.monetization?.ad_free.price_label ?? AD_FREE_PRICE_LABEL}
        testMode={meta?.monetization?.ad_free.test_mode ?? false}
        purchaseAvailable={isStorePurchaseAvailable()}
        onClose={() => setAdFreeOpen(false)}
        onPurchase={purchaseAdFree}
      />
      <OnboardingGuide
        visible={guideOpen && !sharedSlug && !sharedFolderCode && !foldersOpen && !selected && !share.isActive}
        onClose={() => {
          setGuideOpen(false);
          void markOnboardingSeen(AsyncStorage);
        }}
      />
    </View>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <ShareIntentProvider>
        <MotionSettingsProvider>
          <StatusBar style="dark" />
          <Root />
        </MotionSettingsProvider>
      </ShareIntentProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  tabContent: { flex: 1 },
  boot: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.sm, backgroundColor: colors.bg },
  bootText: { ...typography.small, color: colors.inkFaint },
  tabBar: {
    flexDirection: 'row',
    backgroundColor: colors.surface,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.line,
    paddingTop: spacing.sm,
  },
  tabSlot: { flex: 1 },
  tabItem: { alignItems: 'center', gap: 3, minHeight: 48, justifyContent: 'center' },
  tabLabel: { ...typography.micro, color: colors.inkFaint },
  tabLabelOn: { color: colors.ink, fontWeight: '700' },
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
