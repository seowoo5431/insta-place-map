/**
 * 파티 '만나는 날' 달력 계산 — 순수 함수 모음(react-native import 없음).
 *
 * - 달력은 화면에서 직접 그린다(그리드). 네이티브 달력 모듈을 쓰지 않아 Expo Go 에서도 그대로 뜬다.
 * - 날짜는 `YYYY-MM-DD` 문자열로 다룬다(서버 `meet_date`·`end_date`와 같은 형식).
 * - 선택 규칙: 시작일을 한 번 누르면 시작, 다른 날을 한 번 더 누르면 그 사이가 기간.
 *   한 번만 누르고 확인하면 하루짜리(시작=끝)다.
 */

/** 달력에서 고를 수 있는 마지막 날(오늘부터 2년 뒤). */
export const CALENDAR_MAX_DATE = '2028-12-31';

export const KOREAN_WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'] as const;

/** 로컬 시간 기준 `YYYY-MM-DD`. */
export function toDateKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** 오늘(로컬) 키. 테스트에서는 기준일을 넣어 고정한다. */
export function todayKey(now: Date = new Date()): string {
  return toDateKey(now);
}

/** `YYYY-MM-DD`(뒤에 시간이 붙어도 앞 10자) → Date. 형식이 아니면 null. */
export function parseDateKey(key: string | null | undefined): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec((key ?? '').trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return date;
}

export function monthStart(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), 1);
}

/** 월 이동(‹ ›). 일은 항상 1일로 맞춘다. */
export function shiftMonth(date: Date, delta: number): Date {
  return new Date(date.getFullYear(), date.getMonth() + delta, 1);
}

/** `2026년 12월` */
export function monthTitle(date: Date): string {
  return `${date.getFullYear()}년 ${date.getMonth() + 1}월`;
}

/** 달력 한 칸. 빈 칸(앞뒤 여백)은 null. */
export interface CalendarCell {
  key: string;
  day: number;
  /** 오늘 이전이거나 범위 밖이라 누를 수 없다. */
  disabled: boolean;
  isToday: boolean;
  inRange: boolean;
  isStart: boolean;
  isEnd: boolean;
}

export type CalendarRow = (CalendarCell | null)[];

export interface DateRangeSelection {
  start: string;
  end: string | null;
}

function inRangeKey(key: string, start: string | null, end: string | null): boolean {
  const last = end ?? start;
  return Boolean(start && last && key >= start && key <= last);
}

/** 한 달치 그리드(일요일 시작, 7칸씩). `today`·`maxDate` 밖은 disabled. */
export function buildMonthGrid(
  month: Date,
  today: string,
  maxDate: string,
  selection: DateRangeSelection | null,
): CalendarRow[] {
  const first = monthStart(month);
  const offset = first.getDay();
  const daysInMonth = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const start = selection?.start ?? null;
  const end = selection?.end ?? null;

  const cells: (CalendarCell | null)[] = new Array(offset).fill(null);
  for (let day = 1; day <= daysInMonth; day += 1) {
    const key = toDateKey(new Date(first.getFullYear(), first.getMonth(), day));
    cells.push({
      key,
      day,
      disabled: key < today || key > maxDate,
      isToday: key === today,
      inRange: inRangeKey(key, start, end),
      isStart: key === start,
      isEnd: Boolean(end) && key === end,
    });
  }
  while (cells.length % 7 !== 0) cells.push(null);

  const rows: CalendarRow[] = [];
  for (let index = 0; index < cells.length; index += 7) rows.push(cells.slice(index, index + 7));
  return rows;
}

/**
 * 날짜 한 칸을 눌렀을 때의 선택 상태.
 * - 처음 누르면 시작, 뒤 날짜를 누르면 끝, 앞 날짜를 누르면 그 날이 새 시작.
 * - 기간이 정해진 뒤 누르면 새 선택을 시작한다.
 */
export function tapDate(selection: DateRangeSelection | null, key: string): DateRangeSelection {
  if (!selection) return { start: key, end: null };
  if (!selection.end) {
    if (key === selection.start) return { start: key, end: null };
    if (key > selection.start) return { start: selection.start, end: key };
    return { start: key, end: null };
  }
  return { start: key, end: null };
}

/** 기간이 여러 날인지(하루면 false). */
export function isMultiDayRange(start: string | null | undefined, end: string | null | undefined): boolean {
  return Boolean(start && end && end !== start);
}

/** 기간 일수(시작=끝이면 1). 형식이 아니면 null. */
export function rangeDays(start: string | null | undefined, end: string | null | undefined): number | null {
  const from = parseDateKey(start);
  const to = parseDateKey(end ?? start);
  if (!from || !to) return null;
  const days = Math.round((to.getTime() - from.getTime()) / 86_400_000) + 1;
  return days >= 1 ? days : null;
}

function monthDayText(key: string, withYear: boolean): string {
  const date = parseDateKey(key);
  if (!date) return key;
  const prefix = withYear ? `${date.getFullYear()}년 ` : '';
  return `${prefix}${date.getMonth() + 1}월 ${date.getDate()}일`;
}

/**
 * 화면에 보여 줄 '만나는 날' 문구.
 * - 하루: `12월 5일`
 * - 기간: `12월 5일 ~ 12월 7일 (3일)`
 * - 해가 바뀌면 연도를 붙인다: `2026년 12월 30일 ~ 2027년 1월 2일 (4일)`
 * - 예전 자유 입력(예: `12/5 오후 3시`)은 그대로 보여 준다.
 */
export function formatPartyDateRange(
  meet: string | null | undefined,
  end: string | null | undefined,
  today: string = todayKey(),
): string {
  const start = parseDateKey(meet);
  if (!start) return (meet ?? '').trim();
  const todayYear = Number(today.slice(0, 4));
  const startText = monthDayText(meet as string, start.getFullYear() !== todayYear);
  const endDate = parseDateKey(end);
  if (!endDate || !end || end === meet) return startText;
  const days = rangeDays(meet, end);
  if (days === null) return startText;
  const endText = monthDayText(end, endDate.getFullYear() !== start.getFullYear());
  return `${startText} ~ ${endText} (${days}일)`;
}

/** 달력 시트의 선택 요약(확인 버튼 옆). */
export function selectionSummary(selection: DateRangeSelection | null): string {
  if (!selection) return '날짜 없이';
  const end = selection.end ?? selection.start;
  if (end === selection.start) return monthDayText(selection.start, false);
  const days = rangeDays(selection.start, end) ?? 1;
  return `${monthDayText(selection.start, false)} ~ ${monthDayText(end, false)} (${days}일)`;
}
