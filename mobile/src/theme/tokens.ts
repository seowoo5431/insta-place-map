/**
 * 땅콩 디자인 토큰 — 피클 AI / 토스식 화이트 미니멀.
 *
 * 원칙
 * - 바탕은 순백(#FFFFFF), 카드·입력·섹션은 쿨 라이트그레이(#F6F7F9). 색을 얹지 않고
 *   여백과 글자 계층으로 나눈다(무채색 85% + 포인트 15%).
 * - 포인트는 앰버(#F59E0B) 한 색. 글자·아이콘으로 쓸 때는 진한 허니(#9E5F00)를 써서
 *   흰 바탕에서도 읽히게 한다(앰버 원색 위 흰 글자는 대비가 낮아 쓰지 않는다).
 * - 채움 버튼은 딥 차콜(#191F28) + 흰 글자. 앰버는 배지·선택 상태·캐릭터에만 좁게 쓴다.
 * - 테두리는 남용하지 않는다. 카드는 테두리 없이 #F6F7F9 면으로, 구분선이 꼭 필요할 때만
 *   1px #ECEEF2 헤어라인을 쓴다.
 * - 글자 대비는 `theme.test.ts` 가 WCAG AA(작은 글자 4.5:1)로 검사한다.
 * - 값은 숫자·문자만 둔다(react-native import 없음). 그래야 node 테스트에서 그대로 검사할 수 있다.
 */

/** 원색 이름. 화면 코드는 아래 `colors` 의 역할 이름을 쓴다. */
export const palette = {
  white: '#FFFFFF',
  mist: '#F6F7F9',
  mistDeep: '#F2F4F6',
  hairline: '#ECEEF2',
  hairlineStrong: '#E5E8EB',
  ink: '#191F28',
  slate: '#4E5968',
  slateLight: '#626C7A',
  peanut: '#F59E0B',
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
  overlay: 'rgba(25, 31, 40, 0.32)',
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
  /** 눌린 영역·보조 바탕 */
  surfaceMuted: palette.mist,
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
  /** 밝은 바탕 위 작은 강조 글자(진한 허니) */
  peanutDeep: palette.honey,
  /** 강조 아이콘·작은 글자 */
  accent: palette.honey,
  accentSoft: palette.peanutSoft,
  accentDark: palette.honeyDeep,
  /** 코랄: 점·핀·작은 장식. 글자로는 coralDark 만 쓴다. */
  coral: palette.coral,
  coralSoft: palette.coralSoft,
  coralDark: palette.coralDeep,
  mint: palette.mint,
  mintSoft: palette.mintSoft,
  mintDeep: palette.mintDeep,
  warn: palette.amber,
  warnSoft: palette.amberSoft,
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
  floating: {
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.08,
    shadowRadius: 24,
    elevation: 6,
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
 * - `tap`: 누르는 순간의 반응. 즉답이어야 해서 90ms.
 * - `transition`·`sheet`·`fade`: 화면·시트 진입. 모두 150~250ms 안.
 * - `confettiDuration`: 저장 성공 축하. 1.5초 안에 스스로 끝난다.
 */
export const motion = {
  tap: 90,
  fade: 150,
  transition: 180,
  sheet: 220,
  /** 시트가 닫히는 역재생 길이(ms). 여는 것보다 조금 빠르게 끝나 손에서 떨어진 느낌을 준다. */
  sheetClose: 190,
  success: 260,
  confettiDuration: 1200,
  confettiParticles: 18,
  confettiMaxParticles: 24,
  stagger: 18,
} as const;

/** 캐릭터가 움직일 때 쓰는 크기 기본값. */
export const characterSize = {
  inline: 64,
  card: 84,
  splash: 112,
} as const;

/**
 * 흰 바탕 위에서도 경계가 보이는 카드 한 벌.
 *
 * 순백 바탕에 흰 카드(#FFF on #FFF)를 얹으면 경계가 사라진다. 그래서 카드는
 * 쿨그레이 면(#F6F7F9) + 1px 헤어라인 테두리 + 아주 얕은 그림자를 함께 쓴다.
 * 모서리는 카드 기본값(radius.lg)을 따르고, 줄 모양이면 `outline` 만 얹는다.
 */
export const surfaces = {
  raised: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.lg,
    ...shadow.card,
  },
  /** 면 없이 테두리만으로 나눌 때(목록 구획). */
  outline: {
    borderWidth: 1,
    borderColor: colors.lineStrong,
    borderRadius: radius.lg,
  },
} as const;
