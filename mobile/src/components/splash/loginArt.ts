/**
 * 첫 화면(스플래시)과 로그인 화면이 함께 쓰는 문구·치수.
 *
 * 2026-12-14 서우 님 요청으로 **앱을 켤 때 땅콩 캐릭터는 보이지 않는다**. 첫 화면은 앱
 * 아이콘과 같은 순백 바탕에 조용히 머물다가, 로그인 화면의 배지 → 제목 → 한 줄 설명이
 * 시차를 두고 떠오르며 자연스럽게 이어진다.
 */

/** 로그인 머리말(배지·제목)이 시작하는, 안전 영역(노치·상태바) 아래 여백(px). */
export const LOGIN_HERO_PADDING_TOP = 56;

/** 첫 화면 바탕색. 네이티브 스플래시(app.config)의 backgroundColor 와 같아야 첫 프레임이 이어진다. */
export const SPLASH_BACKGROUND = '#FFFFFF';

/** 첫 화면·로그인에서만 쓰는 브랜드 문구. */
export const SPLASH_TITLE = '땅콩';
export const LOGIN_BADGE = '링크로 담는 맛집 지도';
export const LOGIN_TAGLINE = '링크를 공유하고, 장소를 확인해 저장해요';
