/**
 * 이미지 로딩 자리표시자·페이드 값(#31).
 *
 * 사진이 네트워크에서 도착하기 전에 빈 회색 칸이 아니라 **그 사진의 분위기에 맞는 옅은 색**을
 * 깔고, 도착하면 180ms 로 스며들게 한다. 색은 id/이름에서 결정적으로 뽑아 같은 사진은 항상 같은
 * 색을 쓴다(렌더마다 색이 바뀌면 깜빡인다).
 *
 * 서버가 blurhash 를 주면 그것을 우선 쓴다(`expo-image` 가 해독). 아직 서버가 주지 않으므로
 * 지금은 색 자리표시자 + 페이드가 기본이다.
 */

/** 자리표시자 색. 낮 팔레트의 쿨 그레이·앰버·민트 계열에서 아주 옅게 고른다. */
export const IMAGE_PLACEHOLDER_TINTS = [
  '#F2F4F6',
  '#F6F7F9',
  '#FFF7E6',
  '#E7F6F0',
  '#FDEDE9',
  '#EEECFB',
] as const;

/** 도착 전 자리표시자에서 사진으로 넘어가는 시간(ms). */
export const IMAGE_FADE_MS = 180;

/** 문자열 → 안정적인 해시(작은 정수). 같은 입력이면 항상 같은 값. */
export function stableHash(seed: string): number {
  let hash = 0;
  for (let index = 0; index < seed.length; index += 1) {
    hash = (hash * 31 + seed.charCodeAt(index)) | 0;
  }
  return Math.abs(hash);
}

/** 사진·장소 id 로 자리표시자 색을 고른다. 없으면 기본 회색. */
export function placeholderTint(seed: string | null | undefined): string {
  if (!seed) return IMAGE_PLACEHOLDER_TINTS[0];
  return IMAGE_PLACEHOLDER_TINTS[stableHash(seed) % IMAGE_PLACEHOLDER_TINTS.length] as string;
}

/** 모션 설정에 따른 페이드 시간. 꺼져 있으면 0(바로 나타난다). */
export function imageFadeDuration(animated: boolean): number {
  return animated ? IMAGE_FADE_MS : 0;
}

/**
 * `expo-image` 에 넘길 placeholder. blurhash 가 있으면 그것, 없으면 null(색은 View 가 칠한다).
 * 빈 문자열은 blurhash 로 보지 않는다.
 */
export function imagePlaceholderSource(blurhash: string | null | undefined): { blurhash: string } | null {
  const value = (blurhash ?? '').trim();
  return value ? { blurhash: value } : null;
}
