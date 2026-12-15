import { useEffect, useRef, useState } from 'react';

import {
  activateOverlayHost,
  createOverlayHostId,
  deactivateOverlayHost,
  isModalOverlayOpen,
  isOverlayHostTop,
  subscribeOverlayHosts,
  subscribeToast,
  type HostToast,
} from '../services/appFeedback';

/**
 * 지금 화면에서 카드·안내를 그릴 자리(오버레이 호스트)인지.
 *
 * - 마운트되면 스택에 자리를 알리고, 마지막에 자리한 호스트만 `true` 다.
 * - `<Modal>` 로 열린 화면은 그 안에 `<AppDialogLayer />` 를 두어, 떠 있는 동안 맨 위 호스트가
 *   된다(iOS 는 형제 Modal 을 겹쳐 present 하지 못한다 — `services/appFeedback` 주석 참고).
 */
export function useOverlayHost(): boolean {
  const idRef = useRef(0);
  if (idRef.current === 0) idRef.current = createOverlayHostId();
  const [top, setTop] = useState(false);

  useEffect(() => {
    const id = idRef.current;
    const unsubscribe = subscribeOverlayHosts(() => setTop(isOverlayHostTop(id)));
    activateOverlayHost(id);
    return () => {
      unsubscribe();
      deactivateOverlayHost(id);
    };
  }, []);

  return top;
}

/** 지금 떠 있어야 하는 한 줄 안내(스낵바). 루트·모달 안 호스트가 같은 것을 본다. */
export function useHostToast(): HostToast | null {
  const [toast, setToast] = useState<HostToast | null>(null);
  useEffect(() => subscribeToast(setToast), []);
  return toast;
}

/**
 * 모달이 화면을 덮고 있는가(루트 스낵바를 그리지 않을지).
 *
 * 모달이 떠 있으면 루트에 그린 스낵바는 모달 창 뒤로 가려진다. 그때는 모달 안
 * `AppDialogLayer` 가 같은 안내를 그린다.
 */
export function useModalOverlayOpen(): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => subscribeOverlayHosts(() => setOpen(isModalOverlayOpen())), []);
  return open;
}
