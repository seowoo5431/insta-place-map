/**
 * 첫 화면(스플래시) 인트로의 박자.
 *
 * 카카오뱅크처럼 **순백 바탕 위에서 땅콩이가 통통 튀어 오르며 인사하고, 아래에 '땅콩'
 * 브랜드 타이틀이 따라 나타났다가** 부드럽게 사라진다. 전체는 1.2초 안에 끝나
 * 로그인·지도 화면이 늦게 뜨는 느낌을 주지 않는다.
 *
 * 숫자는 테스트에서 "너무 느리지 않은가"를 검사하므로 여기에만 둔다.
 */
export const SPLASH_TIMING = {
  /** 캐릭터가 아래에서 올라와 제자리에 서기까지(ms). */
  rise: 380,
  /** 제자리에서 한 번 더 작게 통통(ms). */
  hop: 260,
  /** 타이틀이 나타나는 시점(ms, 첫 프레임 기준). */
  titleDelay: 360,
  /** 타이틀이 다 나타나기까지(ms). */
  titleReveal: 300,
  /** 인사가 끝난 뒤 숨쉬듯 떠 있는 한 박자(ms, 왕복 절반). */
  breathe: 1400,
  /** 인사가 끝나고도 최소한 이만큼은 더 보여 준다(ms). 준비가 빨리 끝나도 화면이 툭 끊기지 않게. */
  hold: 220,
  /** 화면이 닫히는 몸짓(캐릭터가 살짝 떠오르며 사라짐) 길이(ms). */
  exit: 220,
} as const;

/** 인트로가 끝나 화면이 넘어갈 때까지 기다리는 시간(ms). */
export const SPLASH_EXIT_DURATION = SPLASH_TIMING.exit;

/** 인트로 전체 길이(ms) — 타이틀까지 다 보이는 시점. */
export function splashIntroDuration(): number {
  return SPLASH_TIMING.titleDelay + SPLASH_TIMING.titleReveal;
}

/** 인트로가 최소한 머무는 시간(ms). 준비가 이보다 빨리 끝나도 인사는 다 보여 준다. */
export function splashMinimumDuration(): number {
  return SPLASH_TIMING.rise + SPLASH_TIMING.hop + SPLASH_TIMING.hold;
}

/** 올라올 때 시작 크기(1 = 원래 크기). */
export const SPLASH_ENTER_SCALE = 0.72;
/** 올라올 때 시작 위치(px, 아래에서). */
export const SPLASH_ENTER_OFFSET = 26;
/** 통통 튈 때 최고점에서 커지는 비율. */
export const SPLASH_HOP_SCALE = 1.05;
/** 통통 튀는 높이(px). */
export const SPLASH_HOP_LIFT = 12;
/** 숨쉬듯 떠 있을 때 올라가는 높이(px). */
export const SPLASH_BREATHE_LIFT = 5;
