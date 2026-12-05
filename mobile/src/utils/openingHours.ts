import type { OpeningHours, OpeningHoursPeriod } from '../api/types';

/**
 * 영업시간 배지 문구.
 *
 * 서버는 Google Places의 요일별 영업시간(`periods`)을 숫자로 내려 주고, 앱이 **지금 시각**과
 * 비교해 "영업 중 / 오늘 휴무 / 11:00에 열어요"를 만든다. 캐시된 응답이라도 시각 계산은
 * 기기에서 하므로 상세 화면을 다시 열 때마다 최신 상태가 된다.
 *
 * 정보가 부족하면(영업시간도, 제공처의 open_now도 없음) `kind: 'unknown'`을 돌려주고
 * 화면은 배지를 그리지 않는다 — 빈 칸을 억지로 띄우지 않는다.
 */
export type OpeningStateKind =
  | 'open'
  | 'opens_later'
  | 'closed_now'
  | 'closed_today'
  | 'temporarily_closed'
  | 'permanently_closed'
  | 'unknown';

export interface OpeningState {
  kind: OpeningStateKind;
  /** 한 줄 배지 문구. 예: "영업 중 · 21:00에 닫아요", "오늘 휴무". */
  label: string;
  /** 색 구분(초록=영업 중, 회색=영업 종료, 앰버=오늘 휴무·임시 휴무). */
  tone: 'open' | 'closed' | 'warn';
  /** 오늘의 영업 구간. 예: ["11:00–21:00"]. 모르면 빈 배열. */
  todayRanges: string[];
  openNow: boolean | null;
}

const DAY_LABELS = ['일', '월', '화', '수', '목', '금', '토'];
const DAY_FULL = ['일요일', '월요일', '화요일', '수요일', '목요일', '금요일', '토요일'];

function formatMinute(minute: number): string {
  // 자정을 넘긴 닫는 시각(24:00)은 "24:00"이 아니라 "00:00"으로 읽는 편이 자연스럽다.
  const normalized = ((minute % 1440) + 1440) % 1440;
  const hour = Math.floor(normalized / 60);
  const rest = normalized % 60;
  return `${String(hour).padStart(2, '0')}:${String(rest).padStart(2, '0')}`;
}

function windows(periods: OpeningHoursPeriod[] | null | undefined): { start: number; end: number; openDay: number }[] {
  if (!periods) return [];
  return periods.flatMap((period) => {
    if (!Number.isInteger(period.open_day) || !Number.isFinite(period.open_minute)) return [];
    const start = period.open_day * 1440 + period.open_minute;
    let end: number;
    if (period.close_day === null || period.close_minute === null) {
      end = period.open_day * 1440 + 1440; // 닫는 시각이 없으면 그날 자정까지(24시간 영업).
    } else {
      end = period.close_day * 1440 + period.close_minute;
      if (end <= start) end += 7 * 1440; // 일요일→월요일처럼 주의 끝을 넘기는 영업.
    }
    return [{ start, end, openDay: period.open_day }];
  });
}

function todayRanges(periods: OpeningHoursPeriod[] | null | undefined, day: number): string[] {
  if (!periods) return [];
  return periods
    .filter((period) => period.open_day === day && Number.isFinite(period.open_minute))
    .map((period) => {
      if (period.close_day === null || period.close_minute === null) return `${formatMinute(period.open_minute)}–24:00`;
      return `${formatMinute(period.open_minute)}–${formatMinute(period.close_minute)}`;
    });
}

function nextOpening(periods: OpeningHoursPeriod[], nowMinute: number): { label: string; minute: number } | null {
  let best: { start: number; day: number; minute: number } | null = null;
  for (const period of periods) {
    if (!Number.isInteger(period.open_day) || !Number.isFinite(period.open_minute)) continue;
    const start = period.open_day * 1440 + period.open_minute;
    for (const candidate of [start, start + 7 * 1440]) {
      if (candidate > nowMinute && (best === null || candidate < best.start)) {
        best = { start: candidate, day: period.open_day, minute: period.open_minute };
      }
    }
  }
  if (best === null) return null;
  const dayOffset = Math.floor(best.start / 1440) - Math.floor(nowMinute / 1440);
  const time = formatMinute(best.minute);
  if (dayOffset <= 0) return { label: `${time}에 열어요`, minute: best.minute };
  if (dayOffset === 1) return { label: `내일 ${time}에 열어요`, minute: best.minute };
  return { label: `${DAY_FULL[best.day]} ${time}에 열어요`, minute: best.minute };
}

