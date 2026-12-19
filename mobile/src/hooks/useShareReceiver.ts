import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, AppState, Platform, ToastAndroid, type AlertButton } from 'react-native';
import Constants from 'expo-constants';
import * as Linking from 'expo-linking';
import * as Notifications from 'expo-notifications';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useShareIntentContext } from 'expo-share-intent';
import type { ApiClient } from '../api/client';
import { toUserMessage } from '../api/client';
import type { ExtractResponse, Place, PlacePayload } from '../api/types';
import { detectSourcePlatform, parseShareDeepLink, parseSharedIntent, SOURCE_PLATFORM_LABELS, supportedShareLinks, type SharedPayload } from '../utils/shareInput';
import { AnalysisQueue, PendingAnalysisShares, analysisPayloadKey, parseAnalysisReviewCheck, parseAnalysisReviewLink, type AnalysisReview } from '../services/analysisQueue';
import { createAnalysisBackground, returnAfterAndroidShare, watchNativeAnalysisReview } from '../services/analysisBackgroundNative';
import { storeIosShareCredential } from '../services/authStorage';
import { getAnalysisAlertPermission, requestAnalysisAlertPermission, notifyAnalysisResult, type AnalysisAlertPermission } from '../services/analysisNotificationsNative';
import { scheduleVenueWarmup } from '../services/venueWarmup';
import { markFirstShare, markShareAlertAsked, shouldAskShareAlerts, wasShareAlertAsked } from '../services/shareDefaults';

export type ShareStage = 'idle' | 'extracting' | 'ready' | 'needs_caption' | 'canceled' | 'error';
export interface ShareReceiverState {
  stage: ShareStage;
  payload: SharedPayload | null;
  extract: ExtractResponse | null;
  message: string | null;
  needsCaption: boolean;
  extractingSince: number | null;
  reviewId?: string | null;
  reviewCheck?: boolean;
  savedPlace?: Place | null;
  savedPlaceId?: string | null;
  /** 공유 시트에서 고른 폴더. 접수 화면이 저장 폴더로 미리 고른다. */
  folderId?: string | null;
}
export interface ShareReceiverHandle extends ShareReceiverState {
  isActive: boolean;
  jobs: AnalysisReview[];
  inboxError: string | null;
  alertPermission: AnalysisAlertPermission;
  openPayload(payload: SharedPayload): Promise<void>;
  openReview(id: string): Promise<void>;
  refreshResults(): Promise<void>;
  retryWithCaption(caption: string): Promise<void>;
  retry(): Promise<void>;
  cancelExtract(): void;
  dismiss(): void;
  saveDraft(payload: PlacePayload): Promise<Place>;
  markSaved(place: Place): Promise<void>;
  forgetSaved(): Promise<void>;
  requestResultAlerts(): Promise<AnalysisAlertPermission>;
  /** 12차 S2: 첫 공유 뒤에만 보여 주는 '알림 권한 + 맥락' 카드. */
  alertFirstSharePrompt: boolean;
  /** 그 카드를 닫았을 때(다시 묻지 않는다). */
  dismissAlertPrompt(): void;
}
interface ReceiverOptions {
  enabled?: boolean;
  ownerKey?: string | null;
  /** 12차 S2: 확장의 "찾고 있어요" 배너(#186부터 기본 켜짐, 설정에서 끈다). 확장은 키체인에 적힌 이 값을 읽는다. */
  acceptedBanner?: boolean;
  onOpen?: () => void;
  onOpenSaved?: (place: Place) => void;
}
const INITIAL: ShareReceiverState = { stage: 'idle', payload: null, extract: null, message: null, needsCaption: false, extractingSince: null };

