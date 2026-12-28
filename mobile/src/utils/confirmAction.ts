import { Alert, Platform } from 'react-native';

import { requestInAppConfirm } from '../services/appFeedback';

export interface ConfirmActionOptions {
  /** 확인창 제목. 무엇을 하려는지 한 줄로. */
  title: string;
  /** 되돌릴 수 없는 결과를 알리는 문장. */
  message?: string;
  /** 실행 버튼 글자(예: "지우기", "폐기"). */
  confirmLabel: string;
  cancelLabel?: string;
  /** 되돌릴 수 없는 동작이면 빨간 버튼으로 띄운다. */
  destructive?: boolean;
  /** 사용자가 실행을 누른 뒤에만 부른다. */
  onConfirm: () => void;
  onCancel?: () => void;
}

/** 큐에서는 거절도 기다려야 다음 카드가 이전 카드를 덮어쓰지 않는다. */
export function confirmQueuedAction(options: Omit<ConfirmActionOptions, 'onConfirm' | 'onCancel'>): Promise<boolean> {
  return new Promise((resolve) => {
    confirmAction({ ...options, onConfirm: () => resolve(true), onCancel: () => resolve(false) });
  });
}

/**
 * 되돌릴 수 없는 동작 앞에 한 번 확인한다(핀맵 보완).
 *
 * 앱이 떠 있으면 `AppDialog`(흰 카드)로 묻는다(#36). 테스트·웹 미리보기처럼 카드 호스트가
 * 없을 때만 네이티브 `Alert.alert`(웹은 `confirm`)로 대신한다. 사용자가 확인을 누르기 전에는
 * `onConfirm` 을 절대 부르지 않는다(취소·바깥 탭 모두 취소).
 */
export function confirmAction({
  title,
  message,
  confirmLabel,
  cancelLabel = '취소',
  destructive = true,
  onConfirm,
  onCancel,
}: ConfirmActionOptions): void {
  const inApp = requestInAppConfirm({ title, message, confirmLabel, cancelLabel, destructive });
  if (inApp) {
    void inApp.then((ok) => {
      if (ok) onConfirm();
      else onCancel?.();
    });
    return;
  }
  if (Platform.OS === 'web') {
    const confirmFn = (globalThis as { confirm?: (text: string) => boolean }).confirm;
    const ok = typeof confirmFn === 'function' ? confirmFn([title, message].filter(Boolean).join('\n\n')) : false;
    if (ok) onConfirm();
    else onCancel?.();
    return;
  }
  Alert.alert(title, message, [
    { text: cancelLabel, style: 'cancel', onPress: onCancel },
    {
      text: confirmLabel,
      style: destructive ? 'destructive' : 'default',
      onPress: onConfirm,
    },
  ], onCancel ? { onDismiss: onCancel } : undefined);
}
