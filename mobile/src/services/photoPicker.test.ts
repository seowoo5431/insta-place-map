import test from 'node:test';
import assert from 'node:assert/strict';

import {
  MAX_CAPTURES,
  MAX_PHOTO_BYTES,
  PhotoPickError,
  base64ByteSize,
  pickCaptureImages,
  pickPlacePhoto,
  toPickedPhoto,
  type PhotoPickerModule,
} from './photoPicker';

// 1×1 PNG(이미지 데이터로 충분한 길이).
const PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

function picker(options: {
  granted?: boolean;
  canceled?: boolean;
  asset?: Record<string, unknown> | null;
  throws?: boolean;
}): PhotoPickerModule {
  return {
    requestMediaLibraryPermissionsAsync: async () => ({ granted: options.granted ?? true, status: 'granted' }),
    launchImageLibraryAsync: async () => {
      if (options.throws) throw new Error('boom');
      return {
        canceled: options.canceled ?? false,
        assets: options.canceled ? null : [options.asset ?? { base64: PNG_B64, mimeType: 'image/png', width: 1, height: 1 }],
      };
    },
  };
}

test('base64ByteSize: 패딩을 뺀 실제 바이트', () => {
  assert.equal(base64ByteSize(''), 0);
  assert.equal(base64ByteSize('AAAA'), 3);
  assert.equal(base64ByteSize('AAA='), 2);
  assert.equal(base64ByteSize('AA=='), 1);
});

test('toPickedPhoto: mime이 없으면 jpeg로 보고 image/jpg도 받아 준다', () => {
  assert.equal(toPickedPhoto({ base64: 'AAAA' })?.mime, 'image/jpeg');
  assert.equal(toPickedPhoto({ base64: 'AAAA', mimeType: 'image/jpg' })?.mime, 'image/jpeg');
  assert.equal(toPickedPhoto({ base64: 'AAAA', mimeType: 'image/heic' })?.mime, 'image/heic');
  assert.equal(toPickedPhoto({ base64: null }), null);
  assert.equal(toPickedPhoto(null), null);
});

test('pickPlacePhoto: 고른 사진을 업로드 형태로 돌려준다', async () => {
  const picked = await pickPlacePhoto(picker({}));
  assert.ok(picked);
  assert.equal(picked?.mime, 'image/png');
  assert.equal(picked?.width, 1);
  assert.ok((picked?.byteSize ?? 0) > 0);
});

test('pickPlacePhoto: 사용자가 취소하면 null', async () => {
  assert.equal(await pickPlacePhoto(picker({ canceled: true })), null);
});

test('pickPlacePhoto: 권한이 없으면 안내 문장을 던진다', async () => {
  await assert.rejects(
    () => pickPlacePhoto(picker({ granted: false })),
    (error: unknown) => error instanceof PhotoPickError && /사진첩/.test(error.message),
  );
});

test('pickPlacePhoto: 2MB를 넘으면 보내기 전에 막는다', async () => {
  const big = 'A'.repeat(Math.ceil((MAX_PHOTO_BYTES + 16) / 3) * 4);
  await assert.rejects(
    () => pickPlacePhoto(picker({ asset: { base64: big, mimeType: 'image/jpeg' } })),
    (error: unknown) => error instanceof PhotoPickError && /2MB/.test(error.message),
  );
});

test('pickPlacePhoto: base64가 없는 자산은 읽을 수 없다고 알린다', async () => {
  await assert.rejects(
    () => pickPlacePhoto(picker({ asset: { mimeType: 'image/jpeg', uri: 'file://x.jpg' } })),
    (error: unknown) => error instanceof PhotoPickError,
  );
});

function multiPicker(options: {
  granted?: boolean;
  assets?: Record<string, unknown>[];
  canceled?: boolean;
  options?: { allowsMultipleSelection?: boolean; selectionLimit?: number }[];
}): PhotoPickerModule {
  return {
    requestMediaLibraryPermissionsAsync: async () => ({ granted: options.granted ?? true, status: 'granted' }),
    launchImageLibraryAsync: async (pickerOptions) => {
      options.options?.push(pickerOptions as { allowsMultipleSelection?: boolean; selectionLimit?: number });
      if (options.canceled) return { canceled: true, assets: null };
      return { canceled: false, assets: options.assets ?? [] };
    },
  };
}

