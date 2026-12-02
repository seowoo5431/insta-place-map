import { useCallback, useEffect, useRef, useState } from 'react';
import * as Linking from 'expo-linking';
import { useShareIntentContext } from 'expo-share-intent';

import type { ApiClient } from '../api/client';
import { toUserMessage } from '../api/client';
import type { ExtractResponse } from '../api/types';
import { parseShareDeepLink, parseSharedIntent, type SharedPayload } from '../utils/shareInput';

/**
 * 공유 시트 → 초안 화면.
 *
 * 1. iOS Share Extension / Android ACTION_SEND 로 들어온 URL·텍스트를 받는다.
 * 2. `POST /api/places/extract` 로 초안을 만든다.
 * 3. 수신 상태를 즉시 초기화해, 앱을 다시 열어도 같은 항목이 또 뜨지 않게 한다.
 *
 * 추출 요청·사용자 확인은 항상 본 앱에서 실행한다(확장은 데이터 인계만 담당).
 *
 * 중복 요청·취소(이번 스프린트):
 * - 추출 중에는 같은 요청을 다시 보내지 않는다(연속 탭·딥링크 재진입).
 * - 새 입력으로 다시 시작할 때는 앞선 요청을 `AbortController`로 끊는다.
 * - `cancelExtract()`는 요청만 끊고 `payload`는 남겨, 같은 링크로 다시 시도하거나 캡션을 넣을 수 있게 한다.
 */
export type ShareStage = 'idle' | 'extracting' | 'ready' | 'needs_caption' | 'canceled' | 'error';

export interface ShareReceiverState {
  stage: ShareStage;
  payload: SharedPayload | null;
  extract: ExtractResponse | null;
  message: string | null;
  needsCaption: boolean;
  /** 추출을 시작한 시각(ms). 화면이 실제로 흐른 시간만 표시한다. */
  extractingSince: number | null;
}

export interface ShareReceiverHandle extends ShareReceiverState {
  /** 공유/딥링크로 초안 화면이 열려 있는지 */
  isActive: boolean;
  /** 직접 붙여넣은 링크·캡션으로 같은 초안 흐름을 연다. */
  openPayload(payload: SharedPayload): Promise<void>;
  retryWithCaption(caption: string): Promise<void>;
  retry(): Promise<void>;
  /** 진행 중인 추출을 끊고 입력은 남긴다. */
  cancelExtract(): void;
  dismiss(): void;
}

const INITIAL: ShareReceiverState = {
  stage: 'idle',
  payload: null,
  extract: null,
  message: null,
  needsCaption: false,
  extractingSince: null,
};

function isAbortError(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && (error as { code?: string }).code === 'aborted');
}

