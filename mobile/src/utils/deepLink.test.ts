import test from 'node:test';
import assert from 'node:assert/strict';

import { buildCollectionDeepLink, buildPlaceDeepLink, buildSharePageUrl, parseCollectionDeepLink, parsePlaceDeepLink } from './deepLink';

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
