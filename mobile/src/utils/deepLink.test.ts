import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildCollectionDeepLink,
  buildFolderDeepLink,
  buildPlaceDeepLink,
  buildSharePageUrl,
  parseCollectionDeepLink,
  parseFolderDeepLink,
  parseInviteDeepLink,
  parsePartyDeepLink,
  parsePlaceDeepLink,
  parseReferralDeepLink,
  parseSharedPlaceDeepLink,
  buildSharedPlaceDeepLink,
} from './deepLink';

test('parseCollectionDeepLink: pinmap://m/{slug}', () => {
  assert.deepEqual(parseCollectionDeepLink('pinmap://m/abcd2345'), { slug: 'abcd2345' });
  assert.deepEqual(parseCollectionDeepLink('pinmap:///m/abcd2345'), { slug: 'abcd2345' });
  assert.deepEqual(parseCollectionDeepLink('  PINMAP://M/ABCD2345  '), { slug: 'abcd2345' });
  assert.deepEqual(parseCollectionDeepLink('pinmap://m/abcd2345?from=kakao#top'), { slug: 'abcd2345' });
});

test('parseCollectionDeepLink: 웹 공유 링크도 같은 코스를 연다', () => {
  assert.deepEqual(parseCollectionDeepLink('https://pinmap.app/m/abcd2345'), { slug: 'abcd2345' });
  assert.deepEqual(parseCollectionDeepLink('http://127.0.0.1:8000/m/abcd2345?utm_source=kakao'), {
    slug: 'abcd2345',
  });
});

test('parseCollectionDeepLink: 다른 링크·잘못된 코드는 null', () => {
  assert.equal(parseCollectionDeepLink(null), null);
  assert.equal(parseCollectionDeepLink(''), null);
  assert.equal(parseCollectionDeepLink('pinmap://share?url=https%3A%2F%2Finstagram.com%2Fp%2Fabc'), null);
  assert.equal(parseCollectionDeepLink('https://www.instagram.com/p/ABC/'), null);
  assert.equal(parseCollectionDeepLink('pinmap://m/'), null);
  // 헷갈리는 글자(0·o·1·l·i)가 섞인 코드는 서버에 그런 코드가 없다.
  assert.equal(parseCollectionDeepLink('pinmap://m/ab0d2345'), null);
  assert.equal(parseCollectionDeepLink('pinmap://m/ab'), null);
});

test('buildCollectionDeepLink · buildSharePageUrl', () => {
  assert.equal(buildCollectionDeepLink('abcd2345'), 'pinmap://m/abcd2345');
  assert.equal(buildSharePageUrl('abcd2345', 'https://pinmap.app/'), 'https://pinmap.app/m/abcd2345');
  assert.equal(buildSharePageUrl('abcd2345'), '/m/abcd2345');
});

test('장소 딥링크(issue #12): 알림을 누르면 그 장소 상세로', () => {
  assert.equal(buildPlaceDeepLink('pl_ab12cd34'), 'pinmap://p/pl_ab12cd34');
  assert.deepEqual(parsePlaceDeepLink('pinmap://p/pl_ab12cd34'), { placeId: 'pl_ab12cd34' });
  assert.deepEqual(parsePlaceDeepLink('PINMAP:///P/pl_ab12cd34?from=push'), { placeId: 'pl_ab12cd34' });

  // 코스 링크·공유 링크와 섮이지 않는다.
  assert.equal(parsePlaceDeepLink('pinmap://m/abcd2345'), null);
  assert.equal(parsePlaceDeepLink('pinmap://share?url=x'), null);
  assert.equal(parsePlaceDeepLink('https://pinmap.app/p/pl_ab12cd34'), null);
  assert.equal(parsePlaceDeepLink(null), null);
  assert.equal(parsePlaceDeepLink('pinmap://p/'), null);
  assert.equal(parsePlaceDeepLink('pinmap://p/pl/extra'), null);
});


