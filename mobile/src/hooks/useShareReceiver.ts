import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import * as Linking from 'expo-linking';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useShareIntentContext } from 'expo-share-intent';
import type { ApiClient } from '../api/client';
import { toUserMessage } from '../api/client';
import type { ExtractResponse, Place, PlacePayload } from '../api/types';
import { parseShareDeepLink, parseSharedIntent, type SharedPayload } from '../utils/shareInput';
import { AnalysisQueue, PendingAnalysisShares, analysisPayloadKey, parseAnalysisReviewLink, type AnalysisReview } from '../services/analysisQueue';
import { createAnalysisBackground } from '../services/analysisBackgroundNative';
import { getAnalysisAlertPermission, requestAnalysisAlertPermission, notifyAnalysisResult, type AnalysisAlertPermission } from '../services/analysisNotificationsNative';

export type ShareStage = 'idle' | 'extracting' | 'ready' | 'needs_caption' | 'canceled' | 'error';
export interface ShareReceiverState {
  stage: ShareStage;
  payload: SharedPayload | null;
  extract: ExtractResponse | null;
  message: string | null;
  needsCaption: boolean;
  extractingSince: number | null;
  reviewId?: string | null;
  savedPlace?: Place | null;
  savedPlaceId?: string | null;
}
export interface ShareReceiverHandle extends ShareReceiverState {
  isActive: boolean;
  jobs: AnalysisReview[];
  inboxError: string | null;
  alertPermission: AnalysisAlertPermission;
  nativeBackgroundAvailable?: boolean;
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
}
interface ReceiverOptions { enabled?: boolean; ownerKey?: string | null; onOpen?: () => void; reviewObscured?: boolean }
const INITIAL: ShareReceiverState = { stage: 'idle', payload: null, extract: null, message: null, needsCaption: false, extractingSince: null };
function viewState(job: AnalysisReview): ShareReceiverState {
  const stage: ShareStage = job.status === 'queued' || job.status === 'extracting' ? 'extracting' : job.status === 'saved' ? 'ready' : job.status;
  return { stage, payload: job.payload, extract: job.result, message: job.message,
    needsCaption: job.status === 'needs_caption', extractingSince: stage === 'extracting' ? job.createdAt : null,
    reviewId: job.id, savedPlace: job.savedPlace, savedPlaceId: job.savedPlaceId };
}

