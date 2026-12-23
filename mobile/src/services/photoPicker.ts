/**
 * 장소 사진 고르기 (expo-image-picker 래퍼).
 *
 * Expo Go(SDK 58)에도 들어 있는 모듈이라 개발 빌드 없이 바로 동작한다. 다만 테스트에서는
 * 네이티브 모듈을 부르지 않도록 `PhotoPickerModule` 모양만 주입받는다.
 *
 * - 사진은 앨범에서만 고른다(카메라 권한은 쓰지 않는다).
 * - `quality: 0.5`로 줄이고 base64를 함께 받아, 별도 파일 시스템·업로드 라이브러리 없이
 *   서버 `POST /api/places/{id}/photos`로 바로 보낸다.
 * - 서버 한도(2MB 또는 4천만 화소)를 넘으면 보내기 전에 사용자에게 알린다.
 */

export type PhotoMime = 'image/jpeg' | 'image/png' | 'image/webp' | 'image/heic' | 'image/heif';

export interface PickedPhoto {
  base64: string;
  mime: PhotoMime;
  width: number | null;
  height: number | null;
  /** 디코딩 기준 바이트(대략). 서버와 같은 2MB 한도를 쓴다. */
  byteSize: number;
}

export interface ImagePickerAsset {
  base64?: string | null;
  mimeType?: string | null;
  width?: number;
  height?: number;
  uri?: string;
}

export interface ImagePickerResult {
  canceled: boolean;
  assets?: ImagePickerAsset[] | null;
}

/** 네이티브 모듈에서 쓰는 최소한의 표면(테스트에서 가짜 구현 주입). */
export interface PhotoPickerModule {
  requestMediaLibraryPermissionsAsync(): Promise<{ status?: string; granted: boolean }>;
  launchImageLibraryAsync(options: Record<string, unknown>): Promise<ImagePickerResult>;
}

export const MAX_PHOTO_BYTES = 2_000_000;
const MAX_PHOTO_PIXELS = 40_000_000;

// 원본 HEIC도 선택기가 JPEG로 바꿀 수 있으므로 전송할 데이터의 형식을 본다.
// 치수를 모르거나 서버가 읽지 못할 수 있는 형식은 서버가 최종 판단한다.
function exceedsPixelLimit({ width, height, base64 }: PickedPhoto): boolean {
  if (!width || !height || width < 0 || height < 0) return false;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height)) return false;
  if (width * height <= MAX_PHOTO_PIXELS) return false;
  return base64.startsWith('/9j/') || base64.startsWith('iVBORw0KGgo') ||
    (base64.startsWith('UklGR') && base64.slice(11, 16) === 'XRUJQ');
}

export const MAX_PHOTOS_PER_PLACE = 5;
/** 캡처로 담기: 한 번에 고를 수 있는 스크린샷 수(서버 `CAPTURE_MAX`와 같다). */
export const MAX_CAPTURES = 10;
const ALLOWED_MIMES: PhotoMime[] = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'];

export class PhotoPickError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PhotoPickError';
  }
}

/** base64 문자열의 실제 바이트 수(패딩 제외). */
export function base64ByteSize(value: string): number {
  const clean = value.replace(/\s+/g, '');
  if (!clean) return 0;
  const padding = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  return Math.floor((clean.length * 3) / 4) - padding;
}

function normalizeMime(value: string | null | undefined): PhotoMime | null {
  const text = (value || '').toLowerCase().trim();
  if (!text) return null;
  if (text === 'image/jpg') return 'image/jpeg';
  return (ALLOWED_MIMES as string[]).includes(text) ? (text as PhotoMime) : null;
}

/** 고른 자산을 업로드 형태로 바꾼다. 쓸 수 없으면 `null`. */
export function toPickedPhoto(asset: ImagePickerAsset | null | undefined): PickedPhoto | null {
  if (!asset || !asset.base64) return null;
  const mime = normalizeMime(asset.mimeType) ?? 'image/jpeg';
  return {
    base64: asset.base64,
    mime,
    width: asset.width ?? null,
    height: asset.height ?? null,
    byteSize: base64ByteSize(asset.base64),
  };
}

/**
 * 앨범에서 사진 한 장을 고른다. 사용자가 취소하면 `null`.
 * 권한이 없거나 사진이 너무 크면 `PhotoPickError`를 던져 화면이 문장을 그대로 보여 준다.
 */
