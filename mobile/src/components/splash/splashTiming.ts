/**
 * 첫 화면(스플래시) 인트로와 로그인 화면이 이어지는 박자.
 *
 * 2026-12-14 부터 첫 화면에는 캐릭터가 없다. **순백 화면이 잠깐 머물다 부드럽게 걷히고,
 * 그 아래에서 로그인 화면의 배지·제목·버튼이 시차를 두고 떠오른다.** 지도로 바로 들어가는
 * 사람에게는 흰 화면이 그대로 걷힌다.
 *
 * 숫자는 여기에만 둔다. 화면(스플래시·로그인)은 이 값을 그대로 쓰고, 테스트는
 * "너무 느리지 않은가 / 시차가 실제로 있는가"를 이 값으로 검사한다.
 */

/** 인트로 전체 박자(ms). */
export const SPLASH_TIMING = {
  /** 흰 첫 화면을 지키는 최소 시간. 네이티브 스플래시가 걷힌 뒤 빈 화면처럼 보이지 않게 한다. */
  hold: 260,
  /** 흰 화면이 사라지는 길이. */
  fade: 200,
  /** 로그인 화면 요소 하나가 떠오르며 나타나는 길이. */
  reveal: 260,
  /** 다음 요소까지의 간격(스태거). */
  stagger: 80,
  /** 흰 화면이 걷히기 시작한 뒤 첫 요소(배지)까지의 지연. */
  revealDelay: 120,
} as const;

/** 인트로가 사라질 때 걸리는 시간(ms). */
export const SPLASH_EXIT_DURATION = SPLASH_TIMING.fade;

/** 흰 첫 화면을 지키는 최소 시간(ms). 준비가 더 빨리 끝나도 이만큼은 머문다. */
export function splashMinimumDuration(): number {
  return SPLASH_TIMING.hold;
}

/** 로그인 화면 요소의 순서. 배지 → 제목 → 한 줄 설명 → 빼꼼 땅콩 마크 → 버튼들 → 둘러보기. */
export const LOGIN_REVEAL_STEPS = [
  'badge',
  'title',
  'subtitle',
  'mark',
  'kakao',
  'naver',
  'apple',
  'google',
  'guest',
] as const;

/** 한 요소가 나타나기 시작하는 시점(흰 화면이 걷히기 시작 기준, ms). */
export function revealStartMs(index: number): number {
  const bounded = Math.max(0, Math.min(index, LOGIN_REVEAL_STEPS.length - 1));
  return SPLASH_TIMING.revealDelay + bounded * SPLASH_TIMING.stagger;
}

/** 로그인 화면 요소가 모두 나타나기까지(흰 화면이 걷히기 시작 기준, ms). */
export function loginRevealTotalMs(): number {
  return revealStartMs(LOGIN_REVEAL_STEPS.length - 1) + SPLASH_TIMING.reveal;
}

/**
 * 한 요소의 등장 구간을 0~1 마스터 시계의 입력 구간으로 바꾼다.
 *
 * 로그인 화면은 `Animated.Value` 하나(0 → 1)만 움직이고, 요소마다 이 구간으로 잘라
 * 쓴다. 애니메이션 하나로 시차를 만들므로 중간 프레임에서 요소끼리 어긋나지 않는다.
 */
export function revealWindow(
  index: number,
  totalMs: number = loginRevealTotalMs(),
): [number, number] {
  const start = revealStartMs(index) / totalMs;
  const end = (revealStartMs(index) + SPLASH_TIMING.reveal) / totalMs;
  return [Math.max(0, Math.min(1, start)), Math.max(0, Math.min(1, end))];
}
