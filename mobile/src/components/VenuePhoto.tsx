import { useEffect, useState, type ReactElement } from 'react';
import { Linking, StyleSheet, TurboModuleRegistry, View } from 'react-native';

import type { ApiClient } from '../api/client';
import type { MapSymbolPlace, MapSymbolTap } from '../api/types';
import { radius } from '../theme';

// 사진 모듈이 들어가기 전 개발 클라이언트에서도 핀을 계속 열 수 있게 한다.
const WebView = TurboModuleRegistry.get('RNCWebViewModule')
  ? (require('react-native-webview') as typeof import('react-native-webview')).WebView
  : null;
const LOAD_TIMEOUT_MS = 12_000;

type PhotoTarget =
  | { placeId: string; symbol?: never; place?: never }
  | { placeId?: never; symbol: MapSymbolTap; place: Pick<MapSymbolPlace, 'name' | 'address'> };

export function VenuePhoto({ api, placeId, symbol, place, fallback }: {
  api: ApiClient; fallback?: ReactElement | null;
} & PhotoTarget) {
  const key = placeId ?? JSON.stringify([symbol, place.name, place.address]);
  const [photo, setPhoto] = useState<{ key: string; uri: string | null } | null>(null);

  useEffect(() => {
    if (!WebView) return;
    const controller = new AbortController();
    const unavailable = () => setPhoto({ key, uri: null });
    const timer = setTimeout(() => { unavailable(); controller.abort(); }, LOAD_TIMEOUT_MS);
    const request = symbol
      ? api.getMapSymbol(symbol, { includePhoto: true, signal: controller.signal }).then((result) =>
        result.place?.name === place.name && result.place.address === place.address ? result.photo_path : null)
      : api.getVenuePhoto(placeId, { signal: controller.signal }).then((result) => result.photo_path);
    void request.then((path) => {
      if (controller.signal.aborted) return;
      if (path && /^\/venue-photos\/[A-Za-z0-9_-]{1,300}$/.test(path)) setPhoto({ key, uri: `${api.baseUrl}${path}` });
      else unavailable();
    }).catch(() => { if (!controller.signal.aborted) unavailable(); }).finally(() => clearTimeout(timer));
    return () => { clearTimeout(timer); controller.abort(); };
  }, [api, key, place, placeId, symbol]);

  if (photo?.key === key && photo.uri) {
    return <PhotoWidget key={photo.uri} uri={photo.uri} fallback={fallback} />;
  }
  return fallback ?? null;
}

function PhotoWidget({ uri, fallback }: { uri: string; fallback?: ReactElement | null }) {
  const origin = new URL(uri).origin;
  const [height, setHeight] = useState(0);
  const [failed, setFailed] = useState(false);
  const ready = height > 0;

  useEffect(() => {
    if (ready || failed) return;
    const timer = setTimeout(() => setFailed(true), LOAD_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [ready, failed]);

  if (!WebView || failed) return fallback ?? null;
  const openLink = (url: string) => {
    if (url.startsWith('https://')) void Linking.openURL(url).catch(() => undefined);
  };

  return (
    <>
      {!ready ? fallback : null}
      <View style={ready ? [styles.frame, { height }] : styles.pending}
        pointerEvents={ready ? 'auto' : 'none'} accessibilityElementsHidden={!ready}
        importantForAccessibility={ready ? 'auto' : 'no-hide-descendants'}>
        <WebView
          source={{ uri }}
          originWhitelist={['*']}
          javaScriptEnabled
          sharedCookiesEnabled={false}
          thirdPartyCookiesEnabled={false}
          scrollEnabled={false}
          onShouldStartLoadWithRequest={(request) => {
            if (request.url === uri || request.url === 'about:blank') return true;
            if (request.isTopFrame !== false) openLink(request.url);
            return false;
          }}
          onOpenWindow={({ nativeEvent }) => openLink(nativeEvent.targetUrl)}
          onError={() => setFailed(true)}
          onHttpError={({ nativeEvent }) => {
            if (nativeEvent.url === uri) setFailed(true);
          }}
          onMessage={({ nativeEvent }) => {
            // Android의 WebView 메시지는 전체 주소 대신 HTTPS 출처만 전달할 수 있다.
            if (nativeEvent.url !== uri && nativeEvent.url !== origin && nativeEvent.url !== `${origin}/`) return;
            if (nativeEvent.data === 'error') {
              setFailed(true);
              return;
            }
            const nextHeight = Number(nativeEvent.data);
            if (Number.isInteger(nextHeight) && nextHeight > 0 && nextHeight <= 720) setHeight(nextHeight);
          }}
        />
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  frame: { overflow: 'hidden', borderRadius: radius.lg },
  pending: { position: 'absolute', left: 0, right: 0, top: 0, height: 1, opacity: 0, overflow: 'hidden' },
});
