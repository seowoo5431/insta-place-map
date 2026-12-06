/**
 * 큰 글씨(다이나믹 타입) 안전 규칙(#41).
 *
 * 기기의 글자 크기 설정은 그대로 존중하되(allowFontScaling 유지), 고정 높이 칩·탭 바·헤더에서
 * 레이아웃이 깨지지 않도록 화면 성격별로 상한을 둔다.
 *
 * - `body`: 본문·카드 설명. 1.6배까지(접근성 큰 글씨 대부분을 담는다).
 * - `display`: 제목·브랜드. 원래 크기가 커서 1.3배까지만(한 줄 제목이 두 줄로 터지지 않게).
 * - `tight`: 44px 칩·탭 바·배지. 1.2배까지(넘치면 옆 버튼을 가린다).
 *
 * 상한은 "글자를 못 키운다"가 아니라 "칸을 넘어 다른 요소를 가리지 않는다"는 뜻이다.
 * 작은 글씨(11~13px)도 1.2배면 13~15.6px 로 읽을 만하다.
 */

export type TextScaleKind = 'body' | 'display' | 'tight';

export const TEXT_SCALE_MAX: Record<TextScaleKind, number> = {
  body: 1.6,
  display: 1.3,
  tight: 1.2,
};

/** iOS 접근성 글자 크기는 최대 약 3.1배까지 간다. 그보다 큰 값은 의미가 없어 잘라 둔다. */
export const TEXT_SCALE_CEILING = 3.2;

/** 이 종류의 글자가 커질 수 있는 최대 배율. */
export function maxFontSizeMultiplierFor(kind: TextScaleKind = 'body'): number {
  return TEXT_SCALE_MAX[kind] ?? TEXT_SCALE_MAX.body;
}

/** 기기 배율을 종류별 상한 안으로 자른다(1 미만은 1로). */
export function clampFontScale(scale: number, kind: TextScaleKind = 'body'): number {
  const value = Number.isFinite(scale) ? scale : 1;
  return Math.min(maxFontSizeMultiplierFor(kind), Math.max(1, Math.min(value, TEXT_SCALE_CEILING)));
}

/** 글자 크기 → 줄 높이. 기기 배율이 커져도 줄 간격이 글자를 자르지 않게 비례해 늘린다. */
export function scaledLineHeight(baseFontSize: number, baseLineHeight: number, scale: number): number {
  const safeScale = Number.isFinite(scale) && scale > 0 ? Math.min(scale, TEXT_SCALE_CEILING) : 1;
  const minimum = baseFontSize * safeScale * 1.2;
  return Math.ceil(Math.max(baseLineHeight * safeScale, minimum));
}

/** 화면 읽기용: 이 종류가 몇 배까지 커지는지 한 줄로. */
export function textScalePolicyText(): string {
  return `본문 ${TEXT_SCALE_MAX.body}배 · 제목 ${TEXT_SCALE_MAX.display}배 · 칩 ${TEXT_SCALE_MAX.tight}배까지 커져요`;
}
