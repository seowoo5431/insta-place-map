import test from 'node:test';
import assert from 'node:assert/strict';

import {
  openIconFor,
  openSourcePost,
  platformForSource,
  safeSourceUrl,
  SOURCE_OPEN_FAILURE,
  SOURCE_OPEN_LABELS,
  SOURCE_URL_INVALID,
  sourceOpenLabel,
  sourcePostTarget,
  sourceUrlDomain,
  sourceUrlPreview,
  type SourceLinkOpener,
} from './sourceLinks';

const INSTAGRAM = 'https://www.instagram.com/reel/C8xYzAbCdEf/';

test('플랫폼별 버튼 글자', () => {
  assert.equal(sourceOpenLabel(INSTAGRAM, 'instagram'), '인스타그램 게시물 보기');
  assert.equal(sourceOpenLabel('https://youtu.be/abc123', 'youtube'), '유튜브 영상 보기');
  assert.equal(sourceOpenLabel('https://blog.naver.com/a/1', 'naver_blog'), '네이버 블로그 글 보기');
  assert.equal(sourceOpenLabel('https://place.map.kakao.com/123', 'kakao_map'), '카카오맵에서 보기');
  assert.equal(sourceOpenLabel('https://map.naver.com/p/entry/place/1', 'naver_map'), '네이버 지도에서 보기');
  assert.equal(sourceOpenLabel('https://www.tiktok.com/@a/video/1', 'tiktok'), '틱톡 영상 보기');
  assert.equal(sourceOpenLabel('https://example.com/post', 'web'), '원본 링크 열기');
  // 출처 값이 비어도 주소로 판별한다.
  assert.equal(sourceOpenLabel(INSTAGRAM, null), '인스타그램 게시물 보기');
  assert.equal(sourceOpenLabel('https://example.com/post', 'none'), '원본 링크 열기');
  // 모르는 출처 값은 주소를 본다.
  assert.equal(sourceOpenLabel('https://youtu.be/abc123', 'unknown-platform'), '유튜브 영상 보기');
  assert.equal(sourceOpenLabel('https://www.threads.com/@a/post/123', 'threads'), '스레드 게시물 보기');
  assert.equal(SOURCE_OPEN_LABELS.instagram, '인스타그램 게시물 보기');
});

test('플랫폼별 아이콘', () => {
  assert.equal(openIconFor(INSTAGRAM, 'instagram'), 'logo-instagram');
  assert.equal(openIconFor('https://youtu.be/abc123', null), 'logo-youtube');
  assert.equal(openIconFor('https://example.com/post', 'web'), 'globe-outline');
  assert.equal(openIconFor(null, 'instagram'), 'link-outline');
});

test('안전한 스킴만 허용한다', () => {
  assert.equal(safeSourceUrl(INSTAGRAM), INSTAGRAM);
  assert.equal(safeSourceUrl('  http://example.com/a  '), 'http://example.com/a');
  assert.equal(safeSourceUrl('HTTPS://Example.com/A'), 'HTTPS://Example.com/A');

  for (const bad of [
    'javascript:alert(1)',
    'JavaScript:alert(1)',
    ' javascript:alert(1)',
    'data:text/html,<h1>x</h1>',
    'file:///etc/passwd',
    'intent://open#Intent;scheme=https;end',
    'ftp://example.com/a',
    '//example.com/post',
    'www.instagram.com/reel/abc/',
    'https://',
    'https:///path',
    'https://exa mple.com/a',
    'https://example.com/<script>',
    '',
    null,
    undefined,
  ]) {
    assert.equal(safeSourceUrl(bad), null, String(bad));
  }
});

test('주소가 없거나 안전하지 않으면 버튼 글자를 만들지 않는다', () => {
  assert.equal(sourceOpenLabel(null, 'instagram'), null);
  assert.equal(sourceOpenLabel('javascript:alert(1)', 'instagram'), null);
  assert.equal(sourcePostTarget('javascript:alert(1)', 'instagram'), null);
  assert.equal(sourcePostTarget(null, null), null);
  assert.equal(sourcePostTarget('', 'instagram'), null);
});

test('도메인과 미리보기', () => {
  assert.equal(sourceUrlDomain(INSTAGRAM), 'instagram.com');
  assert.equal(sourceUrlDomain('https://m.blog.naver.com/a/1'), 'blog.naver.com');
  assert.equal(sourceUrlDomain('https://place.map.kakao.com/123'), 'place.map.kakao.com');
  assert.equal(sourceUrlDomain('javascript:alert(1)'), null);

  assert.equal(sourceUrlPreview(INSTAGRAM), 'instagram.com/reel/C8xYzAbCdEf');
  assert.equal(sourceUrlPreview('https://www.instagram.com/reel/abc/'), 'instagram.com/reel/abc');
  const long = sourceUrlPreview(`https://example.com/${'a'.repeat(120)}`, 20);
  assert.ok(long);
  assert.equal(long.length, 20);
  assert.ok(long.endsWith('…'));
});

test('sourcePostTarget: 카드에 필요한 값을 한 번에 만든다', () => {
  const target = sourcePostTarget(INSTAGRAM, 'instagram');
  assert.ok(target);
  assert.equal(target.url, INSTAGRAM);
  assert.equal(target.platform, 'instagram');
  assert.equal(target.label, '인스타그램 게시물 보기');
  assert.equal(target.icon, 'logo-instagram');
  assert.equal(target.domain, 'instagram.com');
  assert.ok(target.preview.startsWith('instagram.com/reel/'));
});

test('openSourcePost: 성공하면 연 주소를 돌려준다', async () => {
  const opened: string[] = [];
  const opener: SourceLinkOpener = {
    openURL: async (url) => {
      opened.push(url);
      return true;
    },
  };
  const result = await openSourcePost(INSTAGRAM, opener);
  assert.deepEqual(result, { ok: true, url: INSTAGRAM });
  assert.deepEqual(opened, [INSTAGRAM]);
});

test('openSourcePost: 실패해도 던지지 않고 안내 문구를 준다', async () => {
  const opener: SourceLinkOpener = {
    openURL: async () => {
      throw new Error('no handler');
    },
  };
  const result = await openSourcePost(INSTAGRAM, opener);
  assert.equal(result.ok, false);
  assert.equal(result.ok === false ? result.message : '', SOURCE_OPEN_FAILURE);
});

test('openSourcePost: 안전하지 않은 주소는 열지 않는다', async () => {
  let calls = 0;
  const opener: SourceLinkOpener = {
    openURL: async () => {
      calls += 1;
      return true;
    },
  };
  const result = await openSourcePost('javascript:alert(1)', opener);
  assert.equal(result.ok, false);
  assert.equal(result.ok === false ? result.message : '', SOURCE_URL_INVALID);
  assert.equal(calls, 0);
});

test('platformForSource: 값이 없으면 주소로 판별한다', () => {
  assert.equal(platformForSource(null, 'https://youtu.be/abc123'), 'youtube');
  assert.equal(platformForSource('none', 'https://www.tiktok.com/@a/video/1'), 'tiktok');
  assert.equal(platformForSource('naver_map', 'https://blog.naver.com/a/1'), 'naver_map');
  assert.equal(platformForSource('nope', 'https://example.com/a'), 'web');
});
