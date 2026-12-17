/**
 * '같이 가자' 1탭 공유 — 중간 확인 시트 없이 공유 링크를 받아 바로 공유 시트를 연다.
 *
 * 예전에는 상세의 '이곳 공유하기'가 `SharePlaceSheet`(범위 설정·링크 폐기·스토리 공유)를
 * 먼저 열었다. 친구에게 한 번 보내려는 사람에게는 단계가 하나 더 많은 셈이라, 쏙핀처럼
 * **한 번 누르면 끝**으로 바꾼다. 서버는 같은 공개 범위로 다시 부르면 기존 링크를 그대로
 * 돌려주므로(`db.create_place_share`) 링크가 매번 달라지지 않는다.
 *
 * 이 파일은 react-native 를 쓰지 않는다(단위 테스트가 그대로 부른다). 공유 시트를 여는 일은
 * `services/togetherShare` 가 맡는다.
 */

/**
 * 공유 문구의 첫 줄.
 *
 * 2026-12-18 구름이(이곤듀) 4차 결정 E: 공유 카드는 **안 2** 문구로 확정 — `이번 주말, 여기 어때?`.
 * 예전 `여기 같이 가자! 🥜` 대신 쓴다. 서버가 만드는 공유 웹 상단 문구(SITE_VALUE_LINE)는
 * 구름이 2차 결정값이라 그대로 둔다.
 */
export const TOGETHER_SHARE_HEAD = '이번 주말, 여기 어때?';

/**
 * 링크 바로 앞에 붙는 한 줄 (5차 F).
 *
 * 링크가 `pinmap-api.onrender.com` 처럼 낯선 주소로 보여 "누가 보낸 건지"가 약했다(구름이 캐프처 피드백).
 * 커스텀 도메인은 서우 님 결정이라 그 전까지는 문구로 땅콩에서 보낸 것임을 분명히 한다.
 * 링크는 계속 **마지막 줄**이다 — 카카오톡 미리보기 카드가 두 번 붙지 않게(iOS 2026-12-17).
 */
export const TOGETHER_SHARE_NOTE = '땅콩에서 보낸 지도예요. 링크를 누르면 열려요.';

export interface TogetherSharePlace {
  id: string;
  name: string;
  region?: string | null;
}

/** 서버가 돌려주는 공유 링크에서 문구에 쓰는 부분만. */
export interface TogetherShareLink {
  share_url: string;
  name?: string | null;
  region?: string | null;
}

/**
 * 공유 시트에 넘기는 한 벌.
 *
 * `url` 은 두지 않는다 — `message` 마지막 줄이 곧 그 링크다. 둘 다 넘기면 iOS 카카오톡이
 * 같은 미리보기 카드를 두 번 붙인다(2026-12-17 IMG_9840).
 */
export interface TogetherSharePayload {
  title: string;
  message: string;
}

/**
 * `"이번 주말, 여기 어때?"` / `"{이름} · {동네}"` / `"땅콩에서 보낸 지도예요."` / `"{공유 링크}"` 네 줄.
 * 동네(지역)가 없으면 이름만, 이름도 없으면 서버가 준 이름을 쓴다.
 */
export function togetherShareMessage(
  place: TogetherSharePlace,
  link: TogetherShareLink,
): string {
  const name = (link.name || place.name || '').trim();
  const region = (link.region ?? place.region ?? '').trim();
  const middle = name && region ? `${name} · ${region}` : name || region;
  return [TOGETHER_SHARE_HEAD, middle, TOGETHER_SHARE_NOTE, link.share_url]
    .filter((line) => Boolean(line))
    .join('\n');
}

export function togetherShareTitle(place: TogetherSharePlace): string {
  const name = (place.name || '').trim();
  return name ? `${name} 같이 가자` : '같이 가자';
}

export interface TogetherShareDeps {
  /** 공유 링크를 확보한다(서버가 같은 범위의 기존 링크를 재사용한다). */
  ensureLink: () => Promise<TogetherShareLink>;
  /** 네이티브 공유 시트를 연다. 사용자가 닫으면 `ok: false, dismissed: true`. */
  openSheet: (payload: TogetherSharePayload) => Promise<{ ok: boolean; dismissed?: boolean }>;
  describeError?: (error: unknown) => string;
}

export type TogetherShareResult =
  | { status: 'shared' }
  | { status: 'dismissed' }
  | { status: 'busy' }
  | { status: 'failed'; message: string };

const LINK_FAILURE = '공유 링크를 만들지 못했어요. 잠시 뒤 다시 시도해 주세요.';
const SHEET_FAILURE = '공유 창을 열지 못했어요. 잠시 뒤 다시 시도해 주세요.';

/**
 * 링크 확보 → 공유 시트. 어느 단계에서 멈춰도 던지지 않고 결과로 알려 준다.
 * 사용자가 공유 시트를 그냥 닫은 것은 실패가 아니다(`dismissed`).
 */
export async function runTogetherShare(
  place: TogetherSharePlace,
  deps: TogetherShareDeps,
): Promise<TogetherShareResult> {
  const describe = deps.describeError ?? ((error: unknown) => (
    error instanceof Error && error.message ? error.message : SHEET_FAILURE
  ));

  let link: TogetherShareLink;
  try {
    link = await deps.ensureLink();
  } catch (error) {
    return { status: 'failed', message: describe(error) || LINK_FAILURE };
  }
  if (!link || !link.share_url) {
    return { status: 'failed', message: LINK_FAILURE };
  }

  try {
    const opened = await deps.openSheet({
      title: togetherShareTitle(place),
      message: togetherShareMessage(place, link),
    });
    if (opened.ok) return { status: 'shared' };
    return opened.dismissed ? { status: 'dismissed' } : { status: 'failed', message: SHEET_FAILURE };
  } catch (error) {
    return { status: 'failed', message: describe(error) || SHEET_FAILURE };
  }
}
