/**
 * 지도 카메라 중앙 보정 (2026-12-21).
 *
 * 서우 님: "화살표 넘겨서 다음 저장된 장소로 움직일 때 그 장소가 가운데에 나오게 위치조정좀 해"
 *
 * 네이버 지도 SDK 의 `mapPadding`(iOS `NMFMapView.contentInset`)은 패딩을 제외한
 * **콘텐츠 영역의 중심**을 카메라 위치로 삼는다. 홈 지도는 위쪽을 검색바·필터 칩이,
 * 아래쪽을 미리보기 카드가 덮는다. 예전에는 아래 패딩(카드 높이)만 줬기 때문에
 * 카메라가 보이는 띠보다 위 — 검색바·칩 뒤 — 에 핀을 두었다.
 *
 * 위(검색바 높이)와 아래(카드 높이)를 함께 비워야 선택한 핀이 실제로 보이는 지도 영역의
 * 세로 정가운데 온다. 이 파일은 그 패딩 계산만 맡는 순수 함수다.
 */

/** 위·아래가 겹쳐도 최소한 이만큼(px)은 보이는 지도 띠를 남긴다. */
export const MIN_VISIBLE_MAP_HEIGHT = 48;

export interface MapContentPaddingInput {
  /** 위쪽에서 지도를 덮는 영역(검색바·필터 칩) 높이 px. */
  top?: number | null;
  /** 아래쪽에서 지도를 덮는 영역(미리보기 카드·시트) 높이 px. */
  bottom?: number | null;
  /** 지도 뷰 높이 px. 아직 측정 전이면 0 이하. */
  height?: number | null;
}

export interface MapContentPadding {
  /** 지도 SDK `mapPadding.top` 으로 줄 값(px). */
  top: number;
  /** 지도 SDK `mapPadding.bottom` 으로 줄 값(px). */
  bottom: number;
  /** 실제로 보이는 지도 띠의 위·아래 경계(px, 지도 뷰 기준). 높이를 모르면 null. */
  visibleTop: number | null;
  visibleBottom: number | null;
  /** 보이는 지도 띠의 세로 정가운데(px). 높이를 모르면 null. */
  centerY: number | null;
}

function cleanPx(value: number | null | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
}

export function mapContentPadding({ top, bottom, height }: MapContentPaddingInput): MapContentPadding {
  const h = typeof height === 'number' && Number.isFinite(height) && height > 0 ? Math.round(height) : 0;
  let t = cleanPx(top);
  let b = cleanPx(bottom);

  if (h <= 0) {
    return { top: t, bottom: b, visibleTop: null, visibleBottom: null, centerY: null };
  }

  t = Math.min(t, h);
  // 위·아래가 겹쳐 보이는 지도가 사라지는 경우에만 비율을 지켜 줄인다.
  // 정상 범위(띠가 MIN_VISIBLE_MAP_HEIGHT 이상)에서는 입력값을 그대로 써서
  // 실제로 보이는 띠의 정확한 정가운데를 가리키게 한다.
  const maxTotal = Math.max(0, h - Math.min(MIN_VISIBLE_MAP_HEIGHT, h));
  if (t + b > maxTotal && t + b > 0) {
    const scaledTop = Math.round((t / (t + b)) * maxTotal);
    t = Math.min(t, scaledTop);
    b = Math.max(0, maxTotal - t);
  }

  const visibleTop = t;
  const visibleBottom = Math.max(visibleTop, h - b);
  return {
    top: t,
    bottom: b,
    visibleTop,
    visibleBottom,
    centerY: visibleTop + (visibleBottom - visibleTop) / 2,
  };
}

/**
 * 홈 지도 아래를 지금 실제로 덮고 있는 시트/카드 높이(px).
 *
 * 2026-12-23 서우 님: "카드가 펼쳐져 있을 때는 지도 내 위치가 가운데가 아니네?"
 *
 * 예전에는 미리보기 카드(`hasPreview`)가 있을 때만 `previewHeight` 를 아래 패딩으로 넘기고,
 * 기본 홈 시트(접힘 `peek`·펼침 `open`)가 덮는 높이는 지도 패딩에 전혀 넣지 않았다.
 * 그래서 시트를 펼치면 보이는 지도 띠는 위로 줄어드는데 지도의 콘텐츠 중심은 그대로라
 * 내 위치(파란 점)가 보이는 띠의 가운데에 오지 못했다. 이제 어느 쪽이 지도를 덮든 그 높이를
 * 그대로 아래 패딩으로 쓴다.
 */
export function visibleMapBottomInset({ hasPreview, previewHeight, sheetHeight }: {
  /** 미리보기 카드(장소 카드)가 떠 있는지. */
  hasPreview: boolean;
  /** 미리보기 카드의 현재 높이(px). 접힘·펼침에 따라 바뀐다. */
  previewHeight?: number | null;
  /** 기본 홈 시트(담은 곳 목록)의 실측 높이(px). */
  sheetHeight?: number | null;
}): number {
  return cleanPx(hasPreview ? previewHeight : sheetHeight);
}

/**
 * 지도 콘텐츠 패딩(mapPadding)이 바뀌었을 때 내 위치로 카메라를 다시 맞춰야 하는지.
 *
 * 네이버 지도 SDK 는 contentInset 을 바꿀 때 보이는 지도는 그대로 두고 카메라 좌표만
 * 새 콘텐츠 영역의 중심으로 옮긴다(keepCamera:NO). 그래서 시트가 펼쳐지면 예전 가운데에 있던
 * 내 위치 점은 예전 화면 자리에 그대로 남아 보이는 띠 밖(펼친 카드 뒤)으로 밀린다.
 * 내 위치를 따라가는 중(Follow·Face)이고 좌표를 알고 있을 때만 다시 맞춘다.
 */
export function shouldRecenterMyLocation(
  mode: string | null | undefined,
  hasHere: boolean,
): boolean {
  return Boolean(hasHere) && (mode === 'Follow' || mode === 'Face');
}

/**
 * 보이는 지도 띠의 중심에 좌표를 두려면 카메라가 그 좌표를 가리키면 된다.
 * (SDK contentInset 이 콘텐츠 영역 중심으로 카메라를 옮겨 준다.)
 * 카메라를 옮기지 못하는 환경이나 테스트용으로, 화면 세로 위치(px)를 좌표로 바꿀 때의
 * 비율(0=위, 1=아래)을 돌려준다.
 */
export function visibleCenterRatio(padding: MapContentPadding, height: number | null | undefined): number | null {
  const h = typeof height === 'number' && Number.isFinite(height) && height > 0 ? height : 0;
  if (h <= 0 || padding.centerY == null) return null;
  return Math.max(0, Math.min(1, padding.centerY / h));
}
