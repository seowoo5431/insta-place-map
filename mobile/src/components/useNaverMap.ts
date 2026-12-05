import { useEffect, useState } from 'react';
import { Platform, TurboModuleRegistry } from 'react-native';
import Constants from 'expo-constants';
import { canUseNativeMap } from '../utils/mapAvailability';

type NaverSdk = typeof import('@mj-studio/react-native-naver-map');

/** 기존 개발 APK는 네이버 네이티브 모듈이 없어도 번들을 열 수 있다. */
export function useNaverMap(): NaverSdk | null {
  const [sdk, setSdk] = useState<NaverSdk | null>(null);
  useEffect(() => {
    try {
      const configured = Constants.expoConfig?.extra?.naverMapEnabled === true;
      const installed = Boolean(TurboModuleRegistry.get('RNCNaverMapUtil'));
      if (!canUseNativeMap(Platform.OS, configured, installed)) return;
      const naver: NaverSdk = require('@mj-studio/react-native-naver-map');
      const subscription = naver.addNaverMapAuthFailureListener(() => setSdk(null));
      setSdk(naver);
      return () => {
        try { subscription.remove(); }
        catch { /* 화면을 닫는 중 SDK의 UI 스레드가 응답하지 않아도 다음 화면을 열 수 있다. */ }
      };
    } catch {
      // SDK가 응답하지 않으면 장소 검색과 저장 목록을 도식 지도 위에서 계속 보여 준다.
      setSdk(null);
    }
  }, []);
  return sdk;
}

export type MapRegion = import('@mj-studio/react-native-naver-map').Region;

/** 화면 코드의 중심 좌표를 네이버 SDK에 넘길 남서쪽 좌표로 변환한다. */
export function naverBounds(region: MapRegion): MapRegion {
  return {
    ...region,
    latitude: region.latitude - region.latitudeDelta / 2,
    longitude: region.longitude - region.longitudeDelta / 2,
  };
}
