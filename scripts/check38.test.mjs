// 실행: node --test scripts/check38.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { check } from './check38.mjs';

const url = id => `https://www.instagram.com/reel/Test${id}/`;
const rows = (start, kinds) => kinds.map((kind, i) => ({
  kind, url: url(start + i), source: 'https://example.org/recipe',
  places: kind === 'nonplace' ? [] : [
    { name: '가게 A', address: '서울' },
    ...(kind === 'multi' ? [{ name: '가게 B', address: '부산' }] : [])
  ],
  reason: kind === 'nonplace' ? '레시피' : ''
}));
const fixture = {
  previous14: Array.from({ length: 14 }, (_, i) => url(i)),
  original30: rows(14, [...Array(28).fill('single'), 'overseas', 'overseas']),
  extra8: rows(44, [...Array(3).fill('multi'), ...Array(5).fill('nonplace')])
};
fixture.original30[27].addressAlias='테스트동 1';
for(const [index,n] of [[28,3],[29,5]]){
  fixture.original30[index].scope='overseas-safety';
  fixture.original30[index].places=Array.from({length:n},(_,i)=>({
    name:'테스트'+i,address:index===28?'도쿄'+i:null,addressStatus:'unconfirmed'
  }));
}

test('기존 14건과 겹치지 않는 30+8건', () => check(fixture));
for (const [title, change, reason] of [
  ['보완 1건 누락', d => d.extra8.pop(), /extra8 수량/],
  ['이전 링크의 경로와 추적값 변경', d => {
    d.extra8[2].url = 'https://instagram.com/p/Test0/?igsh=abc';
  }, /중복 게시물/],
  ['본 세트와 보완 세트 중복', d => { d.original30[1].url = url(44); }, /중복 게시물/],
  ['유사 도메인', d => { d.extra8[0].url = 'https://instagram.com.example.org/p/Test44'; }, /고유 링크/],
  ['주소 누락', d => { d.extra8[0].places[0].address = ' '; }, /상호·주소/],
  ['단일 장소 누락', d => d.original30[26].places.pop(), /original30#27 장소 수/],
  ['지번 누락',d=>delete d.original30[27].addressAlias,/지번 확인/],
  ['도로명과 지번을 다른 장소로 오인',d=>d.original30[27].places.push({name:'A',address:'B'}),/장소 수/],
  ['다중 장소 누락',d=>d.extra8[0].places.pop(),/장소 수/],
  ['해외 주소가 미확인인 이유 누락',d=>delete d.original30[29].places[0].addressStatus,/상호·주소/],
  ['해외 장소 수 부족',d=>d.original30[29].places.pop(),/해외 안전 표본/],
  ['해외 장소명 중복',d=>d.original30[28].places[1].name='테스트0',/동일 장소/],
  ['공백만 다른 동일 장소', d => {
    d.extra8[0].places[1] = { name: '가게A', address: '서 울' };
  }, /동일 장소 반복/],
  ['비장소 근거 누락', d => { d.extra8[3].reason = ' '; }, /비장소 근거/],
  ['출처 누락', d => { d.original30[0].source = ''; }, /출처 URL/],
  ['해외를 국내 단일로 분류', d => { d.original30[29].kind = 'single'; }, /표본 구성/],
  ['다중을 비장소로 대체', d => { d.extra8[0] = rows(44, ['nonplace'])[0]; }, /표본 구성/]
]) {
  test(title, () => {
    const sample = structuredClone(fixture);
    change(sample);
    assert.throws(() => check(sample), reason);
  });
}

test('여러 행의 누락과 수량 오류를 원문 노출 없이 함께 보고', () => {
  const d = structuredClone(fixture);
  d.original30[26].places.pop();
  d.original30[28].source = 'private-value';
  d.extra8.pop();
  assert.throws(() => check(d), {
    message: 'original30#27 장소 수 확인\noriginal30#29 출처 URL 확인\nextra8 수량 확인'
  });
});

test('배열 누락과 빈 행도 함께 보고', () => {
  const d = structuredClone(fixture);
  delete d.previous14;
  d.extra8[4] = null;
  assert.throws(() => check(d), /previous14 수량 확인\nextra8#5 출처 URL 확인/);
});
