/**
 * 땅콩 디자인 토큰 — 피클 AI / 토스식 화이트 미니멀.
 *
 * 원칙
 * - 바탕은 순백(#FFFFFF), 카드·입력·섹션은 쿨 라이트그레이(#F6F7F9). 색을 얹지 않고
 *   여백과 글자 계층으로 나눈다(무채색 85% + 포인트 15%).
 * - 포인트는 앰버 한 색이지만, 쓰는 자리에 따라 역할을 나눈다(2026-12-11 색감 점검 B-3).
 *   · 글자: 진한 허니(#9E5F00) — 흰 바탕에서 읽혀야 한다(앰버 원색 위 흰 글자는 쓰지 않는다).
 *   · 아이콘·별점: 앰버 원색(#F5A623) — 글자가 아니라 형태라 브랜드 노랑을 그대로 보여 준다.
 * - 채움 버튼은 딥 차콜(#191F28) + 흰 글자. 앰버는 배지·선택 상태·캐릭터에만 좁게 쓴다.
 * - 2026-12-12 쏙핀 스타일 개편: 지도 위 필터 칩은 흰 알약 + 헤어라인, 고른 칩만 잉크 면으로
 *   반전한다(앰버는 장소 수·다녀옴 같은 배지와 아이콘·핀에 남긴다).
 * - 테두리는 남용하지 않는다. 카드는 테두리 없이 #F6F7F9 면으로, 구분선이 꼭 필요할 때만
 *   1px #ECEEF2 헤어라인을 쓴다.
 * - 글자 대비는 `theme.test.ts` 가 WCAG AA(작은 글자 4.5:1)로 검사한다.
 * - 값은 숫자·문자만 둔다(react-native import 없음). 그래야 node 테스트에서 그대로 검사할 수 있다.
 */

/** 원색 이름. 화면 코드는 아래 `colors` 의 역할 이름을 쓴다. */
export const palette = {
  white: '#FFFFFF',
  mist: '#F6F7F9',
  mistSoft: '#EFF1F4',
  mistDeep: '#F2F4F6',
  hairline: '#ECEEF2',
  hairlineStrong: '#E5E8EB',
  ink: '#191F28',
  slate: '#4E5968',
  slateLight: '#626C7A',
  peanut: '#F59E0B',
  /** 아이콘·별점 전용 앰버(글자에는 쓰지 않는다). */
  amberIcon: '#F5A623',
  peanutSoft: '#FFF7E6',
  honey: '#9E5F00',
  honeyDeep: '#7A4A00',
  coral: '#E8553D',
  coralSoft: '#FDEDE9',
  coralDeep: '#B03A22',
  mint: '#0B7A57',
  mintSoft: '#E7F6F0',
  mintDeep: '#05603F',
  amber: '#8A5A00',
  amberSoft: '#FFF3DC',
  rose: '#B3261E',
  roseSoft: '#FDECEA',
  grape: '#5A4BC7',
  grapeSoft: '#EEECFB',
  /** 시트·대화상자 뒤 딤. 화면마다 다른 농도를 쓰지 않고 이 값 하나를 쓴다. */
  overlay: 'rgba(17, 20, 24, 0.32)',
} as const;

/**
 * 역할 이름. 기존 코드가 쓰던 이름(bg·accent·coral·mint·warn …)은 그대로 두고
 * 값만 새 팔레트로 옮겼다. 새 코드는 `primary`(채움)·`onPrimary`(채움 위 글자)·`card`(면)를 쓴다.
 */
