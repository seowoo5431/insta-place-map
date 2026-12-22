import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CAPTION_EXAMPLE,
  checkLinkInput,
  classifyClipboardText,
  clipboardPlacementMessage,
  SUPPORTED_SOURCES,
} from './linkInput';

test('checkLinkInput: 지원하는 링크 5종은 그대로 통과한다', () => {
  const cases = [
    'https://www.instagram.com/reel/C8xYzAbC12/?igsh=abc',
    'https://youtube.com/shorts/dQw4w9WgXcQ?feature=share',
    'https://blog.naver.com/hello/223456789012',
    'https://place.map.kakao.com/12345678',
    'https://map.naver.com/p/entry/place/9876543',
    'kakaomap://place/12345678',
  ];
  for (const value of cases) {
    const result = checkLinkInput(value);
    assert.notEqual(result.status, 'error', `${value} → ${result.message}`);
    assert.ok(result.normalized, `${value} 정규화 주소`);
  }
  assert.equal(checkLinkInput('https://place.map.kakao.com/1').platform, 'kakao_map');
  assert.equal(checkLinkInput('https://map.naver.com/p/entry/place/9').platform, 'naver_map');
  assert.equal(checkLinkInput('https://blog.naver.com/a/123').platform, 'naver_blog');
});

test('checkLinkInput: 빈 값은 조용히 empty', () => {
  const result = checkLinkInput('   ');
  assert.equal(result.status, 'empty');
  assert.equal(result.message, null);
  assert.equal(result.normalized, null);
});

test('checkLinkInput: 문장을 링크 칸에 넣으면 문제와 해결 방법을 함께 알려 준다', () => {
  const result = checkLinkInput('오늘 성수동 카페 다녀왔어요 진짜 맛집');
  assert.equal(result.status, 'error');
  assert.match(result.message ?? '', /링크가 아니라/);
  assert.match(result.solution ?? '', /캡션/);
});

test('checkLinkInput: 열 수 없는 스킴은 이유와 대안을 알려 준다', () => {
  for (const value of ['javascript:alert(1)', 'ftp://example.com/file', 'mailto:hi@example.com']) {
    const result = checkLinkInput(value);
    assert.equal(result.status, 'error', value);
    assert.match(result.solution ?? '', /http/);
  }
});

test('checkLinkInput: 주소 모양이 아니면 형식 오류', () => {
  const result = checkLinkInput('asdf');
  assert.equal(result.status, 'error');
  assert.match(result.message ?? '', /주소 형식/);
  assert.ok((result.solution ?? '').includes('https://'));
});

test('checkLinkInput: 스킴 없이 붙여넣은 주소는 https 를 붙인다고 알려 준다', () => {
  const result = checkLinkInput('instagram.com/reel/C8xYzAbC12');
  assert.equal(result.status, 'info');
  assert.equal(result.normalized, 'https://www.instagram.com/reel/C8xYzAbC12/');
  assert.match(result.message ?? '', /https/);
});

test('checkLinkInput: 캡션을 통째로 붙여넣으면 링크만 골라 쓴다', () => {
  const result = checkLinkInput('성수동 어니언 성수 📍 팡도르 맛집\nhttps://www.instagram.com/p/C8xYzAbC12/?igsh=x');
  assert.equal(result.status, 'info');
  assert.equal(result.normalized, 'https://www.instagram.com/p/C8xYzAbC12/');
  assert.match(result.solution ?? '', /캡션/);
});

test('checkLinkInput: 지원 목록 밖 링크는 막지 않고 일반 웹으로 읽는다고 알려 준다', () => {
  const result = checkLinkInput('https://example.com/place/1');
  assert.equal(result.status, 'info');
  assert.equal(result.platform, 'web');
  assert.match(result.message ?? '', /일반 웹/);
});

test('classifyClipboardText: 클립보드 내용을 링크/캡션 칸으로 나눈다', () => {
  const linkOnly = classifyClipboardText('https://www.instagram.com/reel/ABC123/');
  assert.equal(linkOnly.target, 'url');
  assert.equal(linkOnly.url, 'https://www.instagram.com/reel/ABC123/');

  const both = classifyClipboardText('📍성수동 어니언 성수\nhttps://www.instagram.com/reel/ABC123/');
  assert.equal(both.target, 'both');
  assert.equal(both.url, 'https://www.instagram.com/reel/ABC123/');
  assert.match(both.caption, /어니언 성수/);
  assert.equal(both.caption.includes('http'), false);

  const textOnly = classifyClipboardText('성수동 어니언 성수');
  assert.equal(textOnly.target, 'text');

  assert.equal(classifyClipboardText('   ').target, 'none');
});

test('clipboardPlacementMessage: 붙여넣은 위치를 글로 알려 준다', () => {
  assert.match(clipboardPlacementMessage({ target: 'url', url: 'x', caption: '' }), /링크 칸/);
  assert.match(clipboardPlacementMessage({ target: 'both', url: 'x', caption: 'y' }), /캡션 칸/);
  assert.match(clipboardPlacementMessage({ target: 'text', url: '', caption: 'y' }), /링크가 없어/);
  assert.equal(clipboardPlacementMessage({ target: 'none', url: '', caption: '' }), '');
});

test('지원 링크 안내: 인스타·유튜브·네이버 블로그·카카오/네이버 지도를 모두 보여 준다', () => {
  const platforms = SUPPORTED_SOURCES.map((source) => source.platform);
  for (const platform of ['instagram', 'youtube', 'naver_blog', 'kakao_map', 'naver_map'] as const) {
    assert.ok(platforms.includes(platform), platform);
  }
  assert.ok(SUPPORTED_SOURCES.every((source) => source.example.includes('…')));
  assert.equal(/📍/.test(CAPTION_EXAMPLE), false, '예시 문구에 이모지가 남아 있다');
});
