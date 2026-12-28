/**
 * 앱 톤의 안내(#36) — 시스템 알림창 대신 한 줄 스낵바와 앱 안 확인 카드.
 *
 * - `showToast`: 화면 맨 아래 한 줄 안내. 지금 맨 위 오버레이 호스트가 그린다.
 * - `requestInAppConfirm`: 되돌릴 수 없는 동작 앞의 확인 카드. 지금 맨 위 오버레이
 *   호스트(`AppDialog` 또는 모달 안의 `AppDialogLayer`)가 응답하고, 응답이 오면
 *   `true/false` 로 돌려준다.
 * - 호스트가 아직 없으면(테스트·웹 미리보기) `requestInAppConfirm` 이 `null` 을
 *   돌려주고, 호출부(`utils/confirmAction`)가 네이티브 알림창으로 대신한다.
 *
 * ## 왜 '호스트'가 여러 개인가 (2026-12-15)
 *
 * iOS 는 이미 떠 있는 `<Modal>` 위에 형제 `<Modal>` 을 새로 present 하지 못한다(안드로이드도
 * Modal 이 별도 창이라 루트 뷰는 그 뒤에 깔린다). 그래서 App 루트에만 카드·스낵바를 두면
 * 설정·위치 수정처럼 `<Modal>` 로 열린 화면 위에서는 카드가 뜨지 않고, `requestInAppConfirm`
 * 의 Promise 가 끝나지 않아 버튼이 '무반응'이 된다(TestFlight 1219 신고).
 *
 * 그래서 카드·안내를 그릴 수 있는 자리(호스트)를 스택으로 관리한다. **모달 안에서는 그 모달의
 * 마지막 자식으로 `<AppDialogLayer />` 를 두면** 그 모달이 떠 있는 동안 맨 위 호스트가 되어
 * 새 Modal 을 겹치지 않고 모달 안 뷰로 카드를 그린다. 모달이 닫히면(root 가 다시 맨 위가 되면)
 * 대기 중이던 요청은 자동으로 루트 호스트가 이어 그린다.
 */

export type ToastTone = 'info' | 'success' | 'error';

export interface ToastOptions {
  tone?: ToastTone;
  actionLabel?: string;
  onAction?: () => void;
  durationMs?: number;
}

/** 지금 떠 있어야 하는 한 줄 안내(스낵바) 하나. */
export interface HostToast {
  id: number;
  message: string;
  tone: ToastTone;
  actionLabel?: string;
  onAction?: () => void;
}

let hostToast: HostToast | null = null;
let toastTimer: ReturnType<typeof setTimeout> | null = null;
const toastListeners = new Set<(toast: HostToast | null) => void>();

function publishToast(): void {
  for (const listener of toastListeners) listener(hostToast);
}

/** 스낵바 하나를 구독한다(루트 스낵바·모달 안 안내가 같이 본다). 해지 함수를 돌려준다. */
export function subscribeToast(listener: (toast: HostToast | null) => void): () => void {
  toastListeners.add(listener);
  listener(hostToast);
  return () => {
    toastListeners.delete(listener);
  };
}

/** 지금 떠 있는 안내. */
export function currentToast(): HostToast | null {
  return hostToast;
}

/** 안내를 내린다(같은 id 를 넘기면 그 안내만, 아니면 지금 것을 내린다). */
export function dismissToast(id?: number): void {
  if (id !== undefined && hostToast && hostToast.id !== id) return;
  if (toastTimer) {
    clearTimeout(toastTimer);
    toastTimer = null;
  }
  if (!hostToast) return;
  hostToast = null;
  publishToast();
}

/**
 * 어느 화면에서든 한 줄 안내를 띄운다.
 *
 * 같은 문구가 연달아 와도 다시 보이도록 id 를 새로 준다. 시간이 지나면 스스로 내려간다
 * (호스트가 하나도 없으면 — 테스트·미리보기 — 조용히 지나간다).
 */
export function showToast(message: string, options: ToastOptions = {}): void {
  if (!message.trim()) return;
  if (toastTimer) {
    clearTimeout(toastTimer);
    toastTimer = null;
  }
  const id = nextId++;
  hostToast = {
    id,
    message,
    tone: options.tone ?? 'info',
    actionLabel: options.actionLabel,
    onAction: options.onAction,
  };
  publishToast();
  toastTimer = setTimeout(() => dismissToast(id), options.durationMs ?? 2600);
}

/**
 * 오버레이 호스트(카드·안내를 그릴 수 있는 자리) 스택.
 *
 * 마지막에 자리한 호스트가 맨 위다. 모달이 열려 있으면 그 모달 안의 `AppDialogLayer` 가
 * 맨 위가 되고, 모달이 닫히면 루트 `AppDialog` 가 다시 맨 위가 된다.
 */
let hostSeq = 1;
const overlayHosts: number[] = [];
const hostListeners = new Set<() => void>();

/** 호스트 자리 번호를 새로 만든다(렌더마다 새로 만들지 않도록 컴포넌트가 들고 있는다). */
export function createOverlayHostId(): number {
  return hostSeq++;
}

function publishHosts(): void {
  for (const listener of hostListeners) listener();
}

/** 호스트가 화면에 자리했다고 알린다(맨 위가 된다). */
export function activateOverlayHost(id: number): void {
  const at = overlayHosts.indexOf(id);
  if (at >= 0) overlayHosts.splice(at, 1);
  overlayHosts.push(id);
  publishHosts();
}

/** 호스트가 화면에서 빠졌다고 알린다(그 아래 호스트가 맨 위가 된다). */
export function deactivateOverlayHost(id: number): void {
  const at = overlayHosts.indexOf(id);
  if (at < 0) return;
  overlayHosts.splice(at, 1);
  publishHosts();
}

/** 지금 맨 위 호스트인가(카드·안내를 그릴 차례). */
export function isOverlayHostTop(id: number): boolean {
  return overlayHosts.length > 0 && overlayHosts[overlayHosts.length - 1] === id;
}

/**
 * 모달 안 호스트가 하나라도 떠 있는가.
 *
 * 루트 호스트는 늘 자리해 있으므로 2개 이상이면 모달이 화면을 덮고 있다는 뜻이다.
 * 이때 루트 스낵바는 모달 창 뒤에 가려지므로 그리지 않고, 모달 안 안내가 대신 그린다.
 */
export function isModalOverlayOpen(): boolean {
  return overlayHosts.length > 1;
}

/** 호스트 자리 변화(모달이 열리고 닫힐 때)를 구독한다. 해지 함수를 돌려준다. */
export function subscribeOverlayHosts(listener: () => void): () => void {
  hostListeners.add(listener);
  return () => {
    hostListeners.delete(listener);
  };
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
export function answerConfirm(ok: boolean, requestId: number): void {
  const target = pending;
  // 교체되거나 선택창 뒤에 가려진 카드의 늦은 탭은 무시한다.
  if (!target || target.id !== requestId || pendingChoice) return;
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

export function answerChoice(index: number, requestId: number): void {
  const target = pendingChoice;
  if (!target || target.id !== requestId) return;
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
  if (toastTimer) {
    clearTimeout(toastTimer);
    toastTimer = null;
  }
  hostToast = null;
  toastListeners.clear();
  overlayHosts.length = 0;
  hostListeners.clear();
}
