/**
 * 매장 사진의 **출처 한 줄**.
 *
 * 사진 제공처는 두 곳이다. 구글 Places 사진은 약관상 사진마다 작성자 이름과 사진 페이지를
 * 함께 보여 줘야 하고(`{display_name, author_uri, photo_uri}`), 네이버 플레이스 사진은
 * 가게 상세 페이지로 연결한다(`provider: 'naver'`, `photo_uri` = 가게 상세).
 *
 * - `photo_uri` = 그 사진을 제공처에서 보는 주소 — 실제 링크.
 * - `author_uri` = 작성자의 구글 지도 **프로필** 주소 — 사진 링크가 아니다.
 *
 * 그래서 사진을 눌러 열 주소는 `photo_uri` 하나만 쓴다. `photo_uri`가 없으면 링크를 만들지
 * 않고 `사진: 이름 · Google` 텍스트만 보여 준다(작성자 프로필을 사진 링크 자리에 넣지 않는다).
 * 작성자 이름조차 없으면 `사진: Google` 텍스트만 남긴다.
 *
 * react-native 를 import 하지 않는 순수 함수라 node 테스트에서 그대로 검사한다.
 */

import type { VenuePhotoAttribution } from '../api/types';

/** 제공처 표기. 예전 응답에는 `provider`가 없어 Google로 본다. */
export function venuePhotoProvider(attribution: VenuePhotoAttribution | null | undefined): 'Google' | '네이버 플레이스' {
  return attribution?.provider === 'naver' ? '네이버 플레이스' : 'Google';
}

/** 구글이 주는 `//maps.google.com/…` 같은 주소도 앱이 열 수 있게 https 로 맞춘다. */
export function venuePhotoHttpsUrl(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text) return null;
  const withScheme = text.startsWith('//') ? `https:${text}` : text;
  return withScheme.startsWith('https://') ? withScheme : null;
}

/** 사진을 눌렀을 때 열 주소. 실제 사진 링크(`photo_uri`)만 쓰고, 없으면 `null`. */
export function venuePhotoLink(attribution: VenuePhotoAttribution | null | undefined): string | null {
  return venuePhotoHttpsUrl(attribution?.photo_uri);
}

/** 사진 아래 출처 문구. 이름이 있으면 `사진: 이름 · Google`, 없으면 `사진: Google`. */
export function venuePhotoCreditText(attribution: VenuePhotoAttribution | null | undefined): string {
  const provider = venuePhotoProvider(attribution);
  const name = typeof attribution?.display_name === 'string' ? attribution.display_name.trim() : '';
  // 네이버는 display_name 자체가 제공처 이름이라 이름을 두 번 쓰지 않는다.
  if (!name || name === provider) return `사진: ${provider}`;
  return `사진: ${name} · ${provider}`;
}

/** 화면 읽기용 설명. 링크가 있을 때만 '사진 보기'를 붙인다. */
export function venuePhotoCreditLabel(attribution: VenuePhotoAttribution | null | undefined): string {
  const provider = venuePhotoProvider(attribution);
  const short = provider === 'Google' ? '구글' : provider;
  const name = typeof attribution?.display_name === 'string' ? attribution.display_name.trim() : '';
  const linked = Boolean(venuePhotoLink(attribution));
  const where = provider === 'Google' ? '구글에서 사진 보기' : '네이버 플레이스에서 보기';
  if (name && name !== provider && linked) return `사진 출처 ${name}, ${where}`;
  if (name && name !== provider) return `사진 출처 ${name}, ${short}`;
  return linked ? `사진 출처 ${short}, ${where}` : `사진 출처 ${short}`;
}
