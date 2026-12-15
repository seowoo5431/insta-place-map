/**
 * '다녀왔어요' 도장을 **새로 찍은 직후** 방문 사진을 바로 남기게 하는 흐름의 순수 부분.
 *
 * 도장(방문 기록)과 방문 사진은 서버에서 한 벌로 다룬다. 사진은
 * `POST /api/places/{id}/photos` 에 `kind: 'visit'` 으로 올라가 `place_photos` 에 저장되고
 * (일반 사진 `kind='place'` 와 장수를 따로 센다), 장소 응답의 `visit_photos` 로 돌아온다.
 * 그런데 지도 미리보기 카드(`HomeScreen`)에는 **사진을 올리는 길이 아예 없었고**, 상세
 * 화면에서도 '방문 사진' 칸을 찾아 들어가야만 했다(2026-12-15). 그래서 도장을 찍은 그
 * 순간 한 번 묻고, 원하면 앨범을 바로 연다.
 *
 * 이 파일은 react-native·expo 를 쓰지 않는다(단위 테스트가 그대로 불러 쓴다). 앨범 열기와
 * 서버 전송은 `services/visitPhotoFlow` 가 맡고, 여기서는 문구·판단·순서만 다룬다.
 */
import type { Place, PlacePhoto } from '../api/types';
import type { PickedPhoto } from '../services/photoPicker';

/** 서버(`db.PHOTO_MAX_PER_PLACE`)와 같은 방문 사진 장수 한도. */
export const VISIT_PHOTO_LIMIT = 5;

/** 도장을 새로 찍은 직후의 확인 카드 문구. */
export const VISIT_PHOTO_PROMPT = {
  title: '방문 사진을 남길까요?',
  message: '찍어 둔 사진이 있으면 지금 바로 추가할 수 있어요.',
  confirmLabel: '사진 추가',
  cancelLabel: '나중에',
} as const;

/**
 * 확인 카드의 '사진 추가'를 누른 뒤 앨범을 열기까지의 여유(ms).
 *
 * 카드는 iOS 에서 `<Modal>` 로 떠 있다. 그 Modal 이 닫히는 모션 중에 앨범
 * (`UIImagePickerController`)을 present 하면 "presentation is in progress" 로 조용히
 * 실패할 수 있어, 카드가 사라진 뒤에 연다(앱의 다른 모달 전환과 같은 300ms 안팎).
 */
export const VISIT_PHOTO_OPEN_DELAY_MS = 320;

export const VISIT_PHOTO_NOTICES = {
  added: '방문 사진을 남겼어요',
  full: `방문 사진은 장소당 ${VISIT_PHOTO_LIMIT}장까지 남길 수 있어요`,
} as const;

/** 도장을 **새로 찍은** 경우에만 사진을 묻는다(도장을 지울 때는 묻지 않는다). */
export function shouldAskVisitPhoto(next: boolean): boolean {
  return next === true;
}

/** 이 장소에 방문 사진 자리가 남았는지. 이미 5장이면 앨범을 열기 전에 알려 준다. */
export function visitPhotoRoomLeft(count: number | null | undefined): boolean {
  const used = typeof count === 'number' && Number.isFinite(count) ? Math.max(0, count) : 0;
  return used < VISIT_PHOTO_LIMIT;
}

/** 방문 사진 장수 — 목록 응답은 `visit_photo_count`, 상세는 배열이 기준이다. */
export function visitPhotoCount(place: Pick<Place, 'visit_photo_count' | 'visit_photos'>): number {
  if (typeof place.visit_photo_count === 'number') return place.visit_photo_count;
  return place.visit_photos?.length ?? 0;
}

/** 서버가 돌려준 방문 사진 목록을 장소 객체에 얹는다(카드·상세가 새 사진을 바로 본다). */
export function withVisitPhotos(place: Place, photos: PlacePhoto[]): Place {
  return { ...place, visit_photos: photos, visit_photo_count: photos.length };
}

export interface VisitPhotoFlowDeps {
  /** 방문 사진을 남길지 묻는다. 없으면 묻지 않고 바로 앨범을 연다(이미 '사진 추가'를 누른 경우). */
  ask?: () => Promise<boolean>;
  /** 앨범에서 사진 한 장. 사용자가 취소하면 `null`. */
  pick: () => Promise<PickedPhoto | null>;
  /** 고른 사진을 방문 사진으로 올리고, 서버가 돌려준 방문 사진 목록을 준다. */
  upload: (picked: PickedPhoto) => Promise<PlacePhoto[]>;
  /** 실패 문장. 기본은 오류 메시지. */
  describeError?: (error: unknown) => string;
}

export type VisitPhotoFlowResult =
  | { status: 'added'; photos: PlacePhoto[] }
  | { status: 'skipped' }
  | { status: 'failed'; message: string };

const FALLBACK_FAILURE = '사진을 남기지 못했어요. 잠시 뒤 다시 시도해 주세요.';

/**
 * 묻기 → (카드가 닫힌 뒤) 앨범 → `kind='visit'` 업로드. 어느 단계에서 멈춰도 던지지 않고
 * 결과로 알려 준다(화면은 안내만 하면 된다). 사용자가 '나중에'·앨범 취소를 고르면 `skipped`.
 */
export async function runVisitPhotoFlow(deps: VisitPhotoFlowDeps): Promise<VisitPhotoFlowResult> {
  const describe = deps.describeError ?? ((error: unknown) => (
    error instanceof Error && error.message ? error.message : FALLBACK_FAILURE
  ));

  if (deps.ask) {
    let wanted = false;
    try {
      wanted = await deps.ask();
    } catch {
      wanted = false;
    }
    if (!wanted) return { status: 'skipped' };
  }

  let picked: PickedPhoto | null;
  try {
    picked = await deps.pick();
  } catch (error) {
    return { status: 'failed', message: describe(error) };
  }
  if (!picked) return { status: 'skipped' };

  try {
    return { status: 'added', photos: await deps.upload(picked) };
  } catch (error) {
    return { status: 'failed', message: describe(error) };
  }
}
