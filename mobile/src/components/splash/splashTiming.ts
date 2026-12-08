/**
 * 첫 화면(스플래시) 인트로와 로그인 화면이 이어지는 박자.
 *
 * 카카오뱅크처럼 **노란 바탕 가운데 크림 원 위의 땅콩이가 톡 나타나고, 준비가 끝나면
 * 그 땅콩이가 로그인 화면 맨 위 자리로 내려앉으면서 바탕이 순백으로 바뀌고, 로그인
 * 화면의 배지·제목·버튼이 시차를 두고 떠오른다.** 지도로 바로 들어가는 사람에게는
 * 한 번 톡 튄 뒤 화면 전체가 부드럽게 사라진다.
 *
 * 숫자는 여기에만 둔다. 화면(스플래시·로그인)은 이 값을 그대로 쓰고, 테스트는
 * "너무 느리지 않은가 / 시차가 실제로 있는가"를 이 값으로 검사한다.
 */

/** 인트로 전체 박자(ms). */
export const SPLASH_TIMING = {
  /** 크림 원과 땅콩이가 0.9 → 1 로 톡 커지며 나타난다. */
  pop: 200,
  /** 땅콩이가 제자리에 선 뒤, 세션 확인이 끝나기 전까지 노란 화면을 지킨다. */
  hold: 500,
  /** 땅콩이가 로그인 화면의 히어로 자리로 내려앉는다(작아지며 위로). */
  morph: 380,
  /** 크림 원이 땅콩이 뒤로 접히며 사라진다(내려앉는 동안). */
  circle: 220,
  /** 노란 바탕이 순백으로 바뀐다. */
  background: 260,
  /** 바탕이 바뀌기 시작하는 시점(내려앉기 시작 기준, ms). */
  backgroundDelay: 40,
  /** 로그인 화면 요소 하나가 떠오르며 나타나는 길이. */
  reveal: 260,
  /** 다음 요소까지의 간격(스태거). */
  stagger: 80,
  /** 내려앉기 시작 뒤 첫 요소(배지)까지의 지연. */
  revealDelay: 120,
  /** 지도로 바로 갈 때 땅콩이가 한 번 톡 튀는 길이. */
  hop: 220,
  /** 화면 전체가 사라지는 길이(지도로 넘어갈 때). */
  exit: 280,
} as const;

/** 인트로가 사라질 때 걸리는 시간(ms). */
export const SPLASH_EXIT_DURATION = SPLASH_TIMING.exit;

/** 땅콩이가 나타나 제자리에 선 뒤 지도로 넘어가기까지 노란 화면을 지키는 시간(ms). */
export function splashMinimumDuration(): number {
  return SPLASH_TIMING.pop + SPLASH_TIMING.hold;
}

/** 지도로 바로 들어가는 사람에게 인사(팝 + 한 번 톡)를 보여 주는 시간(ms). */
export function splashHomeGreetingDuration(): number {
  return SPLASH_TIMING.pop + SPLASH_TIMING.hop;
}

/** 로그인 화면 요소의 순서. 배지 → 제목 → 한 줄 설명 → 버튼들 → 둘러보기. */
export const LOGIN_REVEAL_STEPS = [
  'badge',
  'title',
  'subtitle',
  'kakao',
  'naver',
  'apple',
  'google',
  'guest',
] as const;

/** 한 요소가 나타나기 시작하는 시점(내려앉기 시작 기준, ms). */
export function revealStartMs(index: number): number {
  const bounded = Math.max(0, Math.min(index, LOGIN_REVEAL_STEPS.length - 1));
  return SPLASH_TIMING.revealDelay + bounded * SPLASH_TIMING.stagger;
}

/** 로그인 화면 요소가 모두 나타나기까지(내려앉기 시작 기준, ms). */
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