// --------------------------------------------------------------------------- //
// 파티·추천코드 초대 링크
// --------------------------------------------------------------------------- //
test('parsePartyDeepLink: 앱 스킴·웹 주소 모두 파티 코드로', () => {
  assert.deepEqual(parsePartyDeepLink('pinmap://party/K7M2Q9'), { code: 'k7m2q9' });
  assert.deepEqual(parsePartyDeepLink('pinmap:///party/k7m2q9?from=kakao'), { code: 'k7m2q9' });
  assert.deepEqual(parsePartyDeepLink('https://pinmap-api.onrender.com/party/k7m2q9'), { code: 'k7m2q9' });
  assert.equal(parsePartyDeepLink('pinmap://party/k7m2q'), null);
  assert.equal(parsePartyDeepLink('pinmap://m/abcd2345'), null);
  assert.equal(parsePartyDeepLink(null), null);
});

test('parseReferralDeepLink: ref 쿼리를 PN-XXXX 로 맞춘다', () => {
  assert.deepEqual(parseReferralDeepLink('pinmap://join?ref=pn-ab3k'), { code: 'PN-AB3K' });
  assert.deepEqual(parseReferralDeepLink('https://pinmap-api.onrender.com/join?from=kakao&ref=ab3k'), {
    code: 'PN-AB3K',
  });
  assert.equal(parseReferralDeepLink('pinmap://join?ref=zz'), null);
  assert.equal(parseReferralDeepLink('pinmap://party/k7m2q9'), null);
});

test('parseInviteDeepLink: 한 링크에서 파티+추천코드를 함께', () => {
  assert.deepEqual(parseInviteDeepLink('pinmap://party/k7m2q9?ref=PN-AB3K'), {
    party: { code: 'k7m2q9' },
    referral: { code: 'PN-AB3K' },
  });
  assert.deepEqual(parseInviteDeepLink('pinmap://join?ref=PN-AB3K'), {
    party: null,
    referral: { code: 'PN-AB3K' },
  });
  assert.equal(parseInviteDeepLink('pinmap://m/abcd2345?ref=bad'), null);
});


test('폴더 딥링크: 앱과 웹 주소에서 8자 코드를 읽는다', () => {
  assert.equal(buildFolderDeepLink(' ABCD2345 '), 'pinmap://f/abcd2345');
  assert.deepEqual(parseFolderDeepLink('PINMAP://F/ABCD2345?from=kakao'), { code: 'abcd2345' });
  assert.deepEqual(parseFolderDeepLink('https://pinmap-api.onrender.com/f/ABCD2345/#top'), { code: 'abcd2345' });
  for (const invalid of [
    'pinmap://f/abcd234', 'pinmap://f/abcd23456', 'https://example.com/f/ABCD2345/extra',
    'pinmap://m/abcd2345', 'https://example.com/f/oooo2345', null,
  ]) {
    assert.equal(parseFolderDeepLink(invalid), null);
  }
});

test('공유된 장소 하나(pinmap://p/{slug})도 앱에서 연다 — 알림의 장소 id와 섞이지 않는다', () => {
  // 서버가 /p/{slug} 페이지에서 내보내는 링크(3단계 #20).
  assert.deepEqual(parseSharedPlaceDeepLink('pinmap://p/abcd2345'), { slug: 'abcd2345' });
  assert.deepEqual(parseSharedPlaceDeepLink('pinmap:///P/ABCD2345?from=kakao#top'), { slug: 'abcd2345' });
  assert.deepEqual(parseSharedPlaceDeepLink('https://pinmap-api.onrender.com/p/abcd2345'), { slug: 'abcd2345' });
  assert.equal(buildSharedPlaceDeepLink(' ABCD2345 '), 'pinmap://p/abcd2345');

  // 알림용 장소 id(pl_...)는 slug가 아니므로 여기서 잡히지 않는다(알림 경로가 그대로 처리).
  assert.equal(parseSharedPlaceDeepLink('pinmap://p/pl_ab12cd34'), null);
  assert.equal(parseSharedPlaceDeepLink('pinmap://p/ab0d2345'), null);
  assert.equal(parseSharedPlaceDeepLink('pinmap://m/abcd2345'), null);
  assert.equal(parseSharedPlaceDeepLink(null), null);
});
