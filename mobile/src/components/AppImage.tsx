import { memo, useEffect, useState } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { Image, type ImageContentFit } from 'expo-image';

import { useMotionSettings } from '../hooks/useMotionSettings';
import { useTheme } from '../hooks/useTheme';
import { imageFadeDuration, imagePlaceholderSource, placeholderTint } from '../utils/imagePlaceholder';

/**
 * 앱 공통 이미지(#31).
 *
 * - 자리표시자: 사진이 오기 전에 id 에서 뽑은 옅은 색을 깔아 둔다(빈 칸·흰 번쩍임 없음).
 * - 페이드: 도착하면 180ms 로 스며든다. 동작 줄이기·모션 끔이면 바로 그린다.
 * - 캐시: `memory-disk` — 목록을 오가도 다시 받지 않는다. `recyclingKey` 로 재사용 목록에서
 *   이전 사진이 잠깐 비치지 않게 한다. 단 **인증·공유 토큰이 필요한 사진(`/api/photos/`)은
 *   캐시하지 않는다**(`cachePolicy="none"`) — 로그아웃·계정 전환 뒤 기기에 남으면 안 된다.
 * - 실패: `fallback` 이 있으면 그것을, 없으면 자리표시자 색 면을 그대로 둔다. 앱은 멈추지 않는다.
 * - 서버가 `blurhash` 를 주면 그대로 넘길 수 있다(지금 서버는 아직 주지 않는다).
 */
export interface AppImageProps {
  uri: string;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
  /** 자리표시자 색의 씨앗(사진 id·장소 id). */
  tintSeed?: string | null;
  /** 서버가 준 blurhash(있으면 색 대신 그것). */
  blurhash?: string | null;
  contentFit?: ImageContentFit;
  transitionMs?: number;
  /** 불러오지 못했을 때 보여 줄 것. 없으면 자리표시자 색 면. */
  fallback?: React.ReactNode;
  /**
   * 남에게 보이면 안 되는 사진인가. `true` 면 기기 캐시에 남기지 않는다.
   * 기본값은 주소로 판단한다(우리 사진 `/api/photos/` 는 서명·권한이 필요한 사진).
   */
  sensitive?: boolean;
}

/** 인증·공유 서명이 필요한 사진 주소인가. */
export function isPrivatePhotoUri(uri: string): boolean {
  return uri.includes('/api/photos/');
}

export const AppImage = memo(function AppImage({
  uri,
  style,
  accessibilityLabel,
  tintSeed,
  blurhash,
  contentFit = 'cover',
  transitionMs,
  fallback,
  sensitive,
}: AppImageProps) {
  const { animated } = useMotionSettings();
  const { scheme } = useTheme();
  const [failed, setFailed] = useState(false);
  // uri 가 바뀌면 실패 상태를 되돌린다. 목록 재사용·사진 교체에서 한 번 실패한 자리가
  // 새 사진에서도 계속 자리표시자로 남던 문제(QA 2026-12-06).
  useEffect(() => {
    setFailed(false);
  }, [uri]);
  const tint = placeholderTint(tintSeed ?? uri, scheme);

  if (failed) {
    return (
      <View style={[styles.placeholder, { backgroundColor: tint }, style]}>
        {fallback ?? null}
      </View>
    );
  }

  return (
    <View style={[styles.placeholder, { backgroundColor: tint }, style]}>
      <Image
        source={{ uri }}
        style={StyleSheet.absoluteFill}
        contentFit={contentFit}
        transition={transitionMs ?? imageFadeDuration(animated)}
        cachePolicy={(sensitive ?? isPrivatePhotoUri(uri)) ? 'none' : 'memory-disk'}
        recyclingKey={uri}
        placeholder={imagePlaceholderSource(blurhash) ?? undefined}
        placeholderContentFit={contentFit}
        accessibilityLabel={accessibilityLabel}
        accessible={Boolean(accessibilityLabel)}
        onError={() => setFailed(true)}
      />
    </View>
  );
});

const styles = StyleSheet.create({
  placeholder: { overflow: 'hidden' },
});
