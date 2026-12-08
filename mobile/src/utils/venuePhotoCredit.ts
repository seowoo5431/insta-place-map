/**
 * 매장(구글) 사진의 **출처 한 줄**.
 *
 * 구글 Places 사진은 약관상 사진마다 작성자 이름과 사진 페이지를 함께 보여 줘야 한다.
 * 서버는 `{display_name, author_uri, photo_uri}`를 준다.
 *
 * - `photo_uri` = 그 사진을 구글 지도에서 보는 주소(`Photo.googleMapsUri`) — 실제 사진 링크.
 * - `author_uri` = 작성자의 구글 지도 **프로필** 주소 — 사진 링크가 아니다.
 *
 * 그래서 사진을 눌러 열 주소는 `photo_uri` 하나만 쓴다. `photo_uri`가 없으면 링크를 만들지
 * 않고 `사진: 이름 · Google` 텍스트만 보여 준다(작성자 프로필을 사진 링크 자리에 넣지 않는다).
 * 작성자 이름조차 없으면 `사진: Google` 텍스트만 남긴다.
 *
 * react-native 를 import 하지 않는 순수 함수라 node 테스트에서 그대로 검사한다.
 */

import type { VenuePhotoAttribution } from '../api/types';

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
  const name = typeof attribution?.display_name === 'string' ? attribution.display_name.trim() : '';
  return name ? `사진: ${name} · Google` : '사진: Google';
}

/** 화면 읽기용 설명. 링크가 있을 때만 '사진 보기'를 붙인다. */
export function venuePhotoCreditLabel(attribution: VenuePhotoAttribution | null | undefined): string {
  const name = typeof attribution?.display_name === 'string' ? attribution.display_name.trim() : '';
  const linked = Boolean(venuePhotoLink(attribution));
  if (name && linked) return `사진 출처 ${name}, 구글에서 사진 보기`;
  if (name) return `사진 출처 ${name}, 구글`;
  return linked ? '사진 출처 구글, 사진 보기' : '사진 출처 구글';
}
