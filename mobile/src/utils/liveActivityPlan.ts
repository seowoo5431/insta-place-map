/**
 * 코스·파티 라이브 활동 계획(#53) — 순수 계산만.
 *
 * 잠금화면에 무엇을 쓸지(제목·부제·상세·딥링크)를 화면과 분리해 테스트한다.
 * 네이티브 호출은 `services/liveActivity.ts` 가 맡는다.
 */

export type LiveActivityKind = 'course' | 'party';
/**
 * 라이브 활동 결과.
 * - started: 잠금화면 카드를 새로 띄웠다.
 * - already: 이미 떠 있던 카드 내용만 바꿨다.
 * - unavailable: 이 빌드/기기에서는 띄울 수 없다(위젯 확장 없음 등). 거짓 성공 안내 금지.
 * - unsupported: iOS 가 아니거나 네이티브 모듈이 없다(Expo Go 등).
 * - failed: 요청은 갔지만 오류가 났다.
 */
export type LiveActivityResult = 'started' | 'already' | 'unsupported' | 'unavailable' | 'failed';

export interface LiveActivityPlan {
  kind: LiveActivityKind;
  /** 잠금화면 큰 글씨. */
  title: string;
  /** 둘째 줄(장소 수·만나는 날 등). */
  subtitle: string;
  /** 셋째 줄(다음 장소·멤버 수). 없으면 빈 문자열. */
  detail: string;
  /** 누르면 열 앱 주소. */
  deepLink: string;
}

export interface CourseActivityStop {
  name: string;
  region?: string | null;
}

/** 코스 라이브 활동 계획. 정류장이 없으면 null(띄울 이유가 없다). */
export function courseActivityPlan(input: {
  title?: string | null;
  stops: CourseActivityStop[];
  shareCode?: string | null;
}): LiveActivityPlan | null {
  if (!input.stops.length) return null;
  const first = input.stops[0];
  const title = (input.title ?? '').trim() || `${first?.name ?? '코스'}부터`;
  const subtitle = `${input.stops.length}곳 코스`;
  const next = input.stops[1]?.name;
  const detail = next
    ? `다음 · ${next}`
    : first?.region
      ? `지금 · ${first.name}`
      : `지금 · ${first?.name ?? ''}`;
  return {
    kind: 'course',
    title,
    subtitle,
    detail,
    deepLink: input.shareCode ? `pinmap://m/${input.shareCode}` : 'pinmap://add',
  };
}

/** 파티 라이브 활동 계획. 만나는 날이 없으면 오늘 모임으로 본다. */
export function partyActivityPlan(input: {
  title?: string | null;
  meetDate?: string | null;
  memberCount?: number | null;
  inviteCode: string;
}): LiveActivityPlan | null {
  const code = (input.inviteCode ?? '').trim();
  if (!code) return null;
  const title = (input.title ?? '').trim() || '함께 고르는 중';
  const meet = (input.meetDate ?? '').trim();
  const subtitle = meet ? `${meet.replace(/-/g, '.')} 약속` : '오늘 함께 고르는 중';
  const detail = input.memberCount && input.memberCount > 0 ? `${input.memberCount}명이 함께 골라요` : '친구를 불러 함께 골라요';
  return {
    kind: 'party',
    title,
    subtitle,
    detail,
    deepLink: `pinmap://party/${code}`,
  };
}

/** 이 기기·빌드에서 라이브 활동을 띄울 수 있는지(순수 판단). */
export function liveActivityAvailability(platform: string, hasNativeModule: boolean): boolean {
  return platform === 'ios' && hasNativeModule;
}

/** 네이티브가 돌려준 문자열 → 앱 결과. 모르는 값은 실패로 본다(성공으로 승격하지 않는다). */
export function liveActivityResultOf(value: unknown): LiveActivityResult {
  if (value === 'started' || value === 'already') return value;
  if (value === 'ios_too_old' || value === 'disabled' || value === 'unavailable') return 'unavailable';
  return 'failed';
}

/** 사용자에게 보여 줄 한 줄. 지원하지 않는 기기에서도 실망시키지 않고, 못 띄웠으면 못 띄웠다고 말한다. */
export function liveActivityMessage(result: LiveActivityResult): string {
  if (result === 'started' || result === 'already') {
    return '잠금화면에 띄웠어요. 화면을 잠가도 코스가 보여요.';
  }
  if (result === 'unsupported') {
    return '잠금화면 표시는 iOS TestFlight 빌드에서 켜져요. 지금은 근처 알림으로 알려 드릴게요.';
  }
  if (result === 'unavailable') {
    // 위젯 확장이 빌드에 없을 때가 여기다. 예전에는 이때도 "띄웠어요" 라고 안내했다.
    return '이 빌드에서는 잠금화면 카드를 쓸 수 없어요. 화면 안 코스로 안내할게요.';
  }
  return '잠금화면에 띄우지 못했어요. 잠시 뒤 다시 시도해 주세요.';
}
