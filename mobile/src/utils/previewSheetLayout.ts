/**
 * 지도 하단 미리보기 시트(PlacePreviewSheet)의 높이 계산 (2026-12-13).
 *
 * 서우 님: "유아이오류도있고" — 실제 `0.2.0 (1210)` 화면에서 지도 이름표를 눌렀더니
 * 하단 시트에 **가게 이름·사진이 사라지고 [내 지도에 담기] 버튼만** 남았다.
 *
 * 원인은 시트가 두 조각으로 나뉘어 있던 구조다.
 * - 패널(손잡이 + 머리말 + 본문)은 `translateY` 로 접고, 그 아래 붙는 **푸터는 따로**
 *   화면 바닥에 얹혀 있었다. 그래서 패널의 높이·이동값이 한 번이라도 어긋나면
 *   (측정값 0·NaN, 아직 측정 전, 너무 작은 컨테이너) **푸터만 남은 빈 시트**가 된다.
 * - 접힌 상태의 높이는 `headerHeight + footerHeight` 로만 계산했고, 측정값이
 *   비정상(NaN·0)이면 그대로 무너졌다.
 *
 * 이제 규칙을 한 곳에 모으고 **모든 수치를 검사한다**.
 * 1. 어떤 값이 NaN·0·음수여도 안전한 기본값으로 바꾼다(시트가 사라지지 않는다).
 * 2. 접힌 높이는 항상 **머리말이 통째로 들어가는 높이** 이상이다(이름·사진이 잘리지 않는다).
 * 3. 펼친 높이는 접힌 높이보다 작아지지 않는다(`travel` 이 음수가 되지 않는다).
 */

export interface PreviewSheetInput {
  /** 시트가 들어갈 수 있는 세로 공간(탭바·광고 위까지). */
  availableHeight: number | null | undefined;
  /** `onLayout` 으로 잰 머리말(손잡이 + 카드) 높이. 아직 측정 전이면 0. */
  headerHeight: number | null | undefined;
  /** `onLayout` 으로 잰 푸터(버튼 줄) 높이. 아직 측정 전이면 0. */
  footerHeight: number | null | undefined;
  /** 접힌 상태에서도 푸터(버튼)를 화면에 남길지. */
  footerInCompact: boolean;
  /** 컨테이너 높이를 못 받았을 때 쓸 값(보통 화면 높이 - 탭바). */
  fallbackAvailableHeight: number;
  /** 측정 전 머리말에 쓸 최소 높이. */
  minHeaderHeight?: number;
  /** 푸터를 접힌 상태에 남길 때, 측정 전에 쓸 푸터 높이. */
  fallbackFooterHeight?: number;
  /** 접힌 시트가 절대 이보다 작아지지 않게(손잡이 + 한 줄). */
  minCompactHeight?: number;
  /** 접힌 높이 위로 펼친 카드에 더 둘 여유. */
  extraRoom?: number;
  /** 펼친 시트가 컨테이너에서 차지하는 비율. */
  openRatio?: number;
  /** 접힌 시트 아래에 늘 남겨 둘 여백(px). 마지막 줄이 시트 밑변에 붙어 잘리지 않게. */
  compactBottomRoom?: number;
}

export interface PreviewSheetSizing {
  /** 검사·보정을 거친 컨테이너 높이. */
  availableHeight: number;
  /** 접힌 상태에서 화면에 보이는 시트 높이. */
  compactHeight: number;
  /** 펼친 상태의 패널 높이. */
  fullHeight: number;
  /** 접힘 정도(0=펼침, 1=접힘)에 따라 패널을 내리는 거리. */
  travel: number;
  /** 화면 밖으로 완전히 내리는 위치의 progress 값. 항상 1보다 크다. */
  hideProgress: number;
  /** 이번 계산에 실제로 쓰인 머리말 높이(측정 전이면 최소값). */
  headerHeight: number;
}

/** NaN·Infinity·0·음수를 걸러 낸다. */
export function safeHeight(value: number | null | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;
}

export function previewSheetSizing(input: PreviewSheetInput): PreviewSheetSizing {
  const availableHeight = Math.max(120, safeHeight(input.availableHeight, input.fallbackAvailableHeight));
  const minHeader = safeHeight(input.minHeaderHeight, 76);
  const measuredHeader = safeHeight(input.headerHeight, 0);
  // 측정 전(0)에는 최소 높이를 쓴다. 측정된 값이 있으면 그대로 믿되, 최소값 아래로는 내리지 않는다
  // (한 줄짜리 머리말이라도 손잡이·닫기 버튼이 들어가야 한다).
  const header = measuredHeader > 0 ? Math.max(measuredHeader, minHeader) : minHeader;
  // 접힌 상태에서 푸터를 쓰지 않을 때도 **숨 쉴 여백**을 넉넉히 둔다.
  // 2026-12-17 AI 테스터(현식, XXXL): 접힌 카드의 주소 마지막 줄이 시트 밑변에 붙어
  // 아래 절반이 잘렸다(지도 화면은 overflow hidden 이라 광고 자리에서 뚝 끊겨 보였다).
  // 머리말 측정값은 사진·영업시간이 늦게 붙는 순간에 따라 몇 px 흔들리므로,
  // 8px 대신 24px 을 늘 비워 두어 한 줄(≈24px)이 통째로 들어가게 한다.
  const bottomRoom = safeHeight(input.compactBottomRoom, 24);
  const footer = input.footerInCompact ? safeHeight(input.footerHeight, safeHeight(input.fallbackFooterHeight, 64)) : bottomRoom;
  const minCompact = safeHeight(input.minCompactHeight, 120);
  const extraRoom = safeHeight(input.extraRoom, 88);
  const openRatio = typeof input.openRatio === 'number' && input.openRatio > 0.2 && input.openRatio <= 1
    ? input.openRatio
    : 0.72;

  // 1) 접힌 높이: 머리말(+접힌 푸터)이 **통째로** 들어가는 높이. 컨테이너보다 클 수는 없다.
  const compactHeight = Math.min(availableHeight, Math.max(minCompact, header + footer));
  // 2) 펼친 높이: 접힌 높이보다 절대 작지 않다(그래야 travel 이 음수가 되지 않는다).
  const fullHeight = Math.min(availableHeight, Math.max(compactHeight, availableHeight * openRatio, compactHeight + extraRoom));
  // 3) 내리는 거리: 음수면 0. 화면 밖으로 완전히 내리는 지점은 최소 1.15(살짝 더)이다.
  const travel = Math.max(0, fullHeight - compactHeight);
  const hideProgress = 1 + (compactHeight + 16) / Math.max(travel, 24);
  return { availableHeight, compactHeight, fullHeight, travel, hideProgress, headerHeight: header };
}
