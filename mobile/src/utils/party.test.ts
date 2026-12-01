import test from 'node:test';
import assert from 'node:assert/strict';

import {
  PARTY_THEME_OPTIONS,
  matchLabel,
  normalizePartyCode,
  normalizeReferralCode,
  overlapLabel,
  partyDeepLink,
  partyShareText,
  partySummaryText,
  partyThemeBadge,
  partyThemeEmoji,
  partyTitleError,
  rankBadge,
  rankMedal,
  referralDeepLink,
  referralShareText,
  voteMessage,
} from './party';

/**
 * 파티·추천코드 문구/규칙 회귀 검사.
 * 코드는 손으로 옮겨 적는 경우가 많아 대문자·접두사·공백을 받아 주는지가 핵심이다.
 */

test('normalizePartyCode: 소문자 6자로 맞추고 잘못된 값은 null', () => {
  assert.equal(normalizePartyCode('K7M2Q9'), 'k7m2q9');
  assert.equal(normalizePartyCode(' pn-k7m2q9 '), 'k7m2q9');
  assert.equal(normalizePartyCode('#k7m2q9'), 'k7m2q9');
  assert.equal(normalizePartyCode('k7m2q'), null); // 5자
  assert.equal(normalizePartyCode('k7m2q0'), null); // 0 은 쓰지 않는다
  assert.equal(normalizePartyCode('k7m2ql'), null); // l 도 쓰지 않는다
  assert.equal(normalizePartyCode(''), null);
  assert.equal(normalizePartyCode(null), null);
});

test('normalizeReferralCode: PN-AB3K 형태로 맞춘다', () => {
  assert.equal(normalizeReferralCode('pn-ab3k'), 'PN-AB3K');
  assert.equal(normalizeReferralCode('ab3k'), 'PN-AB3K');
  assert.equal(normalizeReferralCode(' AB3K '), 'PN-AB3K');
  assert.equal(normalizeReferralCode('PN-AB3'), null);
  assert.equal(normalizeReferralCode('PN-AB0K'), null); // 0 제외
  assert.equal(normalizeReferralCode('PN-AB1K'), null); // 1 제외
});

test('딥링크 형식', () => {
  assert.equal(partyDeepLink('K7M2Q9'), 'pinmap://party/k7m2q9');
  assert.equal(referralDeepLink('pn-ab3k'), 'pinmap://join?ref=PN-AB3K');
});

test('partyShareText: 초대 코드와 "땅에 콩" 감성', () => {
  const text = partyShareText({
    title: '이번 주 토요일 성수 모임',
    invite_code: 'k7m2q9',
    meet_date: '2026-12-05 15:00',
    member_count: 3,
  });
  assert.ok(text.includes('이번 주 토요일 성수 모임 · 2026-12-05 15:00'));
  assert.ok(text.includes('초대 코드: k7m2q9 (3명)'));
  assert.ok(text.includes('땅에 콩'));
  assert.ok(!partyShareText({ title: '모임', invite_code: 'k7m2q9' }).includes(' · null'));
});

test('referralShareText: 내 코드와 슬로건', () => {
  const text = referralShareText('PN-AB3K');
  assert.ok(text.includes('둘 다 혜택'));
  assert.ok(text.includes('PN-AB3K'));
  assert.ok(text.includes('땅에 콩'));
});

test('rankBadge·rankMedal: 1~3등만 배지', () => {
  assert.deepEqual([1, 2, 3, 4].map((rank) => rankBadge(rank)), ['1', '2', '3', null]);
  assert.deepEqual([1, 2, 3, 9].map((rank) => rankMedal(rank)), ['🥇', '🥈', '🥉', null]);
});

test('matchLabel: 0~100으로 자른 매칭률 문구', () => {
  assert.equal(matchLabel(73), '우리 취향 73% 일치 🥜');
  assert.equal(matchLabel(0), '우리 취향 0% 일치 🥜');
  assert.equal(matchLabel(140), '우리 취향 100% 일치 🥜');
  assert.equal(matchLabel(Number.NaN), '우리 취향 0% 일치 🥜');
});

test('overlapLabel: 0곳이면 배지를 그리지 않는다', () => {
  assert.equal(overlapLabel(0), null);
  assert.equal(overlapLabel(2), '겹치는 찐맛집 2곳');
});

test('partySummaryText: 상위 3곳과 매칭률, 초대 코드', () => {
  const text = partySummaryText({
    title: '성수 모임',
    invite_code: 'k7m2q9',
    top: [
      { name: '어니언 성수', vote_count: 3, rank: 1 },
      { name: '대림창고', vote_count: 2, rank: 2 },
      { name: '연무장길 국수', vote_count: 1, rank: 3 },
      { name: '네 번째', vote_count: 0, rank: 4 },
    ],
    matchPercent: 67,
  });
  assert.ok(text.startsWith('성수 모임 — 우리가 고른 곳'));
  assert.ok(text.includes('🥇 어니언 성수 · 3표'));
  assert.ok(text.includes('🥉 연무장길 국수 · 1표'));
  assert.ok(!text.includes('네 번째'));
  assert.ok(text.includes('우리 취향 67% 일치 🥜'));
  assert.ok(text.includes('초대 코드: k7m2q9'));
});

test('voteMessage·partyTitleError', () => {
  assert.equal(voteMessage(true), '여기 가고 싶어! ❤️');
  assert.equal(voteMessage(false), '투표를 취소했어요.');
  assert.equal(partyTitleError('  '), '파티 이름을 넣어 주세요');
  assert.equal(partyTitleError('a'.repeat(61)), '파티 이름은 60자까지예요');
  assert.equal(partyTitleError('성수 모임'), null);
});

test('파티 테마 6종: 순서·이모지·자동 이름', () => {
  assert.deepEqual(
    PARTY_THEME_OPTIONS.map((option) => option.value),
    ['데이트', '친구', '가족', '회사', '여행', '기타'],
  );
  assert.deepEqual(
    PARTY_THEME_OPTIONS.map((option) => option.emoji),
    ['💛', '✌️', '🏠', '💼', '✈️', '🥜'],
  );
  assert.equal(PARTY_THEME_OPTIONS.find((option) => option.value === '여행')?.autoName, '여행 파티');
  assert.equal(partyThemeBadge('데이트'), '💛 데이트');
  assert.equal(partyThemeBadge(null), null);
  assert.equal(partyThemeBadge('  '), null);
  assert.equal(partyThemeEmoji('없는테마'), '🥜');
});