export const colors = {
  /** 화면 바탕(순백) */
  bg: palette.white,
  /** 시트·헤더 바탕(순백) */
  surface: palette.white,
  /** 카드·입력·섹션 바탕(쿨 라이트그레이) */
  card: palette.mist,
  /** 눌린 영역·보조 바탕 — 카드(#F6F7F9)보다 한 단계 가라앉아 계층이 보인다. */
  surfaceMuted: palette.mistSoft,
  /** 한 단계 더 가라앉은 바탕(빈 상태·강조 블록) */
  surfaceWarm: palette.mistDeep,
  ink: palette.ink,
  inkSoft: palette.slate,
  inkFaint: palette.slateLight,
  line: palette.hairline,
  lineStrong: palette.hairlineStrong,
  /** 채움 버튼·주 행동 */
  primary: palette.ink,
  /** 채움 버튼 위 글자·아이콘 */
  onPrimary: palette.white,
  /** 앰버 — 캐릭터·선택 상태·배지에만 */
  peanut: palette.peanut,
  peanutSoft: palette.peanutSoft,
  /** 앰버 위에 얹는 글자 */
  onPeanut: palette.ink,
  /** 밝은 바탕 위 작은 강조 글자(진한 허니). 글자에는 이것만 쓴다. */
  accent: palette.honey,
  accentSoft: palette.peanutSoft,
  /** 눌린·더 진한 강조 글자 */
  accentDark: palette.honeyDeep,
  /** 아이콘·별점·글리프 전용 앰버. 글자색으로 쓰지 않는다. */
  accentIcon: palette.amberIcon,
  /** 코랄: 점·핀·작은 장식. 글자로는 coralDark 만 쓴다. */
  coral: palette.coral,
  coralSoft: palette.coralSoft,
  coralDark: palette.coralDeep,
  /** 성공: 면은 mintSoft, 아이콘은 mint, 글자는 mintDeep. */
  mint: palette.mint,
  mintSoft: palette.mintSoft,
  mintDeep: palette.mintDeep,
  warn: palette.amber,
  warnSoft: palette.amberSoft,
  /** 오류: 글자·아이콘은 danger, 연한 바탕은 dangerSoft. */
  danger: palette.rose,
  dangerSoft: palette.roseSoft,
  grape: palette.grape,
  grapeSoft: palette.grapeSoft,
  white: palette.white,
  overlay: palette.overlay,
} as const;

/** 8px 그리드. 화면 좌우 여백은 `screen`(20) 으로 넉넉하게 둔다. */
export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  screen: 20,
  xl: 24,
  xxl: 32,
  xxxl: 40,
} as const;

export const radius = {
  sm: 10,
  md: 14,
  lg: 20,
  xl: 28,
  pill: 999,
} as const;

/** 터치 영역 최소 44px(iOS HIG). */
export const touchSize = 44;
export const layout = { narrowWidth: 375, shortHeight: 720, contentMaxWidth: 560 } as const;

/**
 * 타이포 스케일. 크기는 화면에서 바로 읽히게 크게, 줄 간격은 넉넉하게.
 * `fontWeight` 값은 react-native 가 받는 문자열 그대로. 제목도 700 을 넘기지 않는다.
 */
export const typography = {
  display: { fontSize: 27, fontWeight: '700' as const, letterSpacing: -0.7, lineHeight: 34 },
  title: { fontSize: 21, fontWeight: '700' as const, letterSpacing: -0.5, lineHeight: 27 },
  heading: { fontSize: 17, fontWeight: '600' as const, letterSpacing: -0.2, lineHeight: 23 },
  subtitle: { fontSize: 16, fontWeight: '600' as const, letterSpacing: -0.1, lineHeight: 22 },
  body: { fontSize: 15, fontWeight: '400' as const, lineHeight: 22 },
  small: { fontSize: 13, fontWeight: '500' as const, lineHeight: 19 },
  micro: { fontSize: 11, fontWeight: '600' as const, letterSpacing: 0, lineHeight: 15 },
} as const;

/**
 * 그림자는 두 단계만. 카드는 그림자 대신 면(#F6F7F9)으로 구분하고,
 * 지도 위에 떠 있는 알약·시트에만 아주 얕게 얹는다(색은 검정이 아닌 쿨 그레이).
 */
export const shadow = {
  card: {
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.03,
    shadowRadius: 4,
    elevation: 1,
  },
  /**
   * 지도 위에 떠 있는 작은 알약(검색바·필터 칩·도구 버튼)의 아주 얕은 그늘.
   * 2026-12-17 손맛·모션 개편: `card` 는 흰 바탕 위 카드용이라 지도 위에서는 윤곽이 약했다.
   * 면은 그대로 두고 그늘만 한 단계 넓게 퍼뜨려 '떠 있는' 느낌만 준다.
   */
  floatSoft: {
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.06,
    shadowRadius: 16,
    elevation: 3,
  },
  floating: {
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.08,
    shadowRadius: 24,
    elevation: 6,
  },
  /**
   * 지도·동선 위에 떠 있는 알약(검색바·동선 머리·곳 수·필터 칩)의 그늘 — 2026-12-20 App Store 시안.
   * 흰 바탕 위에서도 윤곽이 또렷하게 보이도록 `floatSoft` 보다 조금 더 깊고 넓게 퍼뜨린다.
   */
  bar: {
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.12,
    shadowRadius: 22,
    elevation: 5,
  },
  cta: {
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.16,
    shadowRadius: 14,
    elevation: 6,
  },
} as const;

