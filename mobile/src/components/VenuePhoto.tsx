import {  useEffect, useRef, useState, type ReactElement, type ReactNode, useMemo } from 'react';
import { Image } from 'expo-image';
import { Linking, ScrollView, StyleSheet, TurboModuleRegistry, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import type { ApiClient } from '../api/client';
import type { MapSymbolPlace, MapSymbolTap, VenuePhotoAttribution } from '../api/types';
import { AppText as Text } from './AppText';
import { PhotoViewer, type ViewerPhoto } from './PhotoViewer';
import { PressableScale } from './PressableScale';
import { radius, spacing, typography } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import { venuePhotoCreditLabel, venuePhotoCreditText, venuePhotoLink } from '../utils/venuePhotoCredit';
import { fetchVenuePhotos, samePlaceName } from '../services/venueInfo';
import { PLACE_GALLERY_LIMIT } from '../utils/placeGallery';
import {
  VENUE_PHOTO_FRAME_WIDTH,
  venueGalleryUris,
  venueSinglePhotoSource,
  venueViewerPhotos,
} from '../utils/venuePhotoGallery';

// 사진 모듈이 들어가기 전 개발 클라이언트에서도 핀을 계속 열 수 있게 한다.
const WebView = TurboModuleRegistry.get('RNCWebViewModule')
  ? (require('react-native-webview') as typeof import('react-native-webview')).WebView
  : null;
const LOAD_TIMEOUT_MS = 12_000;
// 웹뷰 위젯 대신 서버가 프록시한 이미지를 바로 그린다(#32). 실패하면 예전 웹뷰로 한 번 더.
const IMAGE_WIDTH = VENUE_PHOTO_FRAME_WIDTH;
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
export function VenuePhoto({ api, placeId, symbol, place, fallback, height, overlay, gallery, extraUris, prefetched }: {
  api: ApiClient; fallback?: ReactElement | null;
  /** 사진 높이(px). 넘기면 카드 사진처럼 크게 그린다. */
  height?: number;
  /** 사진 위에 얹을 것(쏙핀식 이름·카테고리·주소 오버레이). 출처 줄은 사진 아래에 그대로 남는다. */
  overlay?: ReactNode;
  /**
   * 상세 화면의 사진 갤러리(최대 6장). 저장한 장소(`placeId`)에서만 동작한다.
   * 사진이 한 장뿐이거나 목록을 못 받으면 지금까지의 한 장 표시 그대로 그린다.
   */
  gallery?: boolean;
  /**
   * 갤러리 앞에 함께 보여 줄 사진(내가 올린 사진 등 이미 완성된 이미지 주소).
   * 2026-12-13: 매장 사진만 보여 주던 갤러리에 내 사진까지 이어 붙여 5~6장을 한 번에 넘겨 본다.
   */
  extraUris?: string[];
  /** Same map selection's completed response; missing photo does not trigger a second lookup. */
  prefetched?: { path: string | null; attribution: VenuePhotoAttribution | null; width: number };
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
    widgetUri: string | null;
    attribution: VenuePhotoAttribution | null;
  } | null>(null);
  const [failedUri, setFailedUri] = useState<string | null>(null);
  const hasPrefetched = prefetched !== undefined;
  const prefetchedSource = prefetched
    ? venueSinglePhotoSource(prefetched.path, api.baseUrl, prefetched.width)
    : null;
  const currentPhoto = prefetchedSource
    ? { key, ...prefetchedSource, attribution: prefetched?.attribution ?? null }
    : hasPrefetched ? null : photo;

  useEffect(() => {
    // 갤러리는 `/venue-photos` 한 번으로 사진도 출처도 받으므로 한 장 요청을 겹쳐 보내지 않는다.
    if ((gallery && placeId) || hasPrefetched) return undefined;
    // 이미지 프록시가 있으면 웹뷰 모듈이 없어도 사진이 보인다.
    const current = target.current;
    if (!current) return undefined;
    const controller = new AbortController();
    const unavailable = () => setPhoto({ key, uri: null, widgetUri: null, attribution: null });
    const timer = setTimeout(() => { unavailable(); controller.abort(); }, LOAD_TIMEOUT_MS);
    // 출처는 장소 상세 조회와 지도 카드 조회가 모두 돌려준다(작성자 이름·실제 사진 링크).
    const request = current.kind === 'symbol'
      ? api.getMapSymbol(current.symbol, { includePhoto: true, signal: controller.signal }).then((result) =>
        result.place && samePlaceName(result.place.name, current.name)
          ? { path: result.photo_path, attribution: result.attribution ?? null }
          : null)
      : api.getVenuePhoto(current.placeId, { signal: controller.signal }).then((result) => ({
        path: result.photo_path,
        attribution: result.attribution ?? null,
      }));
    void request.then((found) => {
      if (controller.signal.aborted) return;
      // 서명 경로(`/venue-photos/{token}`)와 **원본 게시물 썸네일(https://…)** 둘 다 받는다.
      // 2026-12-17: 네이버에서 찾지 못한 가게는 서버가 원본 게시물 사진 주소를 그대로 준다.
      const source = venueSinglePhotoSource(found?.path, api.baseUrl, IMAGE_WIDTH);
      if (source) setPhoto({ key, ...source, attribution: found?.attribution ?? null });
      else unavailable();
    }).catch(() => { if (!controller.signal.aborted) unavailable(); }).finally(() => clearTimeout(timer));
    return () => { clearTimeout(timer); controller.abort(); };
  }, [api, gallery, hasPrefetched, key, placeId]);

  // 여러 장 갤러리: 서버가 네이버 → 구글 순서로 고른 사진 목록. 한 장이면 위의 한 장 표시를 쓴다.
  const [shots, setShots] = useState<{ key: string; uris: string[]; attribution: VenuePhotoAttribution | null } | null>(null);
  const [index, setIndex] = useState(0);
  const [frameWidth, setFrameWidth] = useState(0);
  // 전체화면 사진 보기(2026-12-12): 사진을 누르면 원본으로 크게 연다.
  const [viewer, setViewer] = useState<{ uris: string[]; index: number } | null>(null);
  useEffect(() => {
    if (!gallery || !placeId) return undefined;
    let alive = true;
    // 사진은 작은 카드·프리페치와 같은 캐시에서 온다(이미 받아 두었으면 네트워크를 기다리지 않는다).
    void fetchVenuePhotos(api, placeId)
      .then((set) => {
        if (!alive) return;
        // 네이버 썸네일은 절대 주소, 구글은 서버 서명 경로다 — 그림은 `/image?w=` 로 받는다.
        const uris = venueGalleryUris(set.urls, api.baseUrl);
        setShots({ key, uris, attribution: set.attribution });
      })
      .catch(() => { if (alive) setShots({ key, uris: [], attribution: null }); });
    return () => { alive = false; };
  }, [api, gallery, key, placeId]);

  useEffect(() => {
    setFailedUri(null);
    setIndex(0);
  }, [key]);

  // 내 사진(extraUris)을 앞에, 매장 사진을 뒤에 — 최대 6장.
  const galleryShots = (() => {
    if (!gallery) return null;
    const venueUris = shots?.key === key ? shots.uris : [];
    const merged: string[] = [];
    for (const uri of [...(extraUris ?? []), ...venueUris]) {
      if (!uri || merged.includes(uri)) continue;
      merged.push(uri);
      if (merged.length >= PLACE_GALLERY_LIMIT) break;
    }
    if (!merged.length) return null;
    return { key, uris: merged, attribution: venueUris.length ? (shots?.attribution ?? null) : null };
  })();

  /** 사진을 눌렀을 때: 그 자리부터 전체화면 사진 보기를 연다. */
  const openViewer = (uris: string[], position: number) => {
    if (!uris.length) return;
    setViewer({ uris, index: Math.min(Math.max(0, Math.round(position)), uris.length - 1) });
  };
  // 사진 보기 항목은 지금 보고 있는 목록(갤러리)으로 만든다 — 좌우로 넘겨 계속 본다.
  const viewerPhotos: ViewerPhoto[] = venueViewerPhotos(viewer?.uris ?? [], place?.name);
  const viewerNode = (
    <PhotoViewer
      visible={Boolean(viewer)}
      photos={viewerPhotos}
      initialIndex={viewer?.index ?? 0}
      onClose={() => setViewer(null)}
      filePrefix="ttangkong-venue"
    />
  );

  if (galleryShots) return (
    <>
      <Gallery
        uris={galleryShots.uris}
        attribution={galleryShots.attribution}
        credit={Boolean(galleryShots.attribution)}
        name={place?.name}
        height={height}
        overlay={overlay}
        index={index}
        setIndex={setIndex}
        frameWidth={frameWidth}
        setFrameWidth={setFrameWidth}
        onPress={(position) => openViewer(galleryShots.uris, position)}
      />
      {viewerNode}
    </>
  );

  if (currentPhoto?.key !== key || !currentPhoto.uri) return fallback ?? null;
  const attribution = currentPhoto.attribution;
  // 실제 사진 링크(`photo_uri`)만 연다. 작성자 프로필(`author_uri`)은 사진 링크가 아니다.
  const creditUrl = venuePhotoLink(attribution);

  // 출처 한 줄: 사진과 함께 늘 보여 준다(작성자 이름 · Google, 누르면 사진 페이지).
  // 서버가 작성자·사진 링크를 못 받았을 때도 'Google' 표기는 남긴다.
  const credit = (
    <PressableScale
      accessibilityRole={creditUrl ? 'link' : 'text'}
      accessibilityLabel={venuePhotoCreditLabel(attribution)}
      disabled={!creditUrl}
      onPress={() => {
        if (creditUrl) void Linking.openURL(creditUrl).catch(() => undefined);
      }}
      style={styles.credit}
    >
      <Text style={styles.creditText} numberOfLines={1}>
        {venuePhotoCreditText(attribution)}
      </Text>
      {creditUrl ? <Ionicons name="open-outline" size={11} color={colors.inkFaint} /> : null}
    </PressableScale>
  );

  // 1순위: 서버가 준 사진 바이트를 일반 이미지로(빠르고 캐시된다).
  if (failedUri !== currentPhoto.uri) {
    const singleUri = currentPhoto.uri;
    return (
      <>
      <View style={[styles.frame, height ? { height } : null]}>
        {/* 사진을 누르면 전체화면으로 크게 본다(출처 줄은 이 프레임 밖이라 그대로 링크를 연다). */}
        <PressableScale accessibilityRole="button"
          accessibilityLabel={place?.name ? `${place.name} 매장 사진, 크게 보기` : '매장 사진, 크게 보기'}
          onPress={() => openViewer([singleUri], 0)}
          containerStyle={styles.imagePress}>
          <Image
            key={singleUri}
            source={{ uri: singleUri }}
            style={[styles.image, height ? { height } : null]}
            contentFit="cover"
            // 한 번 받은 매장 사진은 메모리·디스크 캐시에 남겨 시트를 다시 열어도 기다리지 않는다.
            cachePolicy="memory-disk"
            transition={120}
            accessibilityLabel={place?.name ? `${place.name} 매장 사진` : '매장 사진'}
            onError={() => setFailedUri(singleUri)}
          />
        </PressableScale>
        {overlay}
      </View>
      {credit}
      {viewerNode}
      </>
    );
  }
  // 2순위: 예전 웹뷰 위젯(서버가 사진을 못 주거나 이미지 로드가 실패했을 때만).
  return currentPhoto.widgetUri
    ? <PhotoWidget key={currentPhoto.widgetUri} uri={currentPhoto.widgetUri} fallback={fallback} overlay={overlay} />
    : fallback ?? null;
}

/**
 * 사진 갤러리: 옆으로 넘겨 본다(최대 6장). 출처는 한 줄로 사진 아래에 붙이고,
 * 오른쪽 위에 현재 장수를 보여 준다. 네이버 썸네일은 앱이 직접 받아 OS 캐시에 남긴다.
 */
function Gallery({ uris, attribution, credit = true, name, height, overlay, index, setIndex, frameWidth, setFrameWidth, onPress }: {
  uris: string[];
  attribution: VenuePhotoAttribution | null;
  /** 사진 아래 출처 줄을 그릴지. 내 사진만 있는 갤러리에서는 그리지 않는다. */
  credit?: boolean;
  name?: string;
  height?: number;
  overlay?: ReactNode;
  index: number;
  setIndex: (value: number) => void;
  frameWidth: number;
  setFrameWidth: (value: number) => void;
  /** 사진 하나를 눌렀을 때(그 자리부터 크게 보기). */
  onPress: (position: number) => void;
}) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const creditUrl = venuePhotoLink(attribution);
  const shotHeight = height ?? IMAGE_HEIGHT;
  return (
    <>
      <View
        style={[styles.frame, height ? { height } : null]}
        onLayout={(event) => setFrameWidth(event.nativeEvent.layout.width)}
      >
        {frameWidth > 0 ? (
          <ScrollView
            horizontal
            pagingEnabled
            // 세로로 접고 펴는 카드(PlacePreviewSheet) 안에서도 가로 넘김만 받는다.
            directionalLockEnabled
            nestedScrollEnabled
            keyboardShouldPersistTaps="handled"
            showsHorizontalScrollIndicator={false}
            onMomentumScrollEnd={(event) => {
              const next = Math.round(event.nativeEvent.contentOffset.x / Math.max(1, frameWidth));
              setIndex(Math.min(uris.length - 1, Math.max(0, next)));
            }}
          >
            {uris.map((uri, position) => (
              <PressableScale key={uri} accessibilityRole="button"
                accessibilityLabel={name ? `${name} 매장 사진 ${position + 1}/${uris.length}, 크게 보기` : `매장 사진 ${position + 1}/${uris.length}, 크게 보기`}
                onPress={() => onPress(position)}
                containerStyle={{ width: frameWidth, height: shotHeight }}>
                <Image
                  source={{ uri }}
                  style={{ width: frameWidth, height: shotHeight }}
                  contentFit="cover"
                  cachePolicy="memory-disk"
                  transition={120}
                  accessibilityLabel={name ? `${name} 매장 사진 ${position + 1}/${uris.length}` : `매장 사진 ${position + 1}/${uris.length}`}
                />
              </PressableScale>
            ))}
          </ScrollView>
        ) : null}
        {overlay}
        {uris.length > 1 ? (
          <View style={styles.counter} pointerEvents="none">
            <Text style={styles.counterText}>{index + 1}/{uris.length}</Text>
          </View>
        ) : null}
      </View>
      {credit ? (
        <PressableScale
          accessibilityRole={creditUrl ? 'link' : 'text'}
          accessibilityLabel={venuePhotoCreditLabel(attribution)}
          disabled={!creditUrl}
          onPress={() => { if (creditUrl) void Linking.openURL(creditUrl).catch(() => undefined); }}
          style={styles.credit}
        >
          <Text style={styles.creditText} numberOfLines={1}>{venuePhotoCreditText(attribution)}</Text>
          {creditUrl ? <Ionicons name="open-outline" size={11} color={colors.inkFaint} /> : null}
        </PressableScale>
      ) : null}
    </>
  );
}

function PhotoWidget({ uri, fallback, overlay }: {
  uri: string; fallback?: ReactElement | null; overlay?: ReactNode;
}) {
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
        {overlay}
      </View>
    </>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  frame: { overflow: 'hidden', borderRadius: radius.lg, backgroundColor: colors.surfaceMuted },
  credit: {
    // 2026-12-17 AI 테스터(현식): 사진 출처 링크가 24pt 로 너무 얇았다(44pt 목표).
    minHeight: 44,
    marginTop: spacing.xs,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 3,
  },
  creditText: { ...typography.micro, fontWeight: '400', color: colors.inkFaint },
  image: { width: '100%', height: IMAGE_HEIGHT },
  imagePress: { width: '100%' },
  counter: {
    position: 'absolute',
    top: spacing.sm,
    right: spacing.sm,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radius.sm,
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  counterText: { ...typography.micro, fontWeight: '600', color: '#FFFFFF' },
  pending: { position: 'absolute', left: 0, right: 0, top: 0, height: 1, opacity: 0, overflow: 'hidden' },
});
