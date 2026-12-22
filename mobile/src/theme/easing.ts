import { Easing } from 'react-native';

import { motionEasing } from './tokens';

/**
 * 앱 전체가 쓰는 하나뿐인 이징 곡선 `cubic-bezier(0.22, 1, 0.36, 1)`.
 * 진입·전환·시트·누름 복귀 모두 이 곡선 하나만 쓴다(2차 패스 9, 2026-12-22).
 */
export const STANDARD_EASING = Easing.bezier(motionEasing[0], motionEasing[1], motionEasing[2], motionEasing[3]);