/**
 * 모션 길이(ms).
 * - `press`: 버튼이 눌려 들어가는 시간. 손끝에 닿는 즉답(70ms).
 * - `tap`: 예전 이름(`press` 의 90ms). 호출부 호환을 위해 남긴다.
 * - `transition`·`sheet`·`fade`: 화면·시트 진입. 모두 150~250ms 안.
 * - `chip`: 필터 칩·토글의 켜짐/꺼짐 색 전환. 손을 뗀 뒤에도 이어져 '스윽' 바뀐다.
 * - `pop`: 탭 아이콘·체크 표시가 작게 튀는 시간(스프링이 실제로 멈추는 느낌값).
 * - `success`: 저장 완료 표시.
 *
 * 2026-12-17: 장난감 같은 폭죽을 없애고, 눌림·상태 전환·시트 이동의 결만 남겼다.
 */
export const motion = {
  press: 70,
  tap: 90,
  fade: 150,
  transition: 180,
  chip: 170,
  sheet: 220,
  /** 시트가 닫히는 역재생 길이(ms). 여는 것보다 조금 빠르게 끝나 손에서 떨어진 느낌을 준다. */
  sheetClose: 190,
  success: 260,
  pop: 320,
  stagger: 18,
} as const;

/**
 * 스프링 값. `Animated.spring` 에 그대로 펼쳐 넣는다.
 *
 * - `press`: 손을 뗀 뒤 제자리로 돌아오는 결. 살짝 지나쳤다 멈춰 '쫀득한' 느낌을 준다.
 * - `sheet`: 시트가 올라와 멈출 때. 흔들림 없이 무게감 있게 앉힌다.
 * - `bounce`: 탭 아이콘·체크 표시가 작게 튀었다 앉는 결.
 * - `settle`: 끌어 놓은 것을 놓았을 때 부드럽게 붙는 결.
 */
export const spring = {
  press: { damping: 14, stiffness: 340, mass: 0.7 },
  sheet: { damping: 26, stiffness: 320, mass: 0.92 },
  bounce: { damping: 9, stiffness: 300, mass: 0.7 },
  settle: { damping: 22, stiffness: 260, mass: 0.9 },
} as const;

/**
 * 누를 때 줄어드는 비율. 요소가 클수록 덜 줄여야 자연스럽다(카드를 0.96으로 줄이면 흔들려 보인다).
 * 0.96~0.985 사이만 쓴다.
 */
export const pressScale = {
  chip: 0.955,
  button: 0.97,
  card: 0.985,
} as const;
export type PressIntensity = keyof typeof pressScale;

/** 캐릭터가 움직일 때 쓰는 크기 기본값. */
export const characterSize = {
  inline: 64,
  card: 84,
  splash: 112,
} as const;

/**
 * 비활성·눌린 상태의 투명도. 화면마다 0.4~0.6 으로 달랐던 값을 한 곳으로 모은다(2026-12-11 C-3).
 * - `disabled`: 누를 수 없는 버튼·칩.
 * - `pressed`: 누르는 동안만 잠깐.
 */
export const opacity = {
  disabled: 0.45,
  pressed: 0.6,
} as const;

/**
 * `#RRGGBB` + 알파(0~1) → `rgba(r, g, b, a)`.
 * 테마 바탕색을 그라데이션 띠·반투명 면으로 쓸 때 화면마다 hex 를 다시 쓰지 않게 한다.
 * 잘못된 값은 그대로 돌려준다(화면이 깨지기보다 색이 진해지는 편이 낫다).
 */
export function withAlpha(hex: string, alpha: number): string {
  const match = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match || !match[1]) return hex;
  const raw = match[1];
  const [r, g, b] = [0, 2, 4].map((offset) => Number.parseInt(raw.slice(offset, offset + 2), 16));
  const value = Math.min(1, Math.max(0, alpha));
  return `rgba(${r}, ${g}, ${b}, ${Number(value.toFixed(3))})`;
}
