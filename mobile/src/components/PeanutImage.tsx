/**
 * 땅콩 캐릭터 그림(1안 · 2026-12-08 확정).
 *
 * - 매끈한 황금빛 3D 땅콩이를 **투명 PNG**(`assets/peanut-character.png`)로 잘라 쓴다.
 *   바깥 흰 바탕만 지우고 눈·몸통 안쪽 하이라이트는 남겼다.
 * - 이 그림을 그리는 곳은 **첫 화면(스플래시)과 로그인 히어로 두 곳뿐**이다. 그 밖의
 *   앱 화면에는 캐릭터를 두지 않는다(2026-12-05 결정, designAudit 검사).
 * - `expo-image` 로 그려 한 번 받은 그림은 메모리·디스크 캐시에 남는다. 앱을 다시 켜도
 *   스플래시가 그림을 기다리지 않는다(`transition` 0 — 네이티브 스플래시와 같은 프레임).
 * - 크기는 **보이는 캐릭터의 높이(px)** 로 준다. 그림이 잘려 있어 여백이 없으므로
 *   스플래시에서 로그인 히어로로 내려앉을 때 크기만 정확히 맞추면 된다.
 */
import { Image } from 'expo-image';
import type { StyleProp, ImageStyle } from 'react-native';

/** 1안 그림(투명 PNG). 이 파일 밖에서는 캐릭터 그림을 직접 import 하지 않는다. */
const PEANUT_CHARACTER = require('../../assets/peanut-character.png');

/** 잘라 낸 그림의 가로/세로 비. 높이를 주면 폭이 따라온다. */
export const PEANUT_ASPECT = 0.586;

export interface PeanutImageProps {
  /** 보이는 캐릭터의 높이(px). */
  height: number;
  style?: StyleProp<ImageStyle>;
  accessibilityLabel?: string;
}

export function PeanutImage({ height, style, accessibilityLabel }: PeanutImageProps) {
  const width = Math.round(height * PEANUT_ASPECT);
  return (
    <Image
      source={PEANUT_CHARACTER}
      style={[{ width, height }, style]}
      contentFit="contain"
      cachePolicy="memory-disk"
      transition={0}
      accessible={Boolean(accessibilityLabel)}
      accessibilityRole={accessibilityLabel ? 'image' : undefined}
      accessibilityLabel={accessibilityLabel}
    />
  );
}
