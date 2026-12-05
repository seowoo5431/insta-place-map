import { useCallback, useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

import {
  DEFAULT_DECORATIVE_MOTION,
  loadMotionPreference,
  resolveDecorativeMotion,
  saveMotionPreference,
} from '../services/motionPreference';

/**
 * 기기 설정(동작 줄이기) + 사용자 토글을 합친 "지금 애니메이션을 그릴지".
 * - 기기 설정이 바뀌면 즉시 반영한다.
 * - 토글은 AsyncStorage 에 저장한다(저장 실패해도 이번 실행에는 적용).
 */
export interface MotionPreferenceHandle {
  /** 실제로 그릴지(= userEnabled && !systemReduceMotion) */
  animated: boolean;
  /** 사용자가 켜 두었는지(기기 설정과 별개) */
  userEnabled: boolean;
  systemReduceMotion: boolean;
  /** 설정을 읽기 전에는 false 로 두어 첫 프레임이 움직이지 않게 한다. */
  ready: boolean;
  toggle(): void;
}

export function useMotionPreference(): MotionPreferenceHandle {
  const [userEnabled, setUserEnabled] = useState(DEFAULT_DECORATIVE_MOTION);
  const [systemReduceMotion, setSystemReduceMotion] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let systemChanged = false;
    const readSystem = AccessibilityInfo.isReduceMotionEnabled()
      .then((value) => Boolean(value))
      .catch(() => false);

    void Promise.all([readSystem, loadMotionPreference(AsyncStorage, false)]).then(([reduce, loaded]) => {
      if (cancelled) return;
      if (!systemChanged) setSystemReduceMotion(reduce || loaded.systemReduceMotion);
      setUserEnabled(loaded.userEnabled);
      setReady(true);
    });

    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', (value) => {
      systemChanged = true;
      setSystemReduceMotion(Boolean(value));
    });
    return () => {
      cancelled = true;
      subscription.remove();
    };
  }, []);

  const toggle = useCallback(() => {
    if (!ready) return;
    setUserEnabled((current) => {
      const next = !current;
      void saveMotionPreference(AsyncStorage, next);
      return next;
    });
  }, [ready]);

  return {
    animated: ready && resolveDecorativeMotion({ userEnabled, systemReduceMotion }),
    userEnabled,
    systemReduceMotion,
    ready,
    toggle,
  };
}
