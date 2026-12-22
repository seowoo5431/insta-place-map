import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { PlacePhoto } from '../api/types';
import type { PickedPhoto } from '../services/photoPicker';
import {
  PICK_POINT_BANNER,
  PIN_NAME_MAX,
  pinInitialName,
  pinPhotoNotice,
  pinPickTarget,
  uploadPickedPhotos,
} from './pinPick';

/**
 * 2026-12-15 — 실기기(1220)에서 서우 님이 제보한 세 가지.
 *
 * 1) 지도 도구의 '지점 골라 저장'을 눌러도 화면에 아무 변화가 없었다. 빈 곳을 눌러야 저장
 *    시트가 열렸고, 가게 이름표를 누르면 그 가게 카드가 열려 지점 저장을 쓸 수 없었다.
 *    → 켜면 지도 위에 안내 배너가 바로 뜨고, 이름표를 눌러도 그 자리를 저장 시트로 담는다.
 *    → 시트에 사진(선택) 칸을 더해 장소를 담으면서 사진도 붙인다.
 * 2) 검색창이 반투명이라 뒤 지도 색이 비쳐 위아래로 갈라져 보였다 → 단색 카드.
 * 3) 필터 칩 토글 버그 → `utils/filterChips`(단일 선택·클릭 취소).
 *
 * 여기서는 react-native 없이 돌 수 있는 조각과, 화면이 그것을 실제로 쓰는지를 검사한다.
 */

const here = dirname(fileURLToPath(import.meta.url));
const mobileRoot = join(here, '..', '..');
const read = (relative: string) => readFileSync(join(mobileRoot, 'src', relative), 'utf8');

const photo: PlacePhoto = {
  id: 'ph_pin',
  url: '/api/photos/ph_pin?e=1&s=x',
  kind: 'place',
  caption: null,
  width: 1200,
  height: 900,
  byte_size: 1234,
  created_at: '2026-12-15T10:00:00+09:00',
};

const picked: PickedPhoto = { base64: 'aGVsbG8=', mime: 'image/jpeg', width: 1200, height: 900, byteSize: 5 };

test('지점 고르기 안내는 저장할 곳을 누르라는 것을 분명히 말한다', () => {
  assert.match(PICK_POINT_BANNER.title, /지도에서 저장할 곳을 눌러 주세요/);
  assert.ok(PICK_POINT_BANNER.hint.includes('이름표'));
  assert.equal(PICK_POINT_BANNER.cancel, '취소');
});

test('빈 땅은 이름이 비고, 이름표는 그 이름이 미리 채워진다', () => {
  // 빈 땅: 좌표만 있고 caption 이 없다.
  const empty = pinPickTarget({ latitude: 37.5, longitude: 127.0 });
  assert.deepEqual(empty, { latitude: 37.5, longitude: 127.0, name: null });

  // 가게 이름표: 이름이 그대로 이름 칸에 들어간다(사용자가 고칠 수 있다).
  const symbol = pinPickTarget({ latitude: 37.5, longitude: 127.0, caption: '  연남동   베이커리  ' });
  assert.equal(symbol?.name, '연남동 베이커리');
});

test('좌표가 숫자가 아니면 시트를 열지 않는다', () => {
  assert.equal(pinPickTarget(null), null);
  assert.equal(pinPickTarget(undefined), null);
  assert.equal(pinPickTarget({ latitude: Number.NaN, longitude: 127 }), null);
  assert.equal(pinPickTarget({ latitude: 37, longitude: Number.POSITIVE_INFINITY }), null);
  assert.equal(pinPickTarget({ latitude: null, longitude: 127 }), null);
});

test('이름은 한 줄로 다듬고 60자에서 자른다', () => {
  assert.equal(pinInitialName(null), '');
  assert.equal(pinInitialName('  팝업  '), '팝업');
  assert.equal(pinInitialName('친구 집\n2층'), '친구 집 2층');
  assert.equal(pinInitialName('가'.repeat(80)).length, PIN_NAME_MAX);
});

test('사진은 장소를 만든 뒤 차례로 올리고, 한 장 실패해도 나머지는 올린다', async () => {
  const calls: string[] = [];
  const result = await uploadPickedPhotos([picked, picked, picked], async (item) => {
    calls.push(item.mime);
    if (calls.length === 2) throw new Error('업로드 실패');
    return [photo];
  });
  assert.equal(result.uploaded, 2);
  assert.equal(result.failed, 1);
  assert.deepEqual(result.photos, [photo]);
  assert.equal(calls.length, 3, '실패한 뒤에도 다음 사진을 계속 올린다');

  const none = await uploadPickedPhotos([], async () => [photo]);
  assert.deepEqual(none, { photos: [], uploaded: 0, failed: 0 });
  assert.equal(pinPhotoNotice(none.failed, none.uploaded), null);
});