test('pickCaptureImages: 여러 장 선택 옵션과 10장 제한을 쓴다', async () => {
  const seen: { allowsMultipleSelection?: boolean; selectionLimit?: number }[] = [];
  const assets = Array.from({ length: 3 }, () => ({ base64: PNG_B64, mimeType: 'image/png', width: 1, height: 1 }));
  const result = await pickCaptureImages(multiPicker({ assets, options: seen }));
  assert.equal(result.photos.length, 3);
  assert.deepEqual(seen[0], {
    mediaTypes: ['images'],
    allowsMultipleSelection: true,
    selectionLimit: MAX_CAPTURES,
    allowsEditing: false,
    base64: true,
    quality: 0.4,
    exif: false,
  });
});

test('pickCaptureImages: 10장을 넘는 선택은 세고 빼며, 큰 사진도 뺀다', async () => {
  const big = 'A'.repeat(Math.ceil((MAX_PHOTO_BYTES + 10) * 4 / 3));
  const assets = [
    ...Array.from({ length: 11 }, () => ({ base64: PNG_B64, mimeType: 'image/png' })),
  ];
  const result = await pickCaptureImages(multiPicker({ assets }));
  assert.equal(result.photos.length, MAX_CAPTURES);
  assert.equal(result.overLimit, 1);

  const withBig = await pickCaptureImages(
    multiPicker({ assets: [{ base64: big, mimeType: 'image/png' }, { base64: PNG_B64, mimeType: 'image/png' }] }),
  );
  assert.equal(withBig.photos.length, 1);
  assert.equal(withBig.oversized, 1);
});

test('pickCaptureImages: 취소하면 빈 결과, 권한 거부는 PhotoPickError', async () => {
  assert.deepEqual(await pickCaptureImages(multiPicker({ canceled: true })), { photos: [], oversized: 0, overLimit: 0 });
  await assert.rejects(() => pickCaptureImages(multiPicker({ granted: false, assets: [] })), PhotoPickError);
});

const highRes = { base64: PNG_B64, width: 8064, height: 6048 };

test('pickPlacePhoto: 2MB 이내라도 40MP 초과는 해상도를 안내한다', async () => {
  for (const base64 of [PNG_B64, '/9j/4AAQ', 'UklGRjEyMzRXRUJQ']) {
    const asset = { ...highRes, base64, mimeType: 'image/heic' };
    await assert.rejects(
      () => pickPlacePhoto(picker({ asset })),
      (error: unknown) => error instanceof PhotoPickError && /40MP/.test(error.message),
    );
  }
});

test('pickPlacePhoto: 40MP 경계와 치수 미상, HEIC 원본은 통과한다', async () => {
  for (const asset of [
    { ...highRes, width: 8000, height: 5000 },
    { ...highRes, height: undefined },
    { ...highRes, width: 0 },
    { ...highRes, base64: 'AAAAHGZ0eXBoZWlj', mimeType: 'image/heic' },
  ]) {
    assert.ok(await pickPlacePhoto(picker({ asset })));
  }
});

test('pickCaptureImages: 해상도 초과만 빼고 나머지 순서와 초과 장수를 유지한다', async () => {
  const first = { ...highRes, width: 100 };
  const last = { ...highRes, width: 200 };
  const assets = [first, highRes, last, highRes];
  const result = await pickCaptureImages(multiPicker({ assets }), 3);
  assert.deepEqual(result.photos.map((p) => p.width), [100, 200]);
  assert.equal(result.oversized, 1);
  assert.equal(result.overLimit, 1);
  await assert.rejects(() => pickCaptureImages(multiPicker({ assets: [highRes] })), /40MP/);
});
