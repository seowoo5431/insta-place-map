/**
 * 한 게시물에 여러 장소가 적혀 있는지 화면에서 먼저 가늠한다.
 *
 * 서버(`POST /api/places/extract-many`)를 부르기 전에 번호·불릿 줄이 두 개 이상이면
 * "여러 곳 담기"를 보여 준다. 목록이 아닌 글에서 버튼이 뜨지 않게 하는 가벼운 규칙이다.
 */

const BULLET = /^\s*(?:[-•*·‣▪◦]|\d{1,2}\s*[.)]|[①②③④⑤⑥⑦⑧⑨⑩])\s*/;

/** 공유 문구·캡션·추출 원문 중 쓸 수 있는 가장 긴 글. */
export function multiPlaceSourceText(...candidates: (string | null | undefined)[]): string {
  let best = '';
  for (const value of candidates) {
    const text = (value ?? '').trim();
    if (text.length > best.length) best = text;
  }
  return best;
}

/** 번호·불릿 줄이 2개 이상이거나 `가게 - 주소` 꼴 줄이 2개 이상이면 여러 곳으로 본다. */
export function looksLikeMultiPlace(text: string | null | undefined): boolean {
  const lines = (text ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length < 2) return false;
  const bullets = lines.filter((line) => BULLET.test(line)).length;
  if (bullets >= 2) return true;
  const dashed = lines.filter((line) => /^[^\-|]{2,30}\s[-–—|]\s.{2,}/.test(BULLET.test(line) ? line.replace(BULLET, '') : line));
  return dashed.length >= 2;
}
