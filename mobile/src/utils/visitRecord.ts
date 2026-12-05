/**
 * 다녀왔어요 기록의 방문 날짜.
 *
 * 서버는 `visited_at`을 ISO 문자열(`2026-12-02T09:30:00+09:00`)이나 `YYYY-MM-DD`로 받는다.
 * 화면은 `YYYY-MM-DD`만 다루고, 잘못된 날짜는 저장하지 않는다.
 */

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** 저장된 값에서 날짜(YYYY-MM-DD)만 꺼낸다. 값이 없거나 이상하면 빈 문자열. */
export function visitDateText(value: string | null | undefined): string {
  const text = (value ?? '').trim();
  if (!text) return '';
  const head = text.slice(0, 10);
  return DATE.test(head) ? head : '';
}

/** 입력한 날짜가 실제 달력 날짜면 그대로, 아니면 `null`. */
export function normalizeVisitDate(text: string | null | undefined): string | null {
  const value = (text ?? '').trim();
  const match = DATE.exec(value);
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return value;
}

/** 오늘 날짜(기기 시간대 기준). */
export function todayVisitDate(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = `${now.getMonth() + 1}`.padStart(2, '0');
  const day = `${now.getDate()}`.padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** 화면에 보여 줄 한글 날짜. `2026-12-02` → `2026년 12월 2일`. */
export function visitDateLabel(value: string | null | undefined): string | null {
  const text = visitDateText(value);
  if (!text) return null;
  const [year, month, day] = text.split('-').map(Number);
  return `${year}년 ${month}월 ${day}일`;
}

/** 저장 전 날짜 검사. 비어 있으면 통과(오늘로 저장), 형식이 틀리면 안내 문구. */
export function visitDateError(text: string | null | undefined, visited: boolean): string | null {
  if (!visited) return null;
  const value = (text ?? '').trim();
  if (!value) return null;
  if (!normalizeVisitDate(value)) return '날짜는 2026-12-02처럼 넣어 주세요.';
  return null;
}