/** 공유는 먼저 보관하고 로그인 복원 후 자동 접수한다. 화면 닫기는 분석 취소가 아니다. */
export function useShareReceiver(api: ApiClient, onFolderLink?: (url: string | null) => boolean, options: ReceiverOptions = {}): ShareReceiverHandle {
  const enabled = options.enabled ?? true;
  const ownerKey = options.ownerKey ?? 'legacy';
  const authorizedRef = useRef({ enabled, ownerKey });
  authorizedRef.current = { enabled, ownerKey };
  const isCurrentOwner = useCallback(() => authorizedRef.current.enabled && authorizedRef.current.ownerKey === ownerKey, [ownerKey]);
  const drainRef = useRef<() => Promise<void>>(async () => undefined);
  const obscuredRef = useRef(options.reviewObscured ?? false);
  obscuredRef.current = options.reviewObscured ?? false;
  const onOpenRef = useRef(options.onOpen);
  onOpenRef.current = options.onOpen;
  const appStateRef = useRef(AppState.currentState);
  const selectedRef = useRef<string | null>(null);
  const visibleRef = useRef(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [visible, setVisible] = useState(false);
  const [jobs, setJobs] = useState<AnalysisReview[]>([]);
  const [fallback, setFallback] = useState<ShareReceiverState>(INITIAL);
  const [inboxError, setInboxError] = useState<string | null>(null);
  const [alertPermission, setAlertPermission] = useState<AnalysisAlertPermission>('unavailable');
  const [pendingTarget, setPendingTarget] = useState<string | null>(null);
  const consumedRef = useRef<string | null>(null);
  const initialLink = useRef<Promise<string | null> | null>(null);
  const initialLinkConsumed = useRef(false);
  const { hasShareIntent, shareIntent, resetShareIntent, error: intentError } = useShareIntentContext();
  const pending = useMemo(() => {
    const key = 'pinmap.analysis.incoming.v1:' + api.baseUrl;
    return new PendingAnalysisShares({ read: () => AsyncStorage.getItem(key), write: (value) => AsyncStorage.setItem(key, value) });
  }, [api]);
  const background = useMemo(() => createAnalysisBackground(api, ownerKey), [api, ownerKey]);
  useEffect(() => {
    background.setContext(enabled, visible && !options.reviewObscured ? selectedId : null, appStateRef.current === 'active');
  }, [background, enabled, options.reviewObscured, selectedId, visible]);
  useEffect(() => () => background.setContext(false, null, false), [background]);
  const queue = useMemo(() => {
    const key = 'pinmap.analysis.reviews.v1:' + api.baseUrl + ':' + ownerKey;
    return new AnalysisQueue(api, { read: () => AsyncStorage.getItem(key), write: (value) => AsyncStorage.setItem(key, value) }, {
      isAuthorized: () => authorizedRef.current.enabled && authorizedRef.current.ownerKey === ownerKey,
      onResult: async (job) => {
        if (!authorizedRef.current.enabled || authorizedRef.current.ownerKey !== ownerKey) return;
        if (appStateRef.current === 'active' && visibleRef.current && !obscuredRef.current && selectedRef.current === job.id) return;
        await notifyAnalysisResult(job, (title, body) => background.deliverResult(job, title, body));
      },
    });
  }, [api, background, ownerKey]);
  const show = useCallback((id: string) => {
    if (!isCurrentOwner()) return;
    selectedRef.current = id; visibleRef.current = true;
    background.setContext(true, obscuredRef.current ? null : id, appStateRef.current === 'active');
    setSelectedId(id); setVisible(true); setFallback(INITIAL); onOpenRef.current?.();
  }, [background, isCurrentOwner]);
  const refreshResults = useCallback(async () => {
    if (!enabled) return;
    try { await queue.refresh(); setInboxError(null); }
    catch (error) { setInboxError(toUserMessage(error)); }
  }, [enabled, queue]);
  const openReview = useCallback(async (id: string) => {
    if (!enabled) { setPendingTarget(id); return; }
    try {
      const job = await queue.open(id);
      if (!isCurrentOwner()) return;
      if (!job) throw new Error('확인할 분석 결과를 찾지 못했어요. 원래 링크를 다시 공유해 주세요.');
      show(job.id); setPendingTarget(null);
    } catch (error) {
      if (!isCurrentOwner()) return;
      setPendingTarget(null); setSelectedId(null); selectedRef.current = null;
      setFallback({ ...INITIAL, stage: 'error', reviewId: id, message: toUserMessage(error) });
      visibleRef.current = true; setVisible(true); onOpenRef.current?.();
    }
  }, [enabled, isCurrentOwner, queue, show]);
  const drain = useCallback(async () => {
    if (!enabled) return;
    const receipts = await pending.list();
    if (!isCurrentOwner()) return;
    for (const payload of receipts) {
      void queue.submit(payload, (receipt) => {
        if (!isCurrentOwner()) return;
        show(receipt.id);
        void background.track(receipt);
        void pending.remove(analysisPayloadKey(payload)).catch((error) => setInboxError(toUserMessage(error)));
      }).catch((error) => {
        if (!isCurrentOwner()) return;
        setSelectedId(null); selectedRef.current = null;
        setFallback({ ...INITIAL, stage: 'error', payload, message: toUserMessage(error), needsCaption: false });
        visibleRef.current = true; setVisible(true); onOpenRef.current?.();
      });
    }
  }, [background, enabled, isCurrentOwner, pending, queue, show]);
  drainRef.current = drain;
  const openPayload = useCallback(async (payload: SharedPayload) => {
    const normalized = parseSharedIntent({ text: payload.sharedText || payload.caption, webUrl: payload.url });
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
      background.setContext(enabled, visibleRef.current && !obscuredRef.current ? selectedRef.current : null, next === 'active');
      if (next === 'active' && enabled) background.syncJobs(queue.snapshot());
      if (next === 'active' && enabled) { void refreshResults(); void drain().catch((error) => setInboxError(toUserMessage(error))); }
    });
    const timer = setInterval(() => {
      const snapshot = queue.snapshot();
      if (enabled && snapshot.some((job) => job.status === 'queued' || job.status === 'extracting')) { background.syncJobs(snapshot); void refreshResults(); }
    }, 2000);
    return () => { subscription.remove(); clearInterval(timer); };
  }, [background, drain, enabled, queue, refreshResults]);
  useEffect(() => { void getAnalysisAlertPermission().then(setAlertPermission); }, []);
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
    const payload = parseSharedIntent({ text: intentText, webUrl: intentUrl, meta: { title: intentTitle } });
    if (onFolderLink?.(intentUrl) || onFolderLink?.(intentText) || onFolderLink?.(payload.url)) { resetShareIntent(); return; }
    void pending.put(payload).then(async () => {
      resetShareIntent(); // 보관이 성공한 뒤에만 네이티브 수신 상태를 비운다.
      await drainRef.current();
    }).catch((error) => {
      consumedRef.current = null; setSelectedId(null); selectedRef.current = null;
      setFallback({ ...INITIAL, stage: 'error', payload, message: toUserMessage(error), needsCaption: false });
      visibleRef.current = true; setVisible(true);
    });
  }, [drain, hasShareIntent, intentText, intentTitle, intentUrl, onFolderLink, pending, resetShareIntent, signature]);
  useEffect(() => {
    let active = true;
    const open = (url: string | null) => {
      if (!active) return;
      const reviewId = parseAnalysisReviewLink(url);
      if (reviewId) { setPendingTarget(reviewId); return; }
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
  }, [onFolderLink, openPayload]);
  useEffect(() => { if (enabled && pendingTarget) void openReview(pendingTarget); }, [enabled, openReview, pendingTarget]);
  useEffect(() => {
    if (!intentError) return;
    setFallback({ ...INITIAL, stage: 'error', message: '공유 내용을 읽지 못했어요. 받은 내용은 다시 시도하거나 직접 검색할 수 있어요.', needsCaption: true });
    visibleRef.current = true; setVisible(true);
  }, [intentError]);
  const selected = jobs.find((job) => job.id === selectedId) ?? null;
  const state = selected ? viewState(selected) : fallback;
  const retryWithCaption = useCallback(async (caption: string) => {
    if (selectedId) { background.allowRetry(selectedId); await queue.retry(selectedId, caption); return; }
    if (fallback.payload) await openPayload(parseSharedIntent({ webUrl: fallback.payload.url, text: caption }));
  }, [background, fallback.payload, openPayload, queue, selectedId]);
  const retry = useCallback(async () => {
    if (selectedId) { background.allowRetry(selectedId); await queue.retry(selectedId); return; }
    if (fallback.reviewId) { await openReview(fallback.reviewId); return; }
    if (fallback.payload) await openPayload(fallback.payload);
  }, [background, fallback.payload, fallback.reviewId, openPayload, openReview, queue, selectedId]);
  const cancelExtract = useCallback(() => { if (selectedId) { background.cancelJob(selectedId); void queue.cancel(selectedId).catch((error) => setInboxError(toUserMessage(error))); } }, [background, queue, selectedId]);
  const dismiss = useCallback(() => { visibleRef.current = false; background.setContext(enabled, null, appStateRef.current === 'active'); setVisible(false); setFallback(INITIAL); }, [background, enabled]);
  const saveDraft = useCallback((payload: PlacePayload) => selectedId ? queue.save(selectedId, payload) : api.createPlace(payload), [api, queue, selectedId]);
  const markSaved = useCallback(async (place: Place) => { if (selectedId) await queue.markSaved(selectedId, place); }, [queue, selectedId]);
  const forgetSaved = useCallback(async () => { if (selectedId) await queue.forgetSaved(selectedId); }, [queue, selectedId]);
  return { ...state, isActive: enabled && visible && state.stage !== 'idle', jobs, inboxError, alertPermission, nativeBackgroundAvailable: background.available, openPayload, openReview, refreshResults, retryWithCaption, retry, cancelExtract, dismiss, saveDraft, markSaved, forgetSaved, requestResultAlerts };
}
