/** 진행 상태가 가리키는 그림 상태(앱 안에는 이제 캐릭터를 그리지 않지만, 문구·상태 계약은 그대로 둔다). */
export type PeanutState = 'idle' | 'searching' | 'planting' | 'calm_error';

export type OperationKind = 'link' | 'capture' | 'search';
export type OperationPhase = 'idle' | 'working' | 'ready' | 'saving' | 'saved' | 'error';

export interface OperationCopy {
  title: string;
  detail: string;
  characterState: PeanutState;
}

const COPY: Record<OperationKind, Record<OperationPhase, OperationCopy>> = {
  link: {
    idle: { title: '링크로 장소를 찾아볼까요?', detail: '공유받거나 붙여넣은 내용으로 장소를 찾아요.', characterState: 'idle' },
    working: { title: '장소를 찾고 있어요', detail: '링크에서 장소 정보를 확인하는 중이에요.', characterState: 'searching' },
    ready: { title: '장소를 확인해 주세요', detail: '가게명과 지도 위치를 확인해 주세요. 아직 저장하지 않았어요.', characterState: 'idle' },
    saving: { title: '내 지도에 저장하고 있어요', detail: '잠시만 기다려 주세요.', characterState: 'searching' },
    saved: { title: '내 지도에 저장했어요', detail: '지도에서 언제든 다시 찾을 수 있어요.', characterState: 'planting' },
    error: { title: '링크를 다시 확인해 주세요', detail: '저장하지 않았어요. 링크나 연결 상태를 확인해 주세요.', characterState: 'calm_error' },
  },
  capture: {
    idle: { title: '캡처를 골라 주세요', detail: '장소가 담긴 스크린샷을 고르면 후보를 만들어요.', characterState: 'idle' },
    working: { title: '캡처에서 장소를 찾고 있어요', detail: '사진 속 상호명과 주소 단서를 읽는 중이에요.', characterState: 'searching' },
    ready: { title: '찾은 장소를 확인해 주세요', detail: '저장할 후보의 가게명과 위치를 먼저 확인해 주세요.', characterState: 'idle' },
    saving: { title: '내 지도에 담고 있어요', detail: '고른 장소와 캡처를 저장하는 중이에요.', characterState: 'searching' },
    saved: { title: '내 지도에 저장했어요', detail: '고른 캡처도 장소와 함께 남겼어요.', characterState: 'planting' },
    error: { title: '캡처를 처리하지 못했어요', detail: '저장하지 않았어요. 캡처를 확인하고 다시 시도해 주세요.', characterState: 'calm_error' },
  },
  search: {
    idle: { title: '장소를 직접 찾아볼까요?', detail: '상호명이나 주소를 입력해 주세요.', characterState: 'idle' },
    working: { title: '장소를 찾고 있어요', detail: '상호명과 주소를 확인하는 중이에요.', characterState: 'searching' },
    ready: { title: '검색한 장소를 확인해 주세요', detail: '가게명과 주소를 확인한 뒤 내 지도에 저장해 주세요.', characterState: 'idle' },
    saving: { title: '내 지도에 저장하고 있어요', detail: '잠시만 기다려 주세요.', characterState: 'searching' },
    saved: { title: '내 지도에 저장했어요', detail: '지도에서 바로 확인할 수 있어요.', characterState: 'planting' },
    error: { title: '장소를 찾지 못했어요', detail: '저장하지 않았어요. 검색어 또는 연결 상태를 확인해 주세요.', characterState: 'calm_error' },
  },
};

export function operationCopy(kind: OperationKind, phase: OperationPhase): OperationCopy {
  return COPY[kind][phase];
}

/** 설명과 주 버튼보다 앞서 보이지 않게 제한한 상태 캐릭터 크기. */
export const OPERATION_CHARACTER_SIZES = { compact: 40, regular: 64 } as const;
