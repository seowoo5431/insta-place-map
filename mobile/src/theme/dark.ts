/**
 * 야간 팔레트(#43).
 *
 * 순백 화이트 미니멀은 낮의 기본값이고, 밤에는 같은 계층(바탕 → 카드 → 글자)을 어두운 쪽으로
 * 뒤집는다. 규칙은 낮과 같다.
 * - 바탕·시트는 검정이 아닌 쿨 차콜(#0E1116·#12161C). 순수 검정은 OLED에서 경계가 사라진다.
 * - 카드는 바탕보다 한 단계 밝게(면으로 구분). 테두리 대신 면을 쓴다.
 * - 글자는 흰색 대신 살짝 푸른 회색(#F2F4F6) — 흰색은 어두운 바탕에서 번져 보인다.
 * - 포인트는 앰버를 밝게 올린다(#FFC65C). 어두운 바탕에서 원래 앰버는 탁해진다.
 * - 대비는 `theme/dark.test.ts` 가 WCAG AA(작은 글자 4.5:1)로 검사한다.
 *
 * 값은 숫자·문자만 둔다(react-native import 없음) — node 테스트에서 그대로 검사한다.
 */

import { colors as lightColors } from './tokens';

/** 팔레트와 같은 역할 이름. 화면 코드는 이 타입을 받아 그대로 쓴다. */
export type ThemeColors = { [K in keyof typeof lightColors]: string };

export const darkColors: ThemeColors = {
  /** 화면 바탕(쿨 차콜) */
  bg: '#0E1116',
  /** 시트·헤더 바탕 */
  surface: '#12161C',
  /** 카드·입력·섹션 바탕(바탕보다 한 단계 밝게) */
  card: '#1A1F27',
  /** 카드(#1A1F27)보다 한 단계 가라앉은 눌린 면 */
  surfaceMuted: '#171C23',
  /** 한 단계 더 가라앉은 바탕(빈 상태·강조 블록) */
  surfaceWarm: '#1F242C',
  ink: '#F2F4F6',
  inkSoft: '#B8C0CC',
  inkFaint: '#94A0AF',
  line: '#242A33',
  lineStrong: '#2E3540',
  /** 채움 버튼·주 행동: 밤에는 밝은 면 + 어두운 글자 */
  primary: '#F2F4F6',
  onPrimary: '#12161C',
  peanut: '#F5A623',
  peanutSoft: '#2B2213',
  onPeanut: '#0E1116',
  accent: '#FFC65C',
  accentSoft: '#2B2213',
  accentDark: '#FFC65C',
  /** 아이콘·별점 전용 앰버 — 밤에는 더 밝게 올린다(글자에는 쓰지 않는다). */
  accentIcon: '#FFC65C',
  coral: '#FF7A63',
  coralSoft: '#2C1A17',
  coralDark: '#FFA694',
  mint: '#4FD1A5',
  mintSoft: '#12261F',
  mintDeep: '#8CEBC8',
  warn: '#FFC65C',
  warnSoft: '#2B2213',
  danger: '#FF9C8A',
  dangerSoft: '#2C1A17',
  grape: '#A99BFF',
  grapeSoft: '#1E1B33',
  white: '#FFFFFF',
  overlay: 'rgba(0, 0, 0, 0.62)',
};

/** 화면 코드가 기본으로 받는 토큰. Provider 밖(단독 렌더·테스트)은 낮 팔레트다. */
export const lightThemeColors: ThemeColors = lightColors;
