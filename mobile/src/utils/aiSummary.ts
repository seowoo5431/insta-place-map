/**
 * AI 핵심 요약 화면 도우미.
 *
 * 서버(`app/services/ai_summary.py`)가 만든 `{headline, bullets[]}`를 카드에 그리고,
 * "메모로 저장"을 누르면 한줄 메모(200자)로 옮긴다. 규칙은 서버 `summary_to_note`와 같다.
 */

import type { AISummary } from '../api/types';

export const AI_SUMMARY_LABEL = 'AI 핵심 요약';

/** 한 줄 제목 + 불릿 문장을 " · "로 이어 메모 한 줄로 만든다(최대 200자). */
export function summaryToNote(summary: AISummary | null | undefined, limit = 200): string {
  if (!summary) return '';
  const parts = [String(summary.headline ?? '').trim()];
  for (const bullet of summary.bullets ?? []) {
    const text = String(bullet?.text ?? '').trim();
    if (text) parts.push(text);
  }
  const text = parts.filter(Boolean).join(' · ');
  if (text.length <= limit) return text;
  const cut = text.slice(0, limit - 1);
  const space = cut.lastIndexOf(' ');
  return `${space > 40 ? cut.slice(0, space) : cut}…`;
}

/** 카드에 보여 줄 불릿(빈 문장은 뺀다). */
export function summaryBullets(summary: AISummary | null | undefined): AISummary['bullets'] {
  return (summary?.bullets ?? []).filter((bullet) => String(bullet?.text ?? '').trim().length > 0);
}

/** 요약이 화면에 보일 만한지(제목만 있고 불릿이 없어도 제목이 있으면 보인다). */
export function hasSummary(summary: AISummary | null | undefined): boolean {
  return Boolean(summary && String(summary.headline ?? '').trim());
}

/** 불릿 아이콘 키(화면에서만 쓴다). */
export function bulletIcon(key: string): 'restaurant-outline' | 'sparkles-outline' | 'time-outline' {
  if (key === 'menu') return 'restaurant-outline';
  if (key === 'tip') return 'time-outline';
  return 'sparkles-outline';
}