export function useShareReceiver(
  api: ApiClient,
  onFolderLink?: (url: string | null) => boolean,
): ShareReceiverHandle {
  const { hasShareIntent, shareIntent, resetShareIntent, error: intentError } = useShareIntentContext();
  const [state, setState] = useState<ShareReceiverState>(INITIAL);

  const requestIdRef = useRef(0);
  const consumedRef = useRef<string | null>(null);
  const payloadRef = useRef<SharedPayload | null>(null);
  const captionRef = useRef<string>('');
  const stageRef = useRef<ShareStage>('idle');
  const abortRef = useRef<AbortController | null>(null);
  const extractingRef = useRef(false);

  useEffect(() => {
    stageRef.current = state.stage;
  }, [state.stage]);

  const runExtract = useCallback(
    async (payload: SharedPayload, captionOverride?: string, options: { force?: boolean } = {}) => {
      // 추출 중에는 같은 요청을 겹쳐 보내지 않는다. 다만 사용자가 새 링크를 넣거나 "다시 시도"를
      // 누른 경우(force)에는 앞선 요청을 끊고 새로 시작한다 — 두 응답이 서로를 덮어쓰지 않는다.
      if (extractingRef.current) {
        if (!options.force) return;
        abortRef.current?.abort();
      }

      const requestId = requestIdRef.current + 1;
      requestIdRef.current = requestId;
      const controller = new AbortController();
      abortRef.current = controller;
      extractingRef.current = true;

      const caption = (captionOverride ?? payload.caption).trim();
      captionRef.current = caption;
      payloadRef.current = payload;

      setState({
        stage: 'extracting',
        payload,
        extract: null,
        message: null,
        needsCaption: false,
        extractingSince: Date.now(),
      });
      try {
        const result = await api.extractPlace({ url: payload.url, text: caption || null }, { signal: controller.signal });
        if (requestIdRef.current !== requestId) return;
        setState({
          stage: result.seek_text ? 'needs_caption' : 'ready',
          payload,
          extract: result,
          message: null,
          needsCaption: result.seek_text,
          extractingSince: null,
        });
      } catch (error) {
        if (requestIdRef.current !== requestId) return;
        // 취소는 실패가 아니다: cancelExtract()가 이미 화면 상태를 정리했다.
        if (isAbortError(error)) return;
        setState({
          stage: 'error',
          payload,
          extract: null,
          message: toUserMessage(error),
          needsCaption: false,
          extractingSince: null,
        });
      } finally {
        if (requestIdRef.current === requestId) {
          extractingRef.current = false;
          abortRef.current = null;
        }
      }
    },
    [api],
  );

  // 공유 시트에서 넘어온 값
  const intentText = shareIntent?.text ?? null;
  const intentUrl = shareIntent?.webUrl ?? null;
  const intentTitle = shareIntent?.meta?.title ?? null;
  const signature = `${intentText ?? ''}\u0000${intentUrl ?? ''}`;

  useEffect(() => {
    if (!hasShareIntent) return;
    if (consumedRef.current === signature) return;
    consumedRef.current = signature;

    const payload = parseSharedIntent({ text: intentText, webUrl: intentUrl, meta: { title: intentTitle } });
    // 네이티브 수신 상태를 바로 비운다(재실행 시 같은 항목이 다시 열리지 않게).
    resetShareIntent();

    if (onFolderLink?.(intentUrl) || onFolderLink?.(intentText) || onFolderLink?.(payload.url)) return;

    if (payload.source === 'empty') {
      payloadRef.current = payload;
      setState({
        stage: 'needs_caption',
        payload,
        extract: null,
        message: '공유한 내용에서 링크나 글을 찾지 못했어요. 캡션을 붙여넣어 주세요.',
        needsCaption: true,
        extractingSince: null,
      });
      return;
    }
    void runExtract(payload);
  }, [hasShareIntent, signature, intentText, intentUrl, intentTitle, resetShareIntent, runExtract, onFolderLink]);

  // `pinmap://share?url=…&text=…` 딥링크(웹의 /share 와 같은 역할)
  useEffect(() => {
    let cancelled = false;
    const open = (incoming: string | null) => {
      // 공유 시트로 이미 초안이 열려 있으면 같은 링크를 두 번 처리하지 않는다.
      if (stageRef.current !== 'idle') return;
      const link = parseShareDeepLink(incoming);
      if (!link || cancelled) return;
      const payload = parseSharedIntent({ text: link.text, webUrl: link.url, meta: { title: link.title } });
      if (payload.source === 'empty') return;
      if (onFolderLink?.(link.url) || onFolderLink?.(link.text) || onFolderLink?.(payload.url)) return;
      void runExtract(payload);
    };
    void Linking.getInitialURL().then(open).catch(() => undefined);
    const subscription = Linking.addEventListener('url', (event) => open(event.url));
    return () => {
      cancelled = true;
      subscription.remove();
    };
  }, [onFolderLink, runExtract]);

  // 플러그인 자체 오류(지원하지 않는 유형 등)
  useEffect(() => {
    if (!intentError) return;
    setState((prev) =>
      prev.stage === 'idle'
        ? {
            stage: 'error',
            payload: null,
            extract: null,
            message: `공유 내용을 받지 못했어요. ${intentError}`,
            needsCaption: true,
            extractingSince: null,
          }
        : prev,
    );
  }, [intentError]);

  const openPayload = useCallback(
    async (payload: SharedPayload) => {
      const normalized = parseSharedIntent({ text: payload.sharedText || payload.caption, webUrl: payload.url });
      if (onFolderLink?.(payload.sharedText) || onFolderLink?.(normalized.url)) return;
      await runExtract(normalized, undefined, { force: true });
    },
    [onFolderLink, runExtract],
  );

  const retryWithCaption = useCallback(
    async (caption: string) => {
      const payload = payloadRef.current;
      if (!payload) return;
      await runExtract(payload, caption, { force: true });
    },
    [runExtract],
  );

  const retry = useCallback(async () => {
    const payload = payloadRef.current;
    if (!payload) return;
    await runExtract(payload, captionRef.current, { force: true });
  }, [runExtract]);

  const cancelExtract = useCallback(() => {
    const payload = payloadRef.current;
    requestIdRef.current += 1; // 늦게 도착한 응답이 화면을 덮지 않게
    abortRef.current?.abort();
    abortRef.current = null;
    extractingRef.current = false;
    if (!payload) return;
    setState({
      stage: 'canceled',
      payload,
      extract: null,
      message: '추출을 멈췄어요. 링크와 캡션은 그대로 두었어요.',
      needsCaption: false,
      extractingSince: null,
    });
  }, []);

  const dismiss = useCallback(() => {
    requestIdRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    extractingRef.current = false;
    consumedRef.current = null;
    payloadRef.current = null;
    captionRef.current = '';
    resetShareIntent();
    setState(INITIAL);
  }, [resetShareIntent]);

  return {
    ...state,
    isActive: state.stage !== 'idle',
    openPayload,
    retryWithCaption,
    retry,
    cancelExtract,
    dismiss,
  };
}