function closingLabel(periods: OpeningHoursPeriod[], nowMinute: number): string | null {
  let best: number | null = null;
  for (const window of windows(periods)) {
    // 주의 끝을 넘기는 영업은 지난주·이번주·다음주 복사본으로 비교한다.
    for (const shift of [-7 * 1440, 0, 7 * 1440]) {
      const start = window.start + shift;
      const end = window.end + shift;
      if (nowMinute >= start && nowMinute < end && (best === null || end < best)) best = end;
    }
  }
  if (best === null) return null;
  const endMinute = best % 1440;
  if (endMinute === 0) return '24시간 영업';
  const dayOffset = Math.floor(best / 1440) - Math.floor(nowMinute / 1440);
  return dayOffset > 0 ? `내일 ${formatMinute(endMinute)}에 닫아요` : `${formatMinute(endMinute)}에 닫아요`;
}

/**
 * 지금 시각(`now`, 기본 현재)과 영업시간을 비교해 배지 문구를 만든다.
 * `now`는 테스트에서 고정한다.
 */
export function describeOpeningHours(hours: OpeningHours, now: Date = new Date()): OpeningState {
  const offset = Number.isFinite(hours.utc_offset_minutes) ? hours.utc_offset_minutes : 540;
  const shifted = new Date(now.getTime() + offset * 60_000);
  const day = shifted.getUTCDay();
  const minute = shifted.getUTCHours() * 60 + shifted.getUTCMinutes();
  const nowMinute = day * 1440 + minute;

  if (hours.business_status === 'CLOSED_PERMANENTLY') {
    return { kind: 'permanently_closed', label: '폐업한 곳', tone: 'closed', todayRanges: [], openNow: false };
  }
  if (hours.business_status === 'CLOSED_TEMPORARILY') {
    return { kind: 'temporarily_closed', label: '임시 휴무', tone: 'warn', todayRanges: [], openNow: false };
  }

  // 오늘의 특별 영업시간(공휴일)이 있으면 그것을 먼저 쓴다. 없으면 정규 시간표.
  const periods = hours.current_periods?.length ? hours.current_periods : hours.periods;
  if (!periods || periods.length === 0) {
    if (hours.open_now === true) return { kind: 'open', label: '영업 중', tone: 'open', todayRanges: [], openNow: true };
    if (hours.open_now === false) return { kind: 'closed_now', label: '영업 종료', tone: 'closed', todayRanges: [], openNow: false };
    return { kind: 'unknown', label: '', tone: 'closed', todayRanges: [], openNow: null };
  }

  const isOpen = windows(periods).some((window) =>
    [-7 * 1440, 0, 7 * 1440].some((shift) =>
      nowMinute >= window.start + shift && nowMinute < window.end + shift,
    ),
  );
  const ranges = todayRanges(periods, day);

  if (isOpen) {
    const close = closingLabel(periods, nowMinute);
    return {
      kind: 'open',
      label: close ? `영업 중 · ${close}` : '영업 중',
      tone: 'open',
      todayRanges: ranges,
      openNow: true,
    };
  }

  const opensToday = periods.some((period) => period.open_day === day);
  const next = nextOpening(periods, nowMinute);
  if (opensToday && next) {
    return { kind: 'opens_later', label: next.label, tone: 'closed', todayRanges: ranges, openNow: false };
  }
  if (opensToday) {
    return { kind: 'closed_now', label: '영업 종료', tone: 'closed', todayRanges: ranges, openNow: false };
  }
  return {
    kind: 'closed_today',
    label: next && next.label.startsWith('내일') ? `오늘 휴무 · ${next.label}` : '오늘 휴무',
    tone: 'warn',
    todayRanges: ranges,
    openNow: false,
  };
}

/** 요일별 영업시간 표(상세 화면 펼치기). 없으면 빈 배열. */
export function weekdayRows(hours: OpeningHours | null | undefined): { day: string; text: string }[] {
  if (!hours) return [];
  if (hours.weekday_descriptions?.length) {
    // Google `weekdayDescriptions`는 월요일부터 시작한다.
    return hours.weekday_descriptions.map((text, index) => ({ day: DAY_LABELS[(index + 1) % 7] ?? '-', text }));
  }
  if (!hours.periods) return [];
  return DAY_FULL.map((label, day) => {
    const ranges = todayRanges(hours.periods, day);
    return { day: DAY_LABELS[day] ?? label, text: ranges.length ? ranges.join(', ') : '휴무' };
  });
}
