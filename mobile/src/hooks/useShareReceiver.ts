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
 */
export type ShareStage = 'idle' | 'extracting' | 'ready' | 'needs_caption' | 'error';

export interface ShareReceiverState {
  stage: ShareStage;
  payload: SharedPayload | null;
  extract: ExtractResponse | null;
  message: string | null;
  needsCaption: boolean;
}

export interface ShareReceiverHandle extends ShareReceiverState {
  /** 공유/딥링크로 초안 화면이 열려 있는지 */
  isActive: boolean;
  /** 직접 붙여넣은 링크·캡션으로 같은 초안 흐름을 연다. */
  openPayload(payload: SharedPayload): Promise<void>;
  retryWithCaption(caption: string): Promise<void>;
  retry(): Promise<void>;
  dismiss(): void;
}

const INITIAL: ShareReceiverState = {
  stage: 'idle',
  payload: null,
  extract: null,
  message: null,
  needsCaption: false,
};

export function useShareReceiver(api: ApiClient): ShareReceiverHandle {
  const { hasShareIntent, shareIntent, resetShareIntent, error: intentError } = useShareIntentContext();
  const [state, setState] = useState<ShareReceiverState>(INITIAL);

  const requestIdRef = useRef(0);
  const consumedRef = useRef<string | null>(null);
  const payloadRef = useRef<SharedPayload | null>(null);
  const captionRef = useRef<string>('');
  const stageRef = useRef<ShareStage>('idle');

  useEffect(() => {
    stageRef.current = state.stage;
  }, [state.stage]);

  const runExtract = useCallback(
    async (payload: SharedPayload, captionOverride?: string) => {
      const requestId = requestIdRef.current + 1;
      requestIdRef.current = requestId;
      const caption = (captionOverride ?? payload.caption).trim();
      captionRef.current = caption;
      payloadRef.current = payload;

      setState({ stage: 'extracting', payload, extract: null, message: null, needsCaption: false });
      try {
        const result = await api.extractPlace({ url: payload.url, text: caption || null });
        if (requestIdRef.current !== requestId) return;
        setState({
          stage: result.seek_text ? 'needs_caption' : 'ready',
          payload,
          extract: result,
          message: null,
          needsCaption: result.seek_text,
        });
      } catch (error) {
        if (requestIdRef.current !== requestId) return;
        setState({
          stage: 'error',
          payload,
          extract: null,
          message: toUserMessage(error),
          needsCaption: false,
        });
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

    if (payload.source === 'empty') {
      payloadRef.current = payload;
      setState({
        stage: 'needs_caption',
        payload,
        extract: null,
        message: '공유한 내용에서 링크나 글을 찾지 못했어요. 캡션을 붙여넣어 주세요.',
        needsCaption: true,
      });
      return;
    }
    void runExtract(payload);
  }, [hasShareIntent, signature, intentText, intentUrl, intentTitle, resetShareIntent, runExtract]);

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
      void runExtract(payload);
    };
    void Linking.getInitialURL().then(open).catch(() => undefined);
    const subscription = Linking.addEventListener('url', (event) => open(event.url));
    return () => {
      cancelled = true;
      subscription.remove();
    };
  }, [runExtract]);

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
          }
        : prev,
    );
  }, [intentError]);

  const openPayload = useCallback(
    async (payload: SharedPayload) => {
      const normalized = parseSharedIntent({ text: payload.sharedText || payload.caption, webUrl: payload.url });
      await runExtract(normalized);
    },
    [runExtract],
  );

  const retryWithCaption = useCallback(
    async (caption: string) => {
      const payload = payloadRef.current;
      if (!payload) return;
      void runExtract(payload, caption);
    },
    [runExtract],
  );

  const retry = useCallback(async () => {
    const payload = payloadRef.current;
    if (!payload) return;
    void runExtract(payload, captionRef.current);
  }, [runExtract]);

  const dismiss = useCallback(() => {
    requestIdRef.current += 1;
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
    dismiss,
  };
}
