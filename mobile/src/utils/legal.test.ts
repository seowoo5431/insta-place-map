import test from 'node:test';
import assert from 'node:assert/strict';

import { LEGAL_LABELS, LEGAL_PATHS, legalUrl } from './legal';

test('legalUrl: API 주소 뒤에 정책 페이지 경로를 붙인다', () => {
  assert.equal(legalUrl('privacy', 'https://api.example.com'), 'https://api.example.com/privacy');
  assert.equal(legalUrl('terms', 'https://api.example.com'), 'https://api.example.com/terms');
  assert.equal(legalUrl('support', 'https://api.example.com'), 'https://api.example.com/support');
});

test('legalUrl: 끝 슬래시·앞뒤 공백을 정리한다', () => {
  assert.equal(legalUrl('privacy', ' https://api.example.com/// '), 'https://api.example.com/privacy');
  assert.equal(legalUrl('terms', ''), '/terms');
});

test('정책 페이지 목록은 서버 라우트(/privacy·/terms·/support)와 같다', () => {
  assert.deepEqual(LEGAL_PATHS, { privacy: '/privacy', terms: '/terms', support: '/support' });
  assert.deepEqual(Object.keys(LEGAL_LABELS).sort(), ['privacy', 'support', 'terms']);
  for (const label of Object.values(LEGAL_LABELS)) {
    assert.ok(label.length > 0);
  }
});
