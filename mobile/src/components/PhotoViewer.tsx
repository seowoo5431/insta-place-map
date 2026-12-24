import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  FlatList,
  Modal,
  PanResponder,
  Pressable,
  StyleSheet,
  View,
  useWindowDimensions,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { AppText as Text } from './AppText';
import { Ionicons } from '@expo/vector-icons';
import { StatusBar } from 'expo-status-bar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppImage } from './AppImage';
import { PressableScale } from './PressableScale';
import { useAndroidBack } from '../hooks/useAndroidBack';
import { useMotionSettings } from '../hooks/useMotionSettings';
import { hapticLight } from '../services/haptics';
import { showToast } from '../services/appFeedback';
import { remoteShareMessage, shareRemoteImage } from '../services/shareFile';
import { motion, radius, spacing, typography, fontFamily } from '../theme';
import { AppDialogLayer } from './AppDialog';
import {
  VIEWER_CLOSE_DRAG,
  clampZoom,
  nextDoubleTapZoom,
  photoViewerCaption,
  pinchZoom,
  shouldCloseOnDrag,
  viewerCounter,
  type ViewerPhotoMeta,
} from '../utils/photoViewer';

import { STANDARD_EASING } from '../theme/easing';

export interface ViewerPhoto extends ViewerPhotoMeta {
  id: string;
  /** 원본 주소(또는 확대용 큰 사진). */
  uri: string;
}

export interface PhotoViewerProps {
  visible: boolean;
  photos: ViewerPhoto[];
  /** 처음 열 사진 번호. 범위를 벗어나면 0. */
  initialIndex?: number;
  onClose: () => void;
  /** 공유 파일 이름에 쓸 접두사(예: `ttangkong-place`). */
  filePrefix?: string;
  /** 이미지 공유를 쓸 수 없을 때의 대체 동작(링크 복사 등). */
  onFallbackShare?: () => void;
}

/**
 * 전체화면 사진 보기(#42).
 *
 * - 좌우로 넘겨 여러 장을 보고, 두 손가락으로 확대(최대 3배)·이동한다. 더블 탭은 2.5배 ↔ 1배.
 * - 확대하지 않은 상태에서 아래로 110px 넘게 끌면 닫힌다. 오른쪽 위 닫기·안드로이드 뒤로가기도 닫는다.
 * - 아래에 캡션과 날짜(방문 사진은 '방문 사진' 표시)를 한 줄로 보여 준다.
 * - 사진은 서버 원본을 그대로 쓰고, `expo-sharing` 으로 이미지 자체를 공유한다. 공유 모듈이 없는
 *   환경에서는 `onFallbackShare` 로 물러선다(앱이 막히지 않는다).
 * - 배경은 항상 어둡다(낮·밤 모두). 사진이 주인공이어야 한다.
 */
