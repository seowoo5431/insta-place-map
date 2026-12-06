/**
 * 앱 톤의 안내(#36) — 시스템 알림창 대신 한 줄 스낵바와 앱 안 확인 카드.
 *
 * - `showToast`: 화면 맨 아래 한 줄 안내. App 이 등록한 Snackbar 핸들러로 그린다.
 * - `requestInAppConfirm`: 되돌릴 수 없는 동작 앞의 확인 카드. App 이 띄우는
 *   `AppDialog` 가 응답하고, 응답이 오면 `true/false` 로 돌려준다.
 * - 호스트(App)가 아직 없으면(테스트·웹 미리보기) `requestInAppConfirm` 이 `null` 을
 *   돌려주고, 호출부(`utils/confirmAction`)가 네이티브 알림창으로 대신한다.
 */

export type ToastTone = 'info' | 'success' | 'error';

export interface ToastOptions {
  tone?: ToastTone;
  actionLabel?: string;
  onAction?: () => void;
  durationMs?: number;
}

type ToastHandler = (message: string, options: ToastOptions) => void;

let toastHandler: ToastHandler | null = null;

/** App 이 스낵바를 그릴 준비가 되면 등록한다. 해지 함수를 돌려준다. */
export function registerToastHandler(handler: ToastHandler): () => void {
  toastHandler = handler;
  return () => {
    if (toastHandler === handler) toastHandler = null;
  };
}

/** 어느 화면에서든 한 줄 안내를 띄운다. 호스트가 없으면 조용히 지나간다. */
export function showToast(message: string, options: ToastOptions = {}): void {
  if (!message.trim()) return;
  toastHandler?.(message, options);
}

export interface ConfirmDialogOptions {
  title: string;
  message?: string;
  confirmLabel: string;
  cancelLabel?: string;
  destructive?: boolean;
}

export interface PendingConfirm extends ConfirmDialogOptions {
  id: number;
  cancelLabel: string;
  destructive: boolean;
  resolve: (ok: boolean) => void;
}

type ConfirmListener = (pending: PendingConfirm | null) => void;

let nextId = 1;
let pending: PendingConfirm | null = null;
const listeners = new Set<ConfirmListener>();

/** `AppDialog` 가 구독한다. 해지 함수를 돌려준다. */
export function subscribeConfirm(listener: ConfirmListener): () => void {
  listeners.add(listener);
  listener(pending);
  return () => {
    listeners.delete(listener);
  };
}

function publish(): void {
  for (const listener of listeners) listener(pending);
}

/**
 * 앱 안 확인 카드를 띄우고 응답을 기다린다. 띄울 호스트가 없으면 `null`.
 * 새 요청이 오면 이전 요청은 취소(false)로 끝낸다(카드는 한 번에 하나).
 */
export function requestInAppConfirm(options: ConfirmDialogOptions): Promise<boolean> | null {
  if (listeners.size === 0) return null;
  pending?.resolve(false);
  return new Promise<boolean>((resolve) => {
    pending = {
      ...options,
      id: nextId++,
      cancelLabel: options.cancelLabel ?? '취소',
      destructive: options.destructive ?? true,
      resolve,
    };
    publish();
  });
}

/** 카드의 답. 확인(true)이면 호출부가 실제 동작을 한다. */
export function answerConfirm(ok: boolean): void {
  const target = pending;
  if (!target) return;
  pending = null;
  publish();
  target.resolve(ok);
}

export interface ChoiceOption {
  label: string;
  destructive?: boolean;
}

export interface PendingChoice {
  id: number;
  title: string;
  message?: string;
  options: ChoiceOption[];
  resolve: (index: number) => void;
}

let pendingChoice: PendingChoice | null = null;
const choiceListeners = new Set<(pending: PendingChoice | null) => void>();

/** `AppDialog` 가 선택 카드(여러 동작)를 구독한다. */
export function subscribeChoice(listener: (pending: PendingChoice | null) => void): () => void {
  choiceListeners.add(listener);
  listener(pendingChoice);
  return () => {
    choiceListeners.delete(listener);
  };
}

function publishChoice(): void {
  for (const listener of choiceListeners) listener(pendingChoice);
}

/**
 * 앱 안 선택 카드(신고·숨기기·취소처럼 세 갈래 이상). 고른 번호를 돌려주고,
 * 바깥을 누르면 `-1`(취소). 띄울 호스트가 없으면 `null`.
 */
export function requestInAppChoice(options: {
  title: string;
  message?: string;
  options: ChoiceOption[];
}): Promise<number> | null {
  if (choiceListeners.size === 0) return null;
  pendingChoice?.resolve(-1);
  return new Promise<number>((resolve) => {
    pendingChoice = { ...options, id: nextId++, resolve };
    publishChoice();
  });
}

export function answerChoice(index: number): void {
  const target = pendingChoice;
  if (!target) return;
  pendingChoice = null;
  publishChoice();
  target.resolve(index);
}

/** 테스트용: 대기 중인 요청·구독을 비운다. */
export function resetAppFeedback(): void {
  pending?.resolve(false);
  pending = null;
  pendingChoice?.resolve(-1);
  pendingChoice = null;
  listeners.clear();
  choiceListeners.clear();
  toastHandler = null;
}