function chooseSharedLink(links: string[], onChoose: (link: string) => void, onCancel: () => void) {
  const visibleCount = links.length > 2 ? 1 : 2;
  const buttons: AlertButton[] = [{ text: '취소', style: 'cancel', onPress: onCancel }];
  for (const link of links.slice(0, visibleCount)) {
    const label = SOURCE_PLATFORM_LABELS[detectSourcePlatform(link)];
    buttons.push({ text: `${label} · ${link.replace(/\/$/, '').split('/').pop()?.slice(-20)}`, onPress: () => onChoose(link) });
  }
  if (links.length > visibleCount) {
    buttons.push({ text: '다른 링크', onPress: () => chooseSharedLink(links.slice(visibleCount), onChoose, onCancel) });
  }
  Alert.alert('어느 링크의 장소를 찾을까요?', '공유한 내용에 링크가 여러 개 있어요.', buttons, { cancelable: true, onDismiss: onCancel });
}
function viewState(job: AnalysisReview, checkExisting: boolean): ShareReceiverState {
  const stage: ShareStage = job.status === 'queued' || job.status === 'extracting' ? 'extracting' : job.status === 'saved' ? 'ready' : job.status;
  const extract = checkExisting && job.status === 'saved' && job.result
    ? { ...job.result, auto_save: 'existing' as const } : job.result;
  return { stage, payload: job.payload, extract, message: job.message,
    needsCaption: job.status === 'needs_caption', extractingSince: stage === 'extracting' ? job.createdAt : null,
    reviewId: job.id, savedPlace: job.savedPlace, savedPlaceId: job.savedPlaceId, folderId: job.folderId };
}

