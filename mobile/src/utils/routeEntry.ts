/**
 * 동선 진입점 (2026-12-18 AI 테스터 `run 50061262734` 민지).
 *
 * 튜토리얼은 '동선'을 약속하는데, 정작 지도 시트의 `동선` 알약은 담은 곳이 2곳 이상일 때만
 * 나타났다. 첫 장소 한 곳만 담은 사람에게는 입구가 화면 어디에도 없어서, 민지는 "주간 동선을
 * 만들러 왔는데 어디서 시작하는지 못 찾겠다"고 했다(5/10).
 *
 * 그래서 입구는 **늘** 두고, 아직 2곳이 안 될 때는 왜 아직인지·무엇을 하면 되는지를 한 줄로
 * 알려 준다. 동선 자체는 여전히 2곳부터다(1곳짜리 '동선'은 지도 한 점에 불과하다).
 */

/** 동선을 짤 수 있는 최소 담은 곳 수. */
export const ROUTE_MIN_PLACES = 2;

/**
 * 동선을 아직 못 짤 때 띄우는 한 줄 안내가 화면에 머무는 시간(ms).
 *
 * 2026-12-24 Appetize 점검: 첫 탭에서 안내가 떴는데도 화면에 닿기 전에 2.6초가 지나 사라진 것처럼
 * 보였다. 기본 2600ms보다 조금 더 오래 두어, 느린 기기·스크린샷에서도 분명히 보이게 한다.
 */
export const ROUTE_HINT_TOAST_MS = 4200;

/** 지금 담은 곳 수로 동선을 시작할 수 있는지. */
export function routeEntryReady(placeCount: number): boolean {
  const count = Number.isFinite(placeCount) ? Math.floor(placeCount) : 0;
  return count >= ROUTE_MIN_PLACES;
}

/** 알약·행에 붙는 이름(버튼 라벨). */
export function routeEntryLabel(placeCount: number): string {
  return routeEntryReady(placeCount) ? '동선 짜기' : '동선';
}

/** 접근성 라벨. 2곳이 안 되면 무엇이 모자란지 함께 읽어 준다. */
export function routeEntryAccessibilityLabel(title: string | null | undefined, placeCount: number): string {
  const list = (title || '지금 목록').trim() || '지금 목록';
  const count = Number.isFinite(placeCount) ? Math.floor(placeCount) : 0;
  if (!routeEntryReady(count)) return `동선 짜기 — 담은 곳 ${ROUTE_MIN_PLACES}곳부터 시작할 수 있어요`;
  return `${list} ${count}곳으로 동선 짜기`;
}

/**
 * 동선을 아직 시작할 수 없을 때 보여 줄 한 줄.
 *
 * 담은 곳이 없으면 '먼저 담기'를, 한 곳이면 '한 곳만 더'를 말한다 — 같은 안내를 두 번 하지 않게.
 */
export function routeEntryHint(placeCount: number): string {
  const count = Number.isFinite(placeCount) ? Math.max(0, Math.floor(placeCount)) : 0;
  if (routeEntryReady(count)) return '';
  if (count === 0) {
    return `동선은 담은 곳 ${ROUTE_MIN_PLACES}곳부터 짤 수 있어요. 마음에 드는 곳을 먼저 담아 보세요.`;
  }
  const need = ROUTE_MIN_PLACES - count;
  return `동선은 담은 곳 ${ROUTE_MIN_PLACES}곳부터 짤 수 있어요. ${need}곳만 더 담으면 바로 짤 수 있어요.`;
}