export async function pickPlacePhoto(picker: PhotoPickerModule): Promise<PickedPhoto | null> {
  let permission: { granted: boolean };
  try {
    permission = await picker.requestMediaLibraryPermissionsAsync();
  } catch {
    throw new PhotoPickError('사진을 열지 못했어요. 잠시 뒤 다시 시도해 주세요.');
  }
  if (!permission.granted) {
    throw new PhotoPickError('사진첩 접근을 허용해 주셔야 사진을 붙일 수 있어요.');
  }

  let result: ImagePickerResult;
  try {
    result = await picker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsMultipleSelection: false,
      allowsEditing: false,
      base64: true,
      quality: 0.5,
      exif: false,
    });
  } catch {
    throw new PhotoPickError('사진을 고르지 못했어요. 잠시 뒤 다시 시도해 주세요.');
  }
  if (result.canceled || !result.assets || result.assets.length === 0) return null;

  const picked = toPickedPhoto(result.assets[0]);
  if (!picked) throw new PhotoPickError('이 사진은 읽을 수 없어요. 다른 사진을 골라 주세요.');
  if (picked.byteSize > MAX_PHOTO_BYTES) {
    throw new PhotoPickError('사진이 너무 커요. 2MB 이하로 줄인 사진을 골라 주세요.');
  }
  if (exceedsPixelLimit(picked)) {
    throw new PhotoPickError('사진 해상도가 너무 높아요. 4천만 화소(40MP) 이하로 줄인 사진을 골라 주세요.');
  }
  return picked;
}

export interface PickedCaptures {
  photos: PickedPhoto[];
  /** 용량 또는 해상도 제한을 넘어 뺀 장수(화면에서 알린다). */
  oversized: number;
  /** 10장을 넘어 뺀 장수. */
  overLimit: number;
}

/**
 * 앨범에서 스크린샷을 여러 장(기본 최대 10장) 고른다. 사용자가 취소하면 빈 배열.
 * 사진 한 장과 같은 규칙(앨범만, base64, 2MB)을 쓰고, 큰 사진·초과분은 빼고 센다.
 */
export async function pickCaptureImages(
  picker: PhotoPickerModule,
  limit: number = MAX_CAPTURES,
): Promise<PickedCaptures> {
  let permission: { granted: boolean };
  try {
    permission = await picker.requestMediaLibraryPermissionsAsync();
  } catch {
    throw new PhotoPickError('사진을 열지 못했어요. 잠시 뒤 다시 시도해 주세요.');
  }
  if (!permission.granted) {
    throw new PhotoPickError('사진첩 접근을 허용해 주셔야 캡처를 담을 수 있어요.');
  }

  let result: ImagePickerResult;
  try {
    result = await picker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsMultipleSelection: true,
      selectionLimit: limit,
      allowsEditing: false,
      base64: true,
      quality: 0.4,
      exif: false,
    });
  } catch {
    throw new PhotoPickError('사진을 고르지 못했어요. 잠시 뒤 다시 시도해 주세요.');
  }
  if (result.canceled || !result.assets || result.assets.length === 0) {
    return { photos: [], oversized: 0, overLimit: 0 };
  }

  const assets = result.assets;
  const overLimit = Math.max(0, assets.length - limit);
  const photos: PickedPhoto[] = [];
  let oversized = 0;
  for (const asset of assets.slice(0, limit)) {
    const picked = toPickedPhoto(asset);
    if (!picked) continue;
    if (picked.byteSize > MAX_PHOTO_BYTES || exceedsPixelLimit(picked)) {
      oversized += 1;
      continue;
    }
    photos.push(picked);
  }
  if (photos.length === 0 && oversized > 0) {
    throw new PhotoPickError('캡처는 한 장에 2MB, 4천만 화소(40MP)까지 담을 수 있어요. 더 작은 이미지를 골라 주세요.');
  }
  return { photos, oversized, overLimit };
}

/** 앱에서 실제 모듈을 늦게 불러온다(테스트·웹 번들에서 네이티브 모듈을 건드리지 않게). */
export function loadExpoImagePicker(): PhotoPickerModule {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const module = require('expo-image-picker') as PhotoPickerModule;
  return module;
}