/** 공유는 먼저 보관하고 로그인 복원 후 자동 접수한다. 화면 닫기는 분석 취소가 아니다. */
export function useShareReceiver(api: ApiClient, onFolderLink?: (url: string | null) => boolean, options: ReceiverOptions = {}): ShareReceiverHandle {
  const enabled = options.enabled ?? true;
  const ownerKey = options.ownerKey ?? 'legacy';
  const acceptedBanner = options.acceptedBanner ?? true;
  const authorizedRef = useRef({ enabled, ownerKey });
  authorizedRef.current = { enabled, ownerKey };
  const isCurrentOwner = useCallback(() => authorizedRef.current.enabled && authorizedRef.current.ownerKey === ownerKey, [ownerKey]);
  const drainRef = useRef<() => Promise<void>>(async () => undefined);
  const onOpenRef = useRef(options.onOpen);
  onOpenRef.current = options.onOpen;
  const onOpenSavedRef = useRef(options.onOpenSaved);
  onOpenSavedRef.current = options.onOpenSaved;
  const appStateRef = useRef(AppState.currentState);
  const [appIsActive, setAppIsActive] = useState(() => AppState.currentState === 'active');
  const selectedRef = useRef<string | null>(null);
  const visibleRef = useRef(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [visible, setVisible] = useState(false);
  const [jobs, setJobs] = useState<AnalysisReview[]>([]);
  const [fallback, setFallback] = useState<ShareReceiverState>(INITIAL);
  const [inboxError, setInboxError] = useState<string | null>(null);
  const [alertPermission, setAlertPermission] = useState<AnalysisAlertPermission>('unavailable');
  const [alertAsked, setAlertAsked] = useState(true);
  const [hasShared, setHasShared] = useState(false);
  const [alertPromptDismissed, setAlertPromptDismissed] = useState(false);
  const [pendingTarget, setPendingReview] = useState<{ id: string; check: boolean } | null>(null);
  const setPendingTarget = useCallback((id: string, check = false) => {
    setPendingReview((current) => {
      if (current?.id !== id) return { id, check };
      return check && !current.check ? { id, check: true } : current;
    });
  }, []);
  const [reviewCheckId, setReviewCheckId] = useState<string | null>(null);
  const reviewRequest = useRef(0);
  const consumedRef = useRef<string | null>(null);
  const androidShareOrigin = useRef<{ key: string; text: string } | null>(null);
  const initialLink = useRef<Promise<string | null> | null>(null);
  const initialLinkConsumed = useRef(false);
  const { hasShareIntent, shareIntent, resetShareIntent, error: intentError } = useShareIntentContext();
  const pending = useMemo(() => {
    const key = 'pinmap.analysis.incoming.v1:' + api.baseUrl;
    return new PendingAnalysisShares({ read: () => AsyncStorage.getItem(key), write: (value) => AsyncStorage.setItem(key, value) });
  }, [api]);
  const background = useMemo(() => createAnalysisBackground(api, ownerKey), [api, ownerKey]);
  useEffect(() => {
    background.setContext(enabled, visible ? selectedId : null, appStateRef.current === 'active');
  }, [background, enabled, selectedId, visible]);
  useEffect(() => () => background.setContext(false, null, false), [background]);
  const queue = useMemo(() => {
    const key = 'pinmap.analysis.reviews.v1:' + api.baseUrl + ':' + ownerKey;
    return new AnalysisQueue(api, { read: () => AsyncStorage.getItem(key), write: (value) => AsyncStorage.setItem(key, value) }, {
      isAuthorized: () => authorizedRef.current.enabled && authorizedRef.current.ownerKey === ownerKey,
      onResult: async (job) => {
        if (!authorizedRef.current.enabled || authorizedRef.current.ownerKey !== ownerKey) return;
        if (appStateRef.current === 'active' && visibleRef.current && selectedRef.current === job.id) return;
        await notifyAnalysisResult(job, (title, body) => background.deliverResult(job, title, body));
      },
    });
  }, [api, background, ownerKey]);
  const show = useCallback((id: string, checkExisting = false) => {
    if (!isCurrentOwner()) return;
    selectedRef.current = id; visibleRef.current = true;
    background.setContext(true, id, appStateRef.current === 'active');
    setReviewCheckId(checkExisting ? id : null);
    setSelectedId(id); setVisible(true); setFallback(INITIAL); onOpenRef.current?.();
  }, [background, isCurrentOwner]);
  const refreshResults = useCallback(async () => {
    if (!enabled) return;
    try { await queue.refresh(); setInboxError(null); }
    catch (error) { setInboxError(toUserMessage(error)); }
  }, [enabled, queue]);
  const openReview = useCallback(async (id: string, options?: { check?: boolean }) => {
    const check = Boolean(options?.check);
    if (!enabled) { setPendingTarget(id, check); return; }
    const request = ++reviewRequest.current;
    const clearPendingReview = () => setPendingReview((current) =>
      current?.id === id && current.check === check ? null : current);
    try {
      const job = await queue.open(id);
      if (!isCurrentOwner() || reviewRequest.current !== request) return;
      if (!job) throw new Error('확인할 분석 결과를 찾지 못했어요. 원래 링크를 다시 공유해 주세요.');
      if (job.status === 'saved' && job.savedPlace && onOpenSavedRef.current
        && job.result?.auto_save !== 'existing' && !check) {
        setSelectedId(null); selectedRef.current = null;
        setVisible(false); visibleRef.current = false;
        onOpenRef.current?.();
        onOpenSavedRef.current(job.savedPlace);
      } else {
        show(job.id, Boolean(options?.check || job.result?.auto_save === 'existing'));
      }
      clearPendingReview();
    } catch (error) {
      if (!isCurrentOwner() || reviewRequest.current !== request) return;
      clearPendingReview();
      setSelectedId(null); selectedRef.current = null;
      setFallback({ ...INITIAL, stage: 'error', reviewId: id, reviewCheck: check, message: toUserMessage(error) });
      visibleRef.current = true; setVisible(true); onOpenRef.current?.();
    }
  }, [enabled, isCurrentOwner, queue, setPendingTarget, show]);
  const drain = useCallback(async () => {
    if (!enabled) return;
    const receipts = await pending.list();
    if (!isCurrentOwner()) return;
    for (const payload of receipts) {
      const key = analysisPayloadKey(payload);
      const origin = payload.quietly && androidShareOrigin.current?.key === key ? androidShareOrigin.current : null;
      const returnToSource = () => {
        if (!origin || androidShareOrigin.current !== origin || !isCurrentOwner()) return;
        androidShareOrigin.current = null;
        void returnAfterAndroidShare(origin.text).catch(() => undefined);
      };
      void queue.submit(payload, (receipt) => {
        if (!isCurrentOwner()) return;
        // 12차 S2: 사용자가 직접 공유한 첫 순간을 기억한다(알림 권한은 이 뒤에 맥락과 함께 묻는다).
        if (!payload.quietly) {
          setHasShared(true);
          void markFirstShare(AsyncStorage, ownerKey);
        }
        if (!payload.quietly) show(receipt.id);
        void background.track(receipt).then((accepted) => {
          if (accepted || receipt.remoteId) returnToSource();
        });
        void pending.remove(key).catch((error) => setInboxError(toUserMessage(error)));
      }).then((job) => {
        if (job.remoteId) returnToSource();
      }).catch((error) => {
        if (!isCurrentOwner()) return;
        if (payload.quietly) { setInboxError(toUserMessage(error)); return; }
        setSelectedId(null); selectedRef.current = null;
        setFallback({ ...INITIAL, stage: 'error', payload, message: toUserMessage(error), needsCaption: false });
        visibleRef.current = true; setVisible(true); onOpenRef.current?.();
      });
    }
  }, [background, enabled, isCurrentOwner, pending, queue, show]);
  drainRef.current = drain;
  const openPayload = useCallback(async (payload: SharedPayload) => {
    const normalized = parseSharedIntent({ text: payload.sharedText || payload.caption, webUrl: payload.url, meta: { title: payload.caption } });
    if (onFolderLink?.(payload.sharedText) || onFolderLink?.(normalized.url)) return;
    try { await pending.put(normalized); await drainRef.current(); }
    catch (error) {
      setSelectedId(null); selectedRef.current = null;
      setFallback({ ...INITIAL, stage: 'error', payload: normalized, message: toUserMessage(error) });
      visibleRef.current = true; setVisible(true); onOpenRef.current?.();
    }
  }, [drain, onFolderLink, pending]);
  useEffect(() => {
    let active = true;
    const unsubscribe = queue.subscribe(() => {
      if (active) { const snapshot = queue.snapshot(); setJobs(snapshot); background.syncJobs(snapshot); }
    });
    selectedRef.current = null; visibleRef.current = false;
    setSelectedId(null); setVisible(false); setJobs([]); setFallback(INITIAL);
    if (enabled) void queue.init().then(async () => {
      if (!active) return;
      const snapshot = queue.snapshot(); setJobs(snapshot); background.syncJobs(snapshot);
      await drain(); await queue.resumePending(); await refreshResults();
    }).catch((error) => { if (active) setInboxError(toUserMessage(error)); });
    return () => { active = false; unsubscribe(); };
  }, [background, drain, enabled, queue, refreshResults]);
  // JS가 정지되어도 서버 작업은 남는다. 앱 복귀 때 결과를 다시 가져온다.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      appStateRef.current = next;
      setAppIsActive(next === 'active');
      background.setContext(enabled, visibleRef.current ? selectedRef.current : null, next === 'active');
      if (next === 'active' && enabled) background.syncJobs(queue.snapshot());
      if (next === 'active' && enabled) {
        void getAnalysisAlertPermission().then(setAlertPermission);
        void refreshResults();
        void drain().catch((error) => setInboxError(toUserMessage(error)));
      }
    });
    const timer = setInterval(() => {
      const snapshot = queue.snapshot();
      if (enabled && snapshot.some((job) => job.status === 'queued' || job.status === 'extracting')) { background.syncJobs(snapshot); void refreshResults(); }
    }, 2000);
    return () => { subscription.remove(); clearInterval(timer); };
  }, [background, drain, enabled, queue, refreshResults]);
  useEffect(() => { void getAnalysisAlertPermission().then(setAlertPermission); }, []);
  // 12차 S2: 이 계정에서 이미 물었는지 읽는다(물었으면 카드를 다시 띄우지 않는다).
  useEffect(() => {
    let active = true;
    void wasShareAlertAsked(AsyncStorage, ownerKey).then((asked) => {
      if (active) setAlertAsked(asked);
    });
    return () => { active = false; };
  }, [ownerKey]);
  useEffect(() => {
    if (!enabled || Platform.OS !== 'ios' || alertPermission === 'unavailable') return;
    const controller = new AbortController();
    const register = async () => {
      const projectId = Constants.easConfig?.projectId ?? Constants.expoConfig?.extra?.eas?.projectId;
      const pushToken = alertPermission === 'granted' && projectId
        ? (await Notifications.getExpoPushTokenAsync({ projectId }).catch(() => null))?.data ?? null
        : null;
      if (controller.signal.aborted || !isCurrentOwner()) return;
      const { credential } = await api.registerIosShare(pushToken, { signal: controller.signal });
      if (!controller.signal.aborted && isCurrentOwner()) {
        await storeIosShareCredential(
          credential,
          Boolean(pushToken),
          ownerKey === 'legacy' ? null : ownerKey,
          acceptedBanner,
        );
      }
    };
    void register().catch((error) => { if (!controller.signal.aborted) setInboxError(toUserMessage(error)); });
    return () => controller.abort();
  }, [acceptedBanner, alertPermission, api, enabled, isCurrentOwner, ownerKey]);
  const requestResultAlerts = useCallback(async () => {
    const value = await requestAnalysisAlertPermission(); setAlertPermission(value); return value;
  }, []);
  const intentText = shareIntent?.text ?? null;
  const intentUrl = shareIntent?.webUrl ?? null;
  const intentTitle = shareIntent?.meta?.title ?? null;
  const signature = (intentText ?? '') + '\u0000' + (intentUrl ?? '');
  useEffect(() => {
    if (!hasShareIntent) { consumedRef.current = null; return; }
    if (consumedRef.current === signature) return;
    consumedRef.current = signature;
    const payload = parseSharedIntent({ text: intentText, webUrl: intentUrl, meta: { title: intentTitle }, preferPlatformLink: true });
    if (onFolderLink?.(intentUrl) || onFolderLink?.(intentText) || onFolderLink?.(payload.url)) { resetShareIntent(); return; }
    const accept = (payload: SharedPayload) => {
      if (Platform.OS === 'android' && payload.url && intentText) {
        androidShareOrigin.current = { key: analysisPayloadKey(payload), text: intentText };
      }
      void pending.put({ ...payload, quietly: true }).then(async () => {
        resetShareIntent(); // 보관이 성공한 뒤에만 네이티브 수신 상태를 비운다.
        if (Platform.OS === 'android' && payload.url) {
          ToastAndroid.show('땅콩에 링크를 보냈어요', ToastAndroid.SHORT);
        }
        await drainRef.current();
      }).catch((error) => {
        androidShareOrigin.current = null;
        consumedRef.current = null; setSelectedId(null); selectedRef.current = null;
        setFallback({ ...INITIAL, stage: 'error', payload, message: toUserMessage(error), needsCaption: false });
        visibleRef.current = true; setVisible(true);
      });
    };
    const links = supportedShareLinks(intentText ?? '');
    if (links.length > 1) {
      chooseSharedLink(links, (link) => accept(parseSharedIntent({ text: intentText, webUrl: link, meta: { title: intentTitle } })), resetShareIntent);
      return;
    }
    accept(payload);
  }, [drain, hasShareIntent, intentText, intentTitle, intentUrl, onFolderLink, pending, resetShareIntent, signature]);
  useEffect(() => {
    let active = true;
    const open = (url: string | null) => {
      if (!active) return;
      const reviewId = parseAnalysisReviewLink(url);
      if (reviewId) { setPendingTarget(reviewId, parseAnalysisReviewCheck(url)); return; }
      const parsed = parseShareDeepLink(url);
      if (!parsed || onFolderLink?.(parsed.url) || onFolderLink?.(parsed.text)) return;
      void openPayload(parseSharedIntent({ webUrl: parsed.url, text: parsed.text, meta: { title: parsed.title } }));
    };
    if (!initialLink.current) initialLink.current = Linking.getInitialURL().catch(() => null);
    void initialLink.current.then((url) => {
      if (!active || initialLinkConsumed.current) return;
      initialLinkConsumed.current = true;
      open(url);
    });
    const subscription = Linking.addEventListener('url', (event) => open(event.url));
    return () => { active = false; subscription.remove(); };
  }, [onFolderLink, openPayload, setPendingTarget]);
  useEffect(() => {
    let active = true;
    let handledNotification: string | null = null;
    const read = (response: Notifications.NotificationResponse | null) => {
      const request = response?.notification.request;
      const url = request?.content.data?.url;
      const id = typeof url === 'string' ? parseAnalysisReviewLink(url) : null;
      if (!active || !id || !request || request.identifier === handledNotification) return;
      handledNotification = request.identifier;
      setPendingTarget(id, parseAnalysisReviewCheck(typeof url === 'string' ? url : null));
      void Notifications.clearLastNotificationResponseAsync().catch(() => undefined);
    };
    const stopNative = watchNativeAnalysisReview(setPendingTarget);
    const subscription = Notifications.addNotificationResponseReceivedListener(read);
    void Notifications.getLastNotificationResponseAsync().then(read).catch(() => undefined);
    return () => { active = false; stopNative(); subscription.remove(); };
  }, [setPendingTarget]);
  useEffect(() => {
    // 알림 인텐트는 앱이 화면으로 복귀하기 전에 도착할 수 있다.
    if (enabled && appIsActive && pendingTarget) void openReview(pendingTarget.id, { check: pendingTarget.check });
  }, [appIsActive, enabled, openReview, pendingTarget]);
  useEffect(() => {
    if (!intentError) return;
    setFallback({ ...INITIAL, stage: 'error', message: '공유 내용을 읽지 못했어요. 받은 내용은 다시 시도하거나 직접 검색할 수 있어요.', needsCaption: true });
    visibleRef.current = true; setVisible(true); onOpenRef.current?.();
  }, [intentError]);
  const selected = jobs.find((job) => job.id === selectedId) ?? null;
  useEffect(() => {
    if (enabled && visible && selected && appIsActive) {
      void queue.markResultRead(selected).catch(() => undefined);
    }
  }, [appIsActive, enabled, queue, selected, visible]);
  const state = selected ? viewState(selected, reviewCheckId === selected.id) : fallback;
  const retrySelected = useCallback(async (id: string, caption?: string) => {
    background.allowRetry(id);
    const next = await queue.retry(id, caption);
    if (next.id !== id && visibleRef.current && selectedRef.current === id) show(next.id);
  }, [background, queue, show]);
  const retryWithCaption = useCallback(async (caption: string) => {
    if (selectedId) { await retrySelected(selectedId, caption); return; }
    if (fallback.payload) await openPayload(parseSharedIntent({ webUrl: fallback.payload.url, text: caption }));
  }, [fallback.payload, openPayload, retrySelected, selectedId]);
  const retry = useCallback(async () => {
    if (selectedId) { await retrySelected(selectedId); return; }
    if (fallback.reviewId) { await openReview(fallback.reviewId, { check: fallback.reviewCheck }); return; }
    if (fallback.payload) await openPayload(fallback.payload);
  }, [fallback.payload, fallback.reviewCheck, fallback.reviewId, openPayload, openReview, retrySelected, selectedId]);
  const cancelExtract = useCallback(() => { if (selectedId) { background.cancelJob(selectedId); void queue.cancel(selectedId).catch((error) => setInboxError(toUserMessage(error))); } }, [background, queue, selectedId]);
  const dismiss = useCallback(() => { visibleRef.current = false; background.setContext(enabled, null, appStateRef.current === 'active'); setVisible(false); setFallback(INITIAL); }, [background, enabled]);
  // 저장이 끝나면 그 가게의 사진·메뉴·영업시간을 **그 자리에서** 미리 받아 둔다(2026-12-13).
  // 그러지 않으면 저장된 카드가 사진을 부를 때 네이버를 처음 긁어 1~3초 빈 화면이 보였다.
  const saveDraft = useCallback(async (payload: PlacePayload) => {
    const place = selectedId ? await queue.save(selectedId, payload) : await api.createPlace(payload);
    scheduleVenueWarmup(api, [place]);
    return place;
  }, [api, queue, selectedId]);
  const markSaved = useCallback(async (place: Place) => {
    scheduleVenueWarmup(api, [place]);
    if (selectedId) await queue.markSaved(selectedId, place);
  }, [api, queue, selectedId]);
  const forgetSaved = useCallback(async () => { if (selectedId) await queue.forgetSaved(selectedId); }, [queue, selectedId]);
  const alertFirstSharePrompt = !alertPromptDismissed && shouldAskShareAlerts({
    permission: alertPermission,
    asked: alertAsked,
    hasShared,
  });
  const dismissAlertPrompt = useCallback(() => {
    setAlertPromptDismissed(true);
    setAlertAsked(true);
    void markShareAlertAsked(AsyncStorage, ownerKey);
  }, [ownerKey]);
  const enableAlertsOnce = useCallback(async () => {
    const value = await requestAnalysisAlertPermission();
    setAlertPermission(value);
    setAlertAsked(true);
    void markShareAlertAsked(AsyncStorage, ownerKey);
    return value;
  }, [ownerKey]);
  return { ...state, isActive: enabled && visible && state.stage !== 'idle', jobs, inboxError, alertPermission,
    alertFirstSharePrompt, dismissAlertPrompt, openPayload, openReview, refreshResults, retryWithCaption, retry,
    cancelExtract, dismiss, saveDraft, markSaved, forgetSaved,
    requestResultAlerts: enableAlertsOnce };
}
