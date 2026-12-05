import type { ImageSourcePropType } from 'react-native';

/**
 * 첫 화면(스플래시) 캐릭터 그림 — **이 파일 한 곳만 바꾸면** 새 캐릭터로 갈아끼워진다.
 *
 * 규칙
 * - 배경은 투명 PNG. 바탕은 순백이라 흰 테두리가 남으면 티가 난다.
 * - 세로 600px 안팎이면 충분하다(화면에는 220px 안팎으로 그린다).
 * - 앱 안 다른 화면에는 캐릭터를 넣지 않는다. 캐릭터는 이 첫 화면에만 나온다.
 *
 * 새 시안 3종 중 하나를 고르면 `SPLASH_CHARACTER` 의 require 경로만 새 파일로 바꾼다.
 * (예: `require('../../../assets/splash-peanut-option2.png')`)
 */
export const SPLASH_CHARACTER: ImageSourcePropType = require('../../../assets/splash-peanut.png');

/** 브랜드 타이틀. 앱 이름을 바꿀 때 여기만 고친다. */
export const SPLASH_TITLE = '땅콩';