export function PhotoViewer({ visible, photos, initialIndex = 0, onClose, filePrefix = 'ttangkong-photo', onFallbackShare }: PhotoViewerProps) {
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const { animated } = useMotionSettings();
  const [index, setIndex] = useState(0);
  const [zoomed, setZoomed] = useState(false);
  const list = useRef<FlatList<ViewerPhoto>>(null);
  const safePhotos = useMemo(() => photos.filter((photo) => Boolean(photo.uri)), [photos]);

  useEffect(() => {
    if (!visible) return;
    const start = Math.min(Math.max(0, initialIndex), Math.max(0, safePhotos.length - 1));
    setIndex(start);
    setZoomed(false);
    const timer = setTimeout(() => {
      list.current?.scrollToOffset({ offset: start * width, animated: false });
    }, 0);
    return () => clearTimeout(timer);
    // 열릴 때만 처음 위치를 잡는다(넘기는 동안에는 건드리지 않는다).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, initialIndex, width, safePhotos.length]);

  useAndroidBack(onClose, visible);

  const readPage = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (width <= 0) return;
    const next = Math.round(event.nativeEvent.contentOffset.x / width);
    if (next !== index) {
      setIndex(next);
      setZoomed(false);
    }
  };

  const current = safePhotos[Math.min(index, Math.max(0, safePhotos.length - 1))];

  const share = useCallback(async () => {
    if (!current) return;
    hapticLight('tap');
    const ext = /\.(jpe?g)(\?|$)/i.test(current.uri) ? 'jpg' : 'png';
    const result = await shareRemoteImage(current.uri, {
      fileName: `${filePrefix}-${current.id}.${ext}`,
      mimeType: ext === 'jpg' ? 'image/jpeg' : 'image/png',
      uti: ext === 'jpg' ? 'public.jpeg' : 'public.png',
      dialogTitle: '사진 공유',
    });
    if (result === 'shared') return;
    showToast(remoteShareMessage(result), { tone: result === 'failed' ? 'error' : 'info' });
    if (result === 'unavailable') onFallbackShare?.();
  }, [current, filePrefix, onFallbackShare]);

  if (!visible || !safePhotos.length) return null;

  return (
    <Modal visible transparent animationType={animated ? 'fade' : 'none'} statusBarTranslucent onRequestClose={onClose}>
      <View style={styles.root} accessibilityViewIsModal>
        {/* 검정 배경에서는 상태 표시줄 글자도 밝게 — 기본 테마의 검은 시계·배터리가 사라지던 문제(C-2). */}
        <StatusBar style="light" />
        <FlatList
          ref={list}
          data={safePhotos}
          keyExtractor={(photo) => photo.id}
          horizontal
          pagingEnabled
          initialNumToRender={2}
          windowSize={3}
          maxToRenderPerBatch={2}
          showsHorizontalScrollIndicator={false}
          scrollEnabled={!zoomed}
          onMomentumScrollEnd={readPage}
          onScroll={readPage}
          scrollEventThrottle={32}
          getItemLayout={(_, i) => ({ length: width, offset: width * i, index: i })}
          renderItem={({ item, index: pageIndex }) => (
            <ZoomPage
              uri={item.uri}
              width={width}
              height={height}
              active={pageIndex === index}
              onZoomChange={pageIndex === index ? setZoomed : undefined}
              onClose={onClose}
            />
          )}
        />

        <View style={[styles.top, { paddingTop: insets.top + spacing.sm }]} pointerEvents="box-none">
          <PressableScale accessibilityRole="button" accessibilityLabel="사진 닫기" onPress={onClose} style={styles.round}>
            <Ionicons name="close" size={24} color="#FFFFFF" />
          </PressableScale>
          <Text style={styles.counter}>{viewerCounter(index, safePhotos.length)}</Text>
          <PressableScale accessibilityRole="button" accessibilityLabel="사진 공유" onPress={() => void share()} style={styles.round}>
            <Ionicons name="share-outline" size={20} color="#FFFFFF" />
          </PressableScale>
        </View>

        <View style={[styles.bottom, { paddingBottom: insets.bottom + spacing.md }]} pointerEvents="box-none">
          {photoViewerCaption(current ?? {}) ? (
            <Text style={styles.caption} numberOfLines={2}>{photoViewerCaption(current ?? {})}</Text>
          ) : null}
          <Text style={styles.hint} numberOfLines={1}>두 손가락으로 확대 · 아래로 밀어 닫기</Text>
        </View>
      </View>
      {/* 모달 안 오버레이 호스트: 이 창이 떠 있는 동안 확인 카드·한 줄 안내를 여기서 그린다(2026-12-15). */}
      <AppDialogLayer />
    </Modal>
  );
}

/** 한 장. 확대·이동·아래로 밀어 닫기를 담당한다. */
function ZoomPage({
  uri,
  width,
  height,
  active,
  onZoomChange,
  onClose,
}: {
  uri: string;
  width: number;
  height: number;
  active: boolean;
  onZoomChange?: (zoomed: boolean) => void;
  onClose: () => void;
}) {
  const scale = useRef(new Animated.Value(1)).current;
  const translateX = useRef(new Animated.Value(0)).current;
  const translateY = useRef(new Animated.Value(0)).current;
  const zoom = useRef(1);
  const pan = useRef({ x: 0, y: 0 });
  /** 확대 중 손가락이 옮긴 위치(놓을 때 확정). */
  const livePan = useRef({ x: 0, y: 0 });
  const pinchStart = useRef<{ distance: number; zoom: number } | null>(null);
  const dragY = useRef(0);
  const lastTap = useRef(0);

  const setZoom = useCallback(
    (next: number) => {
      zoom.current = clampZoom(next);
      onZoomChange?.(zoom.current > 1.01);
    },
    [onZoomChange],
  );

  const springTo = useCallback(
    (nextZoom: number, x = 0, y = 0) => {
      setZoom(nextZoom);
      pan.current = { x, y };
      Animated.parallel([
        Animated.timing(scale, { toValue: nextZoom, duration: motion.transition, easing: STANDARD_EASING, useNativeDriver: true }),
        Animated.timing(translateX, { toValue: x, duration: motion.transition, easing: STANDARD_EASING, useNativeDriver: true }),
        Animated.timing(translateY, { toValue: y, duration: motion.transition, easing: STANDARD_EASING, useNativeDriver: true }),
      ]).start();
    },
    [scale, setZoom, translateX, translateY],
  );

  useEffect(() => {
    // 다른 장으로 넘어가면 원래 크기로 돌려 둔다.
    if (active) return;
    if (zoom.current !== 1) springTo(1);
  }, [active, springTo]);

  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (event, gesture) => {
          if (event.nativeEvent.touches.length >= 2) return true;
          if (zoom.current > 1.01) return Math.abs(gesture.dx) > 4 || Math.abs(gesture.dy) > 4;
          // 확대 전에는 아래로 미는 동작만 받는다(좌우 넘김은 목록에 양보).
          return gesture.dy > 12 && gesture.dy > Math.abs(gesture.dx) * 1.4;
        },
        onPanResponderGrant: (event) => {
          const touches = event.nativeEvent.touches;
          if (touches.length >= 2) {
            const [a, b] = touches;
            const distance = Math.hypot((a?.pageX ?? 0) - (b?.pageX ?? 0), (a?.pageY ?? 0) - (b?.pageY ?? 0));
            pinchStart.current = { distance, zoom: zoom.current };
          }
          dragY.current = 0;
        },
        onPanResponderMove: (event, gesture) => {
          const touches = event.nativeEvent.touches;
          if (touches.length >= 2 && pinchStart.current) {
            const [a, b] = touches;
            const distance = Math.hypot((a?.pageX ?? 0) - (b?.pageX ?? 0), (a?.pageY ?? 0) - (b?.pageY ?? 0));
            const next = pinchZoom(pinchStart.current.zoom, pinchStart.current.distance, distance);
            zoom.current = next;
            scale.setValue(next);
            onZoomChange?.(next > 1.01);
            return;
          }
          if (zoom.current > 1.01) {
            // 확대 상태: 사진을 손가락으로 옮긴다(화면 밖으로 너무 나가지 않게).
            const limitX = (width * (zoom.current - 1)) / 2;
            const limitY = (height * (zoom.current - 1)) / 2;
            const x = Math.min(limitX, Math.max(-limitX, pan.current.x + gesture.dx));
            const y = Math.min(limitY, Math.max(-limitY, pan.current.y + gesture.dy));
            livePan.current = { x, y };
            translateX.setValue(x);
            translateY.setValue(y);
            return;
          }
          // 확대 전: 아래로 밀면 사진이 따라 내려온다.
          dragY.current = Math.max(0, gesture.dy);
          translateY.setValue(dragY.current);
        },
        onPanResponderRelease: (_, gesture) => {
          pinchStart.current = null;
          if (zoom.current > 1.01) {
            // 확대를 1.05배 아래로 줄였으면 원래 크기로, 아니면 옮긴 자리를 유지한다.
            if (zoom.current < 1.05) {
              springTo(1);
            } else {
              pan.current = livePan.current;
              translateX.setValue(pan.current.x);
              translateY.setValue(pan.current.y);
            }
            return;
          }
          if (shouldCloseOnDrag(gesture.dy || dragY.current, zoom.current)) {
            hapticLight('select');
            onClose();
            return;
          }
          Animated.timing(translateY, { toValue: 0, duration: motion.transition, easing: STANDARD_EASING, useNativeDriver: true }).start();
        },
        onPanResponderTerminate: () => {
          pinchStart.current = null;
          Animated.timing(translateY, { toValue: 0, duration: motion.transition, easing: STANDARD_EASING, useNativeDriver: true }).start();
        },
        onPanResponderTerminationRequest: () => false,
      }),
    [height, onClose, onZoomChange, scale, springTo, translateX, translateY, width],
  );

  const onTap = () => {
    const now = Date.now();
    if (now - lastTap.current < 300) {
      lastTap.current = 0;
      hapticLight('tap');
      if (zoom.current > 1.01) springTo(1);
      else springTo(nextDoubleTapZoom(zoom.current));
      return;
    }
    lastTap.current = now;
  };

  return (
    <View style={{ width, height }} {...responder.panHandlers}>
      <Animated.View style={[StyleSheet.absoluteFill, { transform: [{ scale }, { translateX }, { translateY }] }]}>
        <Pressable onPress={onTap} style={StyleSheet.absoluteFill} accessibilityRole="image" accessibilityLabel="사진 크게 보기">
          <AppImage uri={uri} style={StyleSheet.absoluteFill} contentFit="contain" tintSeed={uri} />
        </Pressable>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000000' },
  top: {
    position: 'absolute', top: 0, left: 0, right: 0,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
  },
  round: {
    width: 44, height: 44, borderRadius: radius.control, borderCurve: 'continuous',
    alignItems: 'center', justifyContent: 'center',
    backgroundColor: 'rgba(20,24,30,0.62)',
  },
  counter: { ...typography.small, color: '#FFFFFF', fontFamily: fontFamily.bold, fontVariant: ['tabular-nums'] },
  bottom: {
    position: 'absolute', left: 0, right: 0, bottom: 0,
    paddingHorizontal: spacing.screen, gap: 4,
  },
  caption: { ...typography.small, color: '#EFE9DE', textAlign: 'center' },
  hint: { ...typography.caption, color: 'rgba(242,244,246,0.62)', fontFamily: fontFamily.regular, textAlign: 'center', borderRadius: radius.chip, borderCurve: 'continuous' },
});
