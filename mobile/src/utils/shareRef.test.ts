import assert from 'node:assert/strict';
import test from 'node:test';

import { shareUrlWithRef, textWithShareRef } from '../utils/shareRef';
import { partyInviteLink, partyInviteText } from '../utils/partySimple';

test('shareUrlWithRef: 서버가 준 ref 주소를 먼저 쓴다', () => {
  assert.equal(
    shareUrlWithRef({ share_url: 'https://x/m/ab', share_url_ref: 'https://x/m/ab?ref=m-ab' }),
    'https://x/m/ab?ref=m-ab',
  );
});

test('shareUrlWithRef: 옛 서버(필드 없음)면 기존 주소 그대로', () => {
  assert.equal(shareUrlWithRef({ share_url: 'https://x/p/ab' }), 'https://x/p/ab');
  assert.equal(shareUrlWithRef({ share_url_ref: '  ', share_url: 'https://x/f/cd' }), 'https://x/f/cd');
  assert.equal(shareUrlWithRef({}), '');
});

test('textWithShareRef: 서버 문구의 주소만 ref 주소로 바꾼다', () => {
  const share = {
    share_url: 'https://x/f/code8',
    share_url_ref: 'https://x/f/code8?ref=f-code8',
  };
  const text = '☕카페 폴더 같이 담자\nhttps://x/f/code8\n초대 코드 code8';
  assert.equal(
    textWithShareRef(text, share),
    '☕카페 폴더 같이 담자\nhttps://x/f/code8?ref=f-code8\n초대 코드 code8',
  );
  // 바꿀 것이 없으면 원문 그대로.
  assert.equal(textWithShareRef('문구', { share_url: 'https://x/f/code8' }), '문구');
});

test('partyInviteText: ref가 붙은 초대 링크를 쓴다', () => {
  const party = {
    title: '금요일',
    invite_code: 'k7m2q9',
    deep_link: 'pinmap://party/k7m2q9',
    share_url: 'https://x/party/k7m2q9',
    share_url_ref: 'https://x/party/k7m2q9?ref=party-k7m2q9',
    share_text: '금요일 같이 고르자!\nhttps://x/party/k7m2q9',
  };
  assert.equal(partyInviteLink(party), 'https://x/party/k7m2q9?ref=party-k7m2q9');
  assert.match(partyInviteText(party), /https:\/\/x\/party\/k7m2q9\?ref=party-k7m2q9/);
  // 서버 문구가 없으면 앱이 만든 문구에도 ref 주소가 들어간다.
  assert.match(partyInviteText({ ...party, share_text: null }), /ref=party-k7m2q9/);
});
