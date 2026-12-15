/**
 * 방문 사진 흐름의 앱 쪽 연결: 확인 카드 → (카드가 닫힌 뒤) 앨범 → `kind='visit'` 업로드.
 *
 * 문구·순서·장수 판단은 `utils/visitPhotoPrompt`(순수)에 두고, 여기서는 react-native 와
 * 네이티브 모듈을 다룬다. 서버는 이미 방문 사진을 따로 받는다 —
 * `POST /api/places/{id}/photos` 에 `kind: 'visit'`, 응답의 `visit_photos`·`visit_photo_count`.
 */
import { Alert, Platform } from 'react-native';

import { toUserMessage, type ApiClient } from '../api/client';
import type { PlacePhoto } from '../api/types';
import {
  VISIT_PHOTO_OPEN_DELAY_MS,
  VISIT_PHOTO_PROMPT,
  runVisitPhotoFlow,
  type VisitPhotoFlowResult,
} from '../utils/visitPhotoPrompt';
import { requestInAppConfirm } from './appFeedback';
import { PhotoPickError, loadExpoImagePicker, pickPlacePhoto, type PickedPhoto } from './photoPicker';

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * '방문 사진도 바로 남길까요?' 한 번 묻는다.
 *
 * 앱이 떠 있으면 공용 확인 카드(`requestInAppConfirm`)로 묻는다. 카드 호스트가 없을 때
 * (테스트·웹 미리보기)만 시스템 알림창으로 대신한다. '사진 추가'를 고르면 **카드가 닫힌
 * 뒤에** 앨범을 열 수 있도록 잠깐 기다렸다가 `true` 를 준다.
 */
export function askVisitPhoto(): Promise<boolean> {
  const inApp = requestInAppConfirm({ ...VISIT_PHOTO_PROMPT, destructive: false });
  if (inApp) {
    return inApp.then(async (ok) => {
      if (ok) await wait(VISIT_PHOTO_OPEN_DELAY_MS);
      return ok;
    });
  }
  const text = `${VISIT_PHOTO_PROMPT.title}\n\n${VISIT_PHOTO_PROMPT.message}`;
  if (Platform.OS === 'web') {
    const confirmFn = (globalThis as { confirm?: (message?: string) => boolean }).confirm;
    return Promise.resolve(typeof confirmFn === 'function' ? confirmFn(text) : false);
  }
  return new Promise<boolean>((resolve) => {
    Alert.alert(
      VISIT_PHOTO_PROMPT.title,
      VISIT_PHOTO_PROMPT.message,
      [
        { text: VISIT_PHOTO_PROMPT.cancelLabel, style: 'cancel', onPress: () => resolve(false) },
        { text: VISIT_PHOTO_PROMPT.confirmLabel, onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}

/** 앨범에서 고른 사진을 방문 사진(kind='visit')으로 올린다. */
async function uploadVisitPhoto(
  api: ApiClient,
  placeId: string,
  picked: PickedPhoto,
): Promise<PlacePhoto[]> {
  const result = await api.addPlacePhoto(placeId, {
    data_base64: picked.base64,
    mime: picked.mime,
    width: picked.width,
    height: picked.height,
    kind: 'visit',
  });
  return result.visit_photos ?? [];
}

function describeVisitPhotoError(error: unknown): string {
  return error instanceof PhotoPickError ? error.message : toUserMessage(error);
}

/** 이미 '사진 추가'를 고른 뒤: 묻지 않고 앨범만 열어 방문 사진으로 올린다. */
export function uploadVisitPhotoFromLibrary(api: ApiClient, placeId: string): Promise<VisitPhotoFlowResult> {
  return runVisitPhotoFlow({
    pick: () => pickPlacePhoto(loadExpoImagePicker()),
    upload: (picked) => uploadVisitPhoto(api, placeId, picked),
    describeError: describeVisitPhotoError,
  });
}

/** 도장을 새로 찍은 직후: 한 번 묻고, 원하면 앨범을 열어 방문 사진으로 올린다. */
export function offerVisitPhoto(api: ApiClient, placeId: string): Promise<VisitPhotoFlowResult> {
  return runVisitPhotoFlow({
    ask: askVisitPhoto,
    pick: () => pickPlacePhoto(loadExpoImagePicker()),
    upload: (picked) => uploadVisitPhoto(api, placeId, picked),
    describeError: describeVisitPhotoError,
  });
}
