/**
 * 화면 문구 규칙 — 같은 상황은 같은 말로, 실패에는 다음 행동을 붙인다.
 *
 * 예전에는 서버 코드의 기술적인 문장("서버 응답이 25초 안에 오지 않았어요")이 그대로
 * 노출됐다. 사용자는 서버·타임아웃을 알 필요가 없고, 대신 "지금 무엇을 하면 되는지"를
 * 알아야 한다. 여기 모아 둔 문장만 화면에서 쓴다(테스트로 고정).
 */

/** 장소 삭제를 되돌릴 수 있는 시간(ms). 이 안에 '되돌리기'를 누르면 서버에 지우지 않는다. */
export const DELETE_UNDO_MS = 5000;

export const LOADING_COPY = {
  /** 목록·카드를 기다리는 동안(스켈레톤과 함께). */
  list: '불러오는 중이에요',
  /** 지도 핀을 모으는 동안. */
  map: '지도를 준비하고 있어요',
  /** 버튼 한 번짜리 짧은 동작. */
  action: '처리 중이에요',
  /** 오프라인 캐시를 먼저 그린 뒤 서버와 맞추는 중. */
  syncing: '새로 고치는 중이에요',
} as const;

export const ERROR_COPY = {
  network: '인터넷 연결이 잠깐 끊겼어요. 연결을 확인하고 다시 시도해 주세요.',
  /**
   * 연결은 살아 있는데(서버에 닿는 확인 요청은 응답) 그 요청만 실패한 경우.
   *
   * 2026-12-18 AI 테스터(소라): 폴더 이름 저장이 `인터넷 연결이 잠깐 끊겼어요`로 실패했는데
   * 와이파이는 켜져 있었고 같은 버튼을 다시 누르면 저장됐다. 사용자 잘못이 아닌 실패에
   * '연결을 확인하라'고 하면 사람이 필요 없는 일을 하게 된다.
   */
  transient: '연결이 잠깐 흔들렸어요. 다시 시도해 주세요.',
  timeout: '연결이 느려서 잠시 기다렸어요. 다시 시도해 주세요.',
  server: '잠시 문제가 생겼어요. 조금 뒤 다시 시도해 주세요.',
  offlineHint: '오프라인에서도 저장한 곳은 볼 수 있어요.',
  retry: '다시 시도',
  unknown: '예상하지 못한 문제가 생겼어요. 다시 시도해 주세요.',
} as const;

/** 실패한 요청의 코드·상태를 사용자 문장으로 바꾼다. 모르는 실패는 `null`(호출부가 서버 문장을 쓴다). */
export function friendlyErrorFor(code: string, status = 0): string | null {
  if (code === 'network_error') return ERROR_COPY.network;
  if (code === 'transient_network') return ERROR_COPY.transient;
  if (code === 'timeout') return ERROR_COPY.timeout;
  if (code === 'invalid_response') return ERROR_COPY.server;
  if (code.startsWith('http_5') || (status >= 500 && status <= 599)) return ERROR_COPY.server;
  return null;
}

/** 화면별 로딩 문구. `syncing` 은 이미 보여 줄 내용이 있을 때만 쓴다(빈 화면에는 `list`). */
export function loadingLabel(kind: keyof typeof LOADING_COPY, hasContent = false): string {
  if (kind === 'list' && hasContent) return LOADING_COPY.syncing;
  return LOADING_COPY[kind];
}

/** 받침 여부에 맞는 목적격 조사(을/를). 서버 `_with_particle` 과 같은 규칙이다(한글 음절이 아니면 `를`). */
export function objectParticle(word: string | null | undefined): '을' | '를' {
  const last = (word || '').trim().slice(-1);
  const code = last.charCodeAt(0);
  if (code >= 0xac00 && code <= 0xd7a3) return (code - 0xac00) % 28 !== 0 ? '을' : '를';
  return '를';
}

/** 이름 뒤에 알맞은 조사를 붙인다("성수는"이 아니라 "성수를"). */
export function withObjectParticle(word: string): string {
  return `${word}${objectParticle(word)}`;
}

/** 짧은 안내(토스트)에 쓰는 문장. 이름은 따옴표로 감싸 눈에 띄게. */
export function deletedNotice(name: string | null | undefined): string {
  const trimmed = (name || '').trim();
  return trimmed ? `'${trimmed}'${objectParticle(trimmed)} 지웠어요` : '장소를 지웠어요';
}

export function deleteRestoredNotice(name: string | null | undefined): string {
  const trimmed = (name || '').trim();
  return trimmed ? `'${trimmed}'${objectParticle(trimmed)} 되살렸어요` : '장소를 되살렸어요';
}
