import {  useEffect, useRef, useState, type ReactElement, useMemo } from 'react';
import { Image } from 'expo-image';
import { Linking, StyleSheet, TurboModuleRegistry, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import type { ApiClient } from '../api/client';
import type { MapSymbolPlace, MapSymbolTap, VenuePhotoAttribution } from '../api/types';
import { AppText as Text } from './AppText';
import { PressableScale } from './PressableScale';
import { radius, spacing, typography } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';

// 사진 모듈이 들어가기 전 개발 클라이언트에서도 핀을 계속 열 수 있게 한다.
const WebView = TurboModuleRegistry.get('RNCWebViewModule')
  ? (require('react-native-webview') as typeof import('react-native-webview')).WebView
  : null;
const LOAD_TIMEOUT_MS = 12_000;
// 웹뷰 위젯 대신 서버가 프록시한 이미지를 바로 그린다(#32). 실패하면 예전 웹뷰로 한 번 더.
const IMAGE_WIDTH = 800;
const IMAGE_HEIGHT = 176;

type PhotoTarget =
  | { placeId: string; symbol?: never; place?: never }
  | { placeId?: never; symbol: MapSymbolTap; place: Pick<MapSymbolPlace, 'name' | 'address'> };

/**
 * 매장 사진(Google Places).
 *
 * 예전에는 카드마다 WebView 로 위젯 HTML 을 띄워, 사진이 뜰 때까지 12초 동안 빈 자리였고
 * 스크롤마다 위젯이 다시 로드됐다. 지금은 서버(`/venue-photos/{token}/image`)가 사진 바이트를
 * 바로 주고 앱은 `expo-image`(메모리·디스크 캐시)로 그린다. 이미지가 없거나 프록시가 실패하면
 * 예전 웹뷰 표시를 그대로 폴백으로 쓴다.
 *
 * 구글 Places 사진은 **약관상 출처를 같이 보여 줘야 한다**(작성자 이름·사진 페이지). 서버가
 * `authorAttributions` 를 함께 내려 주고, 이 컴포넌트는 사진 아래에 한 줄로 붙인다.
 */
export function VenuePhoto({ api, placeId, symbol, place, fallback }: {
  api: ApiClient; fallback?: ReactElement | null;
} & PhotoTarget) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const key = placeId ?? JSON.stringify([symbol, place.name, place.address]);
  // 사진 요청은 `key`가 바뀔 때만 다시 한다. 부모가 symbol/place를 새 객체로 만들어도
  // (symbol 모드의 홈 시트) 같은 장소면 사진을 다시 요청하지 않게 최신 값만 참조한다.
  const target = useRef<null | { kind: 'symbol'; symbol: MapSymbolTap; name: string; address: string } | { kind: 'place'; placeId: string }>(null);
  target.current = symbol && place
    ? { kind: 'symbol', symbol, name: place.name, address: place.address }
    : placeId ? { kind: 'place', placeId } : null;
  const [photo, setPhoto] = useState<{
    key: string;
    uri: string | null;
    attribution: VenuePhotoAttribution | null;
  } | null>(null);
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    // 이미지 프록시가 있으면 웹뷰 모듈이 없어도 사진이 보인다.
    const current = target.current;
    if (!current) return undefined;
    const controller = new AbortController();
    const unavailable = () => setPhoto({ key, uri: null, attribution: null });
    const timer = setTimeout(() => { unavailable(); controller.abort(); }, LOAD_TIMEOUT_MS);
    // 출처 표시는 장소를 아는 상세 조회에서만 온다(지도 심볼은 서버가 경로만 준다).
    const request = current.kind === 'symbol'
      ? api.getMapSymbol(current.symbol, { includePhoto: true, signal: controller.signal }).then((result) =>
        result.place?.name === current.name && result.place.address === current.address
          ? { path: result.photo_path, attribution: null }
          : null)
      : api.getVenuePhoto(current.placeId, { signal: controller.signal }).then((result) => ({
        path: result.photo_path,
        attribution: result.attribution ?? null,
      }));
    void request.then((found) => {
      if (controller.signal.aborted) return;
      if (found?.path && /^\/venue-photos\/[A-Za-z0-9_-]{1,300}$/.test(found.path)) {
        setPhoto({ key, uri: `${api.baseUrl}${found.path}`, attribution: found.attribution });
      } else unavailable();
    }).catch(() => { if (!controller.signal.aborted) unavailable(); }).finally(() => clearTimeout(timer));
    return () => { clearTimeout(timer); controller.abort(); };
  }, [api, key]);

  useEffect(() => {
    setImageFailed(false);
  }, [key]);

  if (photo?.key !== key || !photo.uri) return fallback ?? null;
  const attribution = photo.attribution;

  // 출처 한 줄: 사진과 함께 늘 보여 준다(작성자 이름 · Google, 누르면 사진 페이지).
  // 서버가 작성자 정보를 못 받아 왔을 때도 'Google' 표기는 남긴다.
  const credit = (
    <PressableScale
      accessibilityRole={attribution?.uri ? 'link' : 'text'}
      accessibilityLabel={attribution
        ? `사진 출처 ${attribution.display_name}, 구글에서 보기`
        : '사진 출처 구글'}
      disabled={!attribution?.uri}
      onPress={() => {
        // 구글은 `//maps.google.com/…` 처럼 프로토콜 없이 줄 때가 있어 https 로 맞춰 연다.
        const target = attribution?.uri;
        const url = target?.startsWith('//') ? `https:${target}` : target;
        if (url && url.startsWith('https://')) void Linking.openURL(url).catch(() => undefined);
      }}
      style={styles.credit}
    >
      <Text style={styles.creditText} numberOfLines={1}>
        {attribution ? `사진: ${attribution.display_name} · Google` : '사진: Google'}
      </Text>
      {attribution?.uri ? <Ionicons name="open-outline" size={11} color={colors.inkFaint} /> : null}
    </PressableScale>
  );

  // 1순위: 서버가 준 사진 바이트를 일반 이미지로(빠르고 캐시된다).
  if (!imageFailed) {
    return (
      <>
      <View style={styles.frame}>
        <Image
          key={photo.uri}
          source={{ uri: `${photo.uri}/image?w=${IMAGE_WIDTH}` }}
          style={styles.image}
          contentFit="cover"
          // 한 번 받은 매장 사진은 메모리·디스크 캐시에 남겨 시트를 다시 열어도 기다리지 않는다.
          cachePolicy="memory-disk"
          transition={120}
          accessibilityLabel={place?.name ? `${place.name} 매장 사진` : '매장 사진'}
          onError={() => setImageFailed(true)}
        />
      </View>
      {credit}
      </>
    );
  }
  // 2순위: 예전 웹뷰 위젯(서버가 사진을 못 주거나 이미지 로드가 실패했을 때만).
  return <PhotoWidget key={photo.uri} uri={photo.uri} fallback={fallback} />;
}

function PhotoWidget({ uri, fallback }: { uri: string; fallback?: ReactElement | null }) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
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

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  frame: { overflow: 'hidden', borderRadius: radius.lg, backgroundColor: colors.surfaceMuted },
  credit: {
    minHeight: 20,
    marginTop: spacing.xs,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 3,
  },
  creditText: { ...typography.micro, fontWeight: '400', color: colors.inkFaint },
  image: { width: '100%', height: IMAGE_HEIGHT },
  pending: { position: 'absolute', left: 0, right: 0, top: 0, height: 1, opacity: 0, overflow: 'hidden' },
});
