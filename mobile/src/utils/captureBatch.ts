/**
 * 캡처 일괄 담기(Central Save + 피드맵)의 순수 규칙.
 *
 * 흐름: 사진첩에서 고른 스크린샷(1~10장) → 서버 후보 → 카드에서 이름·주소만 고침 → 한 번에 저장.
 * 업로드한 원본은 그 장소의 사진으로 함께 붙여 "왜 저장했는지"를 남긴다.
 */

import { ApiError, toUserMessage } from '../api/client';
import type {
  AISummary,
  BatchCreateResponse,
  BatchPlaceItem,
  CaptureExtractResponse,
  Category,
  PlacePayload,
} from '../api/types';
import type { PickedPhoto } from '../services/photoPicker';
import { pendingPhotoUri } from './photos';
import { clampTags } from './shareInput';
import { normalizeTags } from './tags';

export interface CaptureReviewItem {
  /** 화면 목록의 안정적인 키(고른 순서). */
  key: string;
  index: number;
  base64: string;
  mime: PickedPhoto['mime'];
  /** 카드 썸네일용 data URI. */
  preview: string;
  name: string;
  region: string;
  address: string;
  category: Category;
  /** 세부 업종(서버 초안의 `category_detail`, 저장하면 `sub_category`). */
  subCategory: string;
  tags: string[];
  aiSummary: AISummary | null;
  /** 서버가 준 단서: 붙여넣은 글 | 이미지 글자 | 없음. */
  textSource: 'text_hint' | 'vision' | 'ocr' | 'none';
  warnings: string[];
  /** 이 카드를 저장할지(이름이 비면 기본으로 끈다). */
  included: boolean;
}

const CATEGORIES: Category[] = ['맛집', '카페', '술집', '쇼핑', '숙소', '기타'];

/** 서버 후보 + 고른 사진 → 화면 카드. 사진 수와 후보 수가 다르면 있는 만큼만 만든다. */
export function reviewItemsFromResponse(
  response: CaptureExtractResponse,
  picked: PickedPhoto[],
): CaptureReviewItem[] {
  return response.items.map((item, order) => {
    const photo = picked[order] ?? null;
    const name = (item.draft.name ?? '').trim();
    const category = (item.draft.category ?? '기타') as Category;
    return {
      key: `capture-${item.index}`,
      index: item.index,
      base64: photo?.base64 ?? '',
      mime: photo?.mime ?? 'image/jpeg',
      preview: photo ? pendingPhotoUri(photo) : '',
      name,
      region: (item.draft.region ?? '').trim(),
      address: (item.draft.address ?? '').trim(),
      category: CATEGORIES.includes(category) ? category : '기타',
      subCategory: (item.draft.category_detail ?? '').trim(),
      tags: normalizeTags(item.draft.tags),
      aiSummary: item.draft.ai_summary ?? null,
      textSource: item.text_source,
      warnings: item.warnings,
      included: name.length > 0,
    };
  });
}

export interface BatchBuildResult {
  items: BatchPlaceItem[];
  /** 이름이 비어 저장하지 않은 카드 수. */
  skipped: number;
}

/** 카드 → `POST /api/places/batch` 본문. 이름이 없거나 끈 카드는 보내지 않는다. */
export function buildBatchItems(reviews: CaptureReviewItem[], limit = 10): BatchBuildResult {
  const items: BatchPlaceItem[] = [];
  let skipped = 0;
  for (const review of reviews) {
    if (items.length >= limit) break;
    const name = review.name.trim();
    if (!review.included || !name) {
      skipped += 1;
      continue;
    }
    const payload: PlacePayload = {
      name,
      region: review.region.trim() || null,
      address: review.address.trim() || null,
      category: review.category,
      sub_category: review.subCategory.trim() || null,
      tags: clampTags(review.tags),
      summary: review.aiSummary?.headline ?? null,
      ai_summary: review.aiSummary,
      note: null,
      source_platform: null,
    };
    items.push({
      place: payload,
      photo: review.base64
        ? {
            data_base64: review.base64,
            mime: review.mime,
            caption: '캡처로 저장',
            width: null,
            height: null,
          }
        : null,
    });
  }
  return { items, skipped };
}

/** 저장 결과를 한 문장으로: "8곳을 담았어요. 2곳은 이미 있어서 건너뛰었어요." */
export function describeBatchResult(response: BatchCreateResponse): string {
  const parts: string[] = [];
  parts.push(response.count > 0 ? `${response.count}곳을 담았어요` : '새로 담은 곳이 없어요');
  if (response.skipped_count > 0) parts.push(`${response.skipped_count}곳은 이미 있어서 건너뛰었어요`);
  if (response.failed_count > 0) parts.push(`${response.failed_count}곳은 저장하지 못했어요`);
  return `${parts.join('. ')}.`;
}

/** 후보를 만든 뒤 첫 안내: "10장을 읽어 4곳을 찾았어요. 이름만 확인해 주세요." */
export function describeExtract(count: number, named: number, ocrAvailable: boolean): string {
  if (count === 0) return '고른 캡처가 없어요.';
  if (named === 0) {
    return ocrAvailable
      ? `${count}장에서 장소를 찾지 못했어요. 카드에 상호명을 넣어 주세요.`
      : `${count}장을 담을 준비했어요. 이 환경에서는 글자를 읽지 못해 카드에 상호명을 넣어 주세요.`;
  }
  if (named === count) return `${count}장에서 ${named}곳을 찾았어요. 이름만 확인해 주세요.`;
  return `${count}장 중 ${named}곳을 찾았어요. 나머지는 상호명을 넣어 주세요.`;
}

/** 저장할 카드가 하나도 없는지(버튼 비활성 근거). */
export function hasSavableItems(reviews: CaptureReviewItem[]): boolean {
  return reviews.some((review) => review.included && review.name.trim().length > 0);
}

/** 저장 가능한 카드 수(버튼 문구). */
export function savableCount(reviews: CaptureReviewItem[]): number {
  return reviews.filter((review) => review.included && review.name.trim().length > 0).length;
}

/**
 * 캡처 요청이 실패했을 때 보여 줄 문장.
 *
 * 프리뷰 앱이 아직 새 백엔드가 배포되지 않은 서버를 보고 있으면 404/405가 온다.
 * 그때는 "고장"이 아니라 "서버 배포 대기"임을 알려 준다.
 */
export function captureErrorMessage(error: unknown): string {
  if (error instanceof ApiError && (error.status === 404 || error.status === 405)) {
    return '이 서버에는 아직 캡처 기능이 배포되지 않았어요. 백엔드가 배포되면 바로 동작해요.';
  }
  return toUserMessage(error);
}
