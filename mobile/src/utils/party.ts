/**
 * 파티(모임)·추천코드 화면의 문구와 규칙 (순수 함수).
 *
 * 서버(`app/db.py`)와 같은 문자 집합을 쓴다: 초대 코드 6자·추천코드 `PN-` + 4자,
 * 둘 다 0·o·1·l·i 처럼 헷갈리는 글자를 뺀다. 손으로 옮겨 적어도 대문자·공백·접두사를
 * 받아 주고, 화면에는 항상 소문자 초대 코드 / 대문자 추천코드로 보여 준다.
 */

/** 서버 `PARTY_CODE_ALPHABET`(31자)와 같다. */
export const PARTY_CODE_ALPHABET = '23456789abcdefghjkmnpqrstuvwxyz';
export const PARTY_CODE_LENGTH = 6;
/** 서버 `REFERRAL_ALPHABET`(31자, 대문자). */
export const REFERRAL_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const REFERRAL_LENGTH = 4;
export const REFERRAL_PREFIX = 'PN-';

/** 초대 코드를 소문자 6자로 맞춘다. `PN-`, `#`, 공백, 대문자도 받는다. */
export function normalizePartyCode(raw: string | null | undefined): string | null {
  const text = (raw ?? '').trim().toLowerCase().replace(/^pn-/, '').replace(/^#/, '').replace(/\s+/g, '');
  if (text.length !== PARTY_CODE_LENGTH) return null;
  for (const ch of text) {
    if (!PARTY_CODE_ALPHABET.includes(ch)) return null;
  }
  return text;
}

/** 추천코드를 `PN-AB3K` 로 맞춘다. `pn-ab3k`, `ab3k` 도 받는다. */
export function normalizeReferralCode(raw: string | null | undefined): string | null {
  let text = (raw ?? '').trim().toUpperCase().replace(/\s+/g, '');
  if (text.startsWith(REFERRAL_PREFIX)) text = text.slice(REFERRAL_PREFIX.length);
  if (text.length !== REFERRAL_LENGTH) return null;
  for (const ch of text) {
    if (!REFERRAL_ALPHABET.includes(ch)) return null;
  }
  return `${REFERRAL_PREFIX}${text}`;
}

/** 앱 안에서 파티를 열 때 쓰는 딥링크. */
export function partyDeepLink(code: string): string {
  return `pinmap://party/${code.trim().toLowerCase()}`;
}

/** 추천코드 딥링크(초대 링크). */
export function referralDeepLink(code: string): string {
  return `pinmap://join?ref=${encodeURIComponent(code.trim().toUpperCase())}`;
}

export interface PartyShareInput {
  title: string;
  invite_code: string;
  meet_date?: string | null;
  member_count?: number | null;
}

/** 카톡·문자로 붙일 파티 초대 문구. "땅에 콩 찍기" 감성을 한 줄 넣는다. */
export function partyShareText(party: PartyShareInput): string {
  const head = party.meet_date ? `${party.title} · ${party.meet_date}` : party.title;
  const people = party.member_count ? ` (${party.member_count}명)` : '';
  return [
    head,
    `초대 코드: ${party.invite_code}${people}`,
    '같이 갈 땅에 콩 찍자! 🥜 땅콩 앱에 코드를 넣으면 같이 핀 올리고 투표할 수 있어요.',
  ].join('\n');
}

/** 추천코드 공유 문구. 서버 `REFERRAL_SHARE_TEXT`와 같은 톤. */
export function referralShareText(code: string): string {
  return `내 코드 넣고 땅콩 시작하면 둘 다 혜택!\n추천코드: ${code}\n원하는 땅에 콩 찍고 나만의 지도를 완성해 봐요 🥜`;
}

/** 1·2·3등 배지. 4등부터는 null(숫자만). */
export function rankBadge(rank: number): string | null {
  if (rank === 1) return '1';
  if (rank === 2) return '2';
  if (rank === 3) return '3';
  return null;
}

/** 1·2·3등 이모지 배지(공유 카드용). */
export function rankMedal(rank: number): string | null {
  if (rank === 1) return '🥇';
  if (rank === 2) return '🥈';
  if (rank === 3) return '🥉';
  return null;
}

/** `우리 취향 73% 일치 🥜` — 매칭률 문구. 0~100으로 자른다. */
export function matchLabel(percent: number | null | undefined): string {
  const raw = Number(percent);
  const value = Number.isFinite(raw) ? Math.min(100, Math.max(0, Math.round(raw))) : 0;
  return `우리 취향 ${value}% 일치 🥜`;
}

/** 겹치는 곳 배지 문구. 0곳이면 null. */
export function overlapLabel(count: number | null | undefined): string | null {
  const value = Number(count);
  if (!Number.isFinite(value) || value <= 0) return null;
  return `겹치는 찐맛집 ${Math.round(value)}곳`;
}

/** 공유용 요약 카드 한 덩이(카톡에 붙일 글). 상위 3곳 + 매칭률. */
export function partySummaryText(input: {
  title: string;
  invite_code: string;
  top: { name: string; vote_count: number; rank: number }[];
  matchPercent?: number | null;
}): string {
  const lines = [`${input.title} — 우리가 고른 곳`];
  input.top.slice(0, 3).forEach((item) => {
    const medal = rankMedal(item.rank) ?? `${item.rank}.`;
    lines.push(`${medal} ${item.name} · ${item.vote_count}표`);
  });
  if (typeof input.matchPercent === 'number') lines.push(matchLabel(input.matchPercent));
  lines.push(`초대 코드: ${input.invite_code} · 땅콩에서 같이 골라요`);
  return lines.join('\n');
}

/** 투표 토글 뒤 보여 줄 한 줄. */
export function voteMessage(voted: boolean): string {
  return voted ? '여기 가고 싶어! ❤️' : '투표를 취소했어요.';
}

/** 파티 만들기 입력 검증. 문제가 있으면 화면에 보여 줄 문장, 없으면 null. */
export function partyTitleError(title: string): string | null {
  const value = title.trim();
  if (!value) return '파티 이름을 넣어 주세요';
  if (value.length > 60) return '파티 이름은 60자까지예요';
  return null;
}

// --------------------------------------------------------------------------- //
// 파티 테마 6종 — 테마 칩 한 번이면 파티가 만들어진다(서버 `PARTY_THEMES`와 같은 순서·값).
// 사용자가 말한 '커플'은 데이트에, '우정'은 친구에 합쳐 겹치지 않게 했고, '회사'는
// 회사·동아리·모임을 포괄한다.
// --------------------------------------------------------------------------- //
export const PARTY_THEMES = ['데이트', '친구', '가족', '회사', '여행', '기타'] as const;
export type PartyTheme = (typeof PARTY_THEMES)[number];

export interface PartyThemeOption {
  value: PartyTheme;
  emoji: string;
  /** 자동으로 붙는 이름(서버가 같은 규칙으로 채운다). */
  autoName: string;
}

export const PARTY_THEME_OPTIONS: PartyThemeOption[] = [
  { value: '데이트', emoji: '💛', autoName: '데이트 파티' },
  { value: '친구', emoji: '✌️', autoName: '친구 파티' },
  { value: '가족', emoji: '🏠', autoName: '가족 파티' },
  { value: '회사', emoji: '💼', autoName: '회사 파티' },
  { value: '여행', emoji: '✈️', autoName: '여행 파티' },
  { value: '기타', emoji: '🥜', autoName: '' },
];

/** 테마 이모지(모르는 값이면 땅콩). */
export function partyThemeEmoji(theme: string | null | undefined): string {
  return PARTY_THEME_OPTIONS.find((option) => option.value === theme)?.emoji ?? '🥜';
}

/** 테마 배지 글자(없으면 null). */
export function partyThemeBadge(theme: string | null | undefined): string | null {
  const text = (theme ?? '').trim();
  return text ? `${partyThemeEmoji(text)} ${text}` : null;
}

// --------------------------------------------------------------------------- //
// 파티 상세의 세 탭(후보·추억·동선)과 목록 묶음 — 화면에서 계산하지 않고 여기서 시험한다.
// --------------------------------------------------------------------------- //
export type PartyDetailTab = 'candidates' | 'memories' | 'route';

/** iOS 세그먼트 컨트롤 문구: `후보 (3)` · `추억 (6)` · `동선`. */
export function partyTabLabels(counts: { candidates: number; photos: number }): {
  key: PartyDetailTab;
  label: string;
}[] {
  const candidates = Number.isFinite(counts.candidates) ? Math.max(0, Math.round(counts.candidates)) : 0;
  const photos = Number.isFinite(counts.photos) ? Math.max(0, Math.round(counts.photos)) : 0;
  return [
    { key: 'candidates', label: `후보 (${candidates})` },
    { key: 'memories', label: `추억 (${photos})` },
    { key: 'route', label: '동선' },
  ];
}

/**
 * 취향 매칭을 한 줄로: `우리 취향 73% 일치 🥜 · 겹치는 찐맛집 2곳`.
 * 겹치는 곳이 없으면 뒤쪽은 생략한다(거대한 카드 대신 슬림 바 하나).
 */
export function matchBarText(percent: number | null | undefined, overlapCount: number | null | undefined): string {
  const overlap = overlapLabel(overlapCount);
  return overlap ? `${matchLabel(percent)} · ${overlap}` : matchLabel(percent);
}

/**
 * 내 파티 목록을 `예정` / `지난 파티`로 나눈다.
 * 만나는 날(기간이면 끝나는 날)이 오늘보다 앞서면 지난 파티, 날짜가 없으면 예정으로 둔다.
 */
export function splitPartyRows<T extends { meet_date?: string | null; end_date?: string | null }>(
  rows: T[],
  today: string,
): { upcoming: T[]; past: T[] } {
  const upcoming: T[] = [];
  const past: T[] = [];
  for (const row of rows) {
    const lastDay = (row.end_date ?? row.meet_date ?? '').slice(0, 10);
    if (lastDay && lastDay < today) past.push(row);
    else upcoming.push(row);
  }
  return { upcoming, past };
}

/**
 * `코드 입력` 한 칸이 받는 두 가지: 6자 초대 코드와 `PN-` 친구 추천코드.
 * 초대 코드를 먼저 본다(둘은 길이·문자 집합이 달라 겹치지 않는다).
 */
export type CodeInput = { kind: 'party'; code: string } | { kind: 'referral'; code: string };

export function parseCodeInput(raw: string | null | undefined): CodeInput | null {
  const party = normalizePartyCode(raw);
  if (party) return { kind: 'party', code: party };
  const referral = normalizeReferralCode(raw);
  if (referral) return { kind: 'referral', code: referral };
  return null;
}

// --------------------------------------------------------------------------- //
// 실시간 갱신(#23) — 열려 있는 동안 30초마다 비교할 값과 안내 문구
// --------------------------------------------------------------------------- //
export interface PartyWatchItem {
  id: string;
  vote_count: number;
  added_by_name?: string | null;
}

export interface PartyWatchState {
  revision?: string | null;
  items: PartyWatchItem[];
  memberCount: number;
}

export function partyWatchState(detail: {
  revision?: string | null;
  items: { id: string; vote_count: number; added_by_name?: string | null }[];
  members: unknown[];
} | null | undefined): PartyWatchState | null {
  if (!detail) return null;
  return {
    revision: detail.revision ?? null,
    items: detail.items.map((item) => ({ id: item.id, vote_count: item.vote_count, added_by_name: item.added_by_name })),
    memberCount: detail.members.length,
  };
}

/** 이전 화면과 지금 값이 달라졌으면 한 줄 안내. 달라진 게 없으면 null. */
export function partyChangeNotice(prev: PartyWatchState | null, next: PartyWatchState | null): string | null {
  if (!prev || !next) return null;
  const known = new Set(prev.items.map((item) => item.id));
  const added = next.items.filter((item) => !known.has(item.id));
  if (added.length) {
    const who = added[0]?.added_by_name?.trim() || '친구';
    return added.length === 1 ? `${who}가 1곳 추가했어요` : `${who} 외 ${added.length}곳이 추가됐어요`;
  }
  if (next.memberCount > prev.memberCount) return `새 멤버가 들어왔어요 (${next.memberCount}명)`;
  const prevVotes = prev.items.reduce((sum, item) => sum + item.vote_count, 0);
  const nextVotes = next.items.reduce((sum, item) => sum + item.vote_count, 0);
  if (nextVotes !== prevVotes) return '투표 결과가 바뀌었어요';
  if (prev.revision !== next.revision) return '파티 정보가 바뀌었어요';
  return null;
}

/** 실시간 확인 주기(ms). 열려 있는 동안만 돈다. */
export const PARTY_POLL_INTERVAL_MS = 30_000;