test('사진을 못 올렸으면 장소는 담겼다고 함께 알린다', () => {
  assert.equal(pinPhotoNotice(0, 2), null);
  assert.match(pinPhotoNotice(1, 1) ?? '', /사진 1장은 올리지 못했어요\. 장소는 담았어요\./);
  assert.match(pinPhotoNotice(2, 0) ?? '', /사진은 올리지 못했어요\. 장소는 담았어요\./);
});

// --------------------------------------------------------------------------- //
// 화면이 실제로 붙어 있는지(소스 확인)
// --------------------------------------------------------------------------- //

test('지점 고르기를 켜면 안내 배너가 뜨고, 이름표 탭도 저장 시트로 간다', () => {
  const home = read('screens/HomeScreen.tsx');
  // 배너: 켜져 있는 동안 지도 위에 뜨고 취소 버튼이 있다.
  assert.match(home, /pickPointMode \? \(/);
  assert.match(home, /PICK_POINT_BANNER\.title/);
  assert.match(home, /accessibilityLabel="지점 고르기 취소"/);
  // 이름표(onTapSymbol) 탭에서도 같은 저장 시트로 — 예전에는 가게 카드가 열렸다.
  // 2026-12-23 성능: 핸들러를 useCallback 으로 고정해 지도에 handleMapSymbol 로 넘긴다.
  assert.match(home, /onTapSymbol=\{active \? handleMapSymbol : undefined\}/);
  assert.match(home, /const handleMapSymbol = useCallback\(\(event: MapSymbolTap\) => \{[\s\S]{0,400}?if \(pickPointMode\)[\s\S]{0,200}?pinPickTarget\(event\)/);
  // 빈 곳도 같은 판정 함수를 쓴다.
  assert.match(home, /pinPickTarget\(point\)/);
  // 시트에는 이름표 이름이 미리 채워진다.
  assert.match(home, /initialName=\{customPoint\?\.name \?\? null\}/);
  // 다른 탭으로 가거나 검색을 열면 지점 고르기를 끝낸다(염뚱한 탭으로 담기지 않게).
  assert.match(home, /if \(!active\) setPickPointMode\(false\)/);
  assert.match(home, /onFocus=\{\(\) => \{ setPickPointMode\(false\);/);
});

test('저장 시트에 사진(선택) 칸이 있고, 저장하면 장소에 사진을 붙인다', () => {
  const sheet = read('components/CustomPinSheet.tsx');
  assert.match(sheet, /사진 \(선택\)/);
  assert.match(sheet, /pickPlacePhoto\(loadExpoImagePicker\(\)\)/);
  assert.match(sheet, /api\.addPlacePhoto\(place\.id/);
  assert.match(sheet, /uploadPickedPhotos\(photos/);
  assert.match(sheet, /pinPhotoNotice\(upload\.failed, upload\.uploaded\)/);
  // 시트가 닫히면 고른 사진·입력이 남지 않는다.
  const reset = sheet.slice(sheet.indexOf('if (!visible) {'), sheet.indexOf('setError(null);', sheet.indexOf('if (!visible) {')));
  assert.match(reset, /setName\(''\)/);
  assert.match(reset, /setMemo\(''\)/);
  assert.match(reset, /setPhotos\(\[\]\)/);
});

test('검색창은 지도가 비치지 않는 단색 카드다', () => {
  const home = read('screens/HomeScreen.tsx');
  // 2026-12-20 시안: 둥근 알약(반지름 999)이되 뒤가 비치지 않는 단색 카드 그대로다.
  assert.match(home, /<GlassSurface cornerRadius=\{radius\.control\} variant="solid"/);
  const glass = read('components/GlassSurface.tsx');
  assert.match(glass, /backgroundColor: colors\.surface/);
  assert.match(glass, /borderColor: colors\.line/);
  // 2026-12-22 언슬롭 1차: 가짜 유리 겹(sheen·topLine·shade)을 걷어 내고 단색 면만 남긴다.
  assert.equal(/sheen && !solid/.test(glass), false);
  assert.equal(/GLASS_SHEEN_OPACITY/.test(glass), false);
});

test('필터 칩은 단일 선택·클릭 취소를 화면에서 그대로 쓴다', () => {
  const home = read('screens/HomeScreen.tsx');
  assert.match(home, /toggleChip\(current, selection\)/);
  assert.match(home, /chipOn\(chipFilters, chip\.selection\)/);
  assert.match(home, /chipOn\(chipFilters, \{ kind: 'tag', key: item \}\)/);
  // 저장된 화면 상태가 칩을 둘 이상 켜고 있었으면 하나만 남긴다.
  assert.match(home, /normalizeChipFilters\(/);
  // '지금 영업 중'은 다른 칩을 내린 뒤 목록이 자리를 잡으면 확인해 켠다.
  assert.match(home, /setOpenNowPending\(true\)/);
  assert.match(home, /if \(placesLoading \|\| places\.length === 0\) return;/);
  // 예전 버그(다시 눌러도 풀리지 않던 setStatus(chip.key))가 되살아나지 않게.
  assert.ok(!home.includes('setStatus(chip.key)'));
  assert.ok(!home.includes('apply: () => setStatus('));
});
