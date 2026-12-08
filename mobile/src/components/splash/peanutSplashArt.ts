/**
 * 첫 화면(스플래시)과 로그인 히어로가 함께 쓰는 문구·치수.
 *
 * 카카오뱅크처럼 **노란 첫 화면에서 땅콩이가 로그인 화면 위쪽으로 내려앉고**, 그 자리에서
 * 배지 → 제목 → 한 줄 설명이 이어진다. 두 화면이 같은 값을 봐야 내려앉는 위치가
 * 어긋나지 않으므로(그림이 겹쳐 보이거나 튀지 않게) 여기에만 둔다.
 */

/** 로그인 히어로 땅콩이(보이는 높이 px). 스플래시에서 이 크기로 줄어든다. */
export const LOGIN_PEANUT_HEIGHT = 112;

/** 안전 영역(노치·상태바) 아래에서 땅콩이가 시작하는 여백(px). */
export const LOGIN_HERO_PADDING_TOP = 40;

/** 스플래시 크림 원 지름(px). 네이티브 스플래시 그림과 같은 크기다(app.config). */
export const SPLASH_CIRCLE_SIZE = 210;

/** 크림 원 지름 대비 땅콩이 높이 — 원 안에서 3/4을 차지한다. */
export const SPLASH_PEANUT_RATIO = 0.75;

/** 스플래시에서 보이는 땅콩이 높이(px). */
export const SPLASH_PEANUT_HEIGHT = Math.round(SPLASH_CIRCLE_SIZE * SPLASH_PEANUT_RATIO);

/** 크림 원 색 — 노란 바탕 위에서 땅콩이가 떠 보이게 하는 아주 옅은 크림. */
export const SPLASH_CIRCLE_COLOR = '#FFFDF0';

/** 스플래시 바탕의 따뜻한 노랑. 네이티브 스플래시 배경색과 같아야 첫 프레임이 이어진다. */
export const SPLASH_BACKGROUND = '#FFCF48';

/** 스플래시·로그인에서만 쓰는 브랜드 문구. */
export const SPLASH_TITLE = '땅콩';
export const LOGIN_BADGE = '인스타 맛집 내 지도';
export const LOGIN_TAGLINE = '링크를 공유하고, 장소를 확인해 저장해요';

/** 안전 영역 위쪽 여백을 받아, 땅콩이 중심의 y(px)를 구한다. */
export function heroPeanutCenterY(insetTop: number): number {
  return insetTop + LOGIN_HERO_PADDING_TOP + LOGIN_PEANUT_HEIGHT / 2;
}
