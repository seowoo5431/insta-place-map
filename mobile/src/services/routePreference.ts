import AsyncStorage from '@react-native-async-storage/async-storage';
import { Alert } from 'react-native';

export type RouteProvider = 'naver' | 'kakao' | 'tmap';

const KEY = 'pinmap.route.provider.v1';

export async function getRouteProvider(): Promise<RouteProvider | null> {
  const value = await AsyncStorage.getItem(KEY).catch(() => null);
  return value === 'naver' || value === 'kakao' || value === 'tmap' ? value : null;
}

export function rememberRouteProvider(provider: RouteProvider): Promise<void> {
  return AsyncStorage.setItem(KEY, provider).catch(() => undefined);
}

export async function openWithRouteProvider(open: (provider: RouteProvider) => Promise<void>, choose = false): Promise<void> {
  const preferred = choose ? null : await getRouteProvider();
  if (preferred) {
    await open(preferred);
    return;
  }
  Alert.alert('어떤 지도로 길을 찾을까요?', '선택을 기억해 다음부터 바로 열어요.', [
    { text: '취소', style: 'cancel' },
    { text: '카카오맵', onPress: () => void open('kakao') },
    { text: '네이버지도', onPress: () => void open('naver') },
    { text: '티맵', onPress: () => void open('tmap') },
  ]);
}
