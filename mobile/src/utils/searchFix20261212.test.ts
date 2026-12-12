import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { normalizeSearchText } from './placeSearch';

/**
 * 2026-12-12 '레시피제과 검색했는데 아무것도 안 뜸' 회귀 검사.
 *
 * 실서버 재현: 같은 글자인데 자모가 분리된(NFD) 검색어를 보내면 카카오 키워드 검색이
 * 0건을 주고, 폴백(네이버·Nominatim)도 키 인증에 실패해 결과가 비어 버린다.
 *  - 앱은 검색어를 NFC로 맞춰 보낸다(PlaceSearchPanel·ApiClient·내 지도 검색).
 *  - 결과를 기다리는 동안 스피너만 두지 않고 '새 장소 찾는 중…'을 글자로 보여 준다.
 *  - 결과 0건이면 회색 한 줄로 끝내지 않고 '다시 찾기'를 바로 누를 수 있게 한다.
 */
const SRC = fileURLToPath(new URL('..', import.meta.url));

function read(relative: string): string {
  return readFileSync(path.join(SRC, relative), 'utf8');
}

test('검색어는 자모 분리(NFD)로 와도 완성형(NFC)으로 맞춘다', () => {
  const composed = '레시피제과';
  const decomposed = composed.normalize('NFD');
  assert.notEqual(decomposed, composed); // 픽스처가 실제로 분리돼 있는지 먼저 확인
  assert.equal(normalizeSearchText(decomposed), composed);
  assert.equal(normalizeSearchText(`  ${composed}  `), composed);
  assert.equal(normalizeSearchText(null), '');
  assert.equal(normalizeSearchText(undefined), '');
});

test('검색 요청은 모두 같은 규칙으로 검색어를 정리해 보낸다', () => {
  const client = read('api/client.ts');
  // 외부 장소 검색: 앱이 보내는 q를 NFC로 맞춘다.
  assert.match(client, /\/api\/places\/search\$\{buildQuery\(\{ q: normalizeSearchText\(q\)/);
  // 내 지도(저장 장소) 검색도 같은 규칙.
  assert.match(client, /q: query\.q \? normalizeSearchText\(query\.q\) : query\.q/);

  const panel = read('components/PlaceSearchPanel.tsx');
  assert.match(panel, /import \{[\s\S]{0,200}normalizeSearchText/);
  assert.match(panel, /const text = normalizeSearchText\(query\)/);
});

test('지도 검색은 결과를 기다리는 동안 빈 화면 대신 "찾는 중"을 보여 준다', () => {
  const home = read('screens/HomeScreen.tsx');
  assert.match(home, /!resolvedPublicSearch \? \(\s*<View style=\{styles\.searchingRow\}>/);
  assert.match(home, /새 장소 찾는 중…/);
  assert.match(home, /searchingRow: \{ flexDirection: 'row', alignItems: 'center'/);
  // 스피너만 있던 예전 모양으로 돌아가지 않게 한다.
  assert.doesNotMatch(home, /!resolvedPublicSearch \? <ActivityIndicator/);
});

test('검색 결과가 0건이면 바로 다시 찾을 수 있다', () => {
  const home = read('screens/HomeScreen.tsx');
  assert.match(home, /resolvedPublicSearch && !resolvedPublicSearch\.error && !resolvedPublicSearch\.items\.length/);
  assert.match(home, /label="다시 찾기"[\s\S]{0,160}setSearchRetry/);
});
