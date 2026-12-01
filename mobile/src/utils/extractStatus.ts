/**
 * 추출 대기 화면의 상태 문구.
 *
 * 서버는 아직 단계별 진행률을 주지 않는다. 그래서 화면에는 **퍼센트·남은 시간을 만들지 않고**,
 * 실제로 흐른 시간만으로 "지금 무엇을 하고 있는지"를 솔직하게 적는다.
 * 3.5초가 지나면 기다리는 이유와 다른 길(취소·다시 시도·캡션 직접 입력)을 함께 보여 준다.
 */
export const EXTRACT_SLOW_MS = 3500;

export type ExtractPhase = 'starting' | 'checking' | 'slow';

export function extractPhase(elapsedMs: number): ExtractPhase {
  const ms = Number.isFinite(elapsedMs) && elapsedMs > 0 ? elapsedMs : 0;
  if (ms >= EXTRACT_SLOW_MS) return 'slow';
  if (ms >= 1200) return 'checking';
  return 'starting';
}

export function isSlowExtract(elapsedMs: number): boolean {
  return extractPhase(elapsedMs) === 'slow';
}

export function extractPhaseTitle(phase: ExtractPhase): string {
  switch (phase) {
    case 'starting':
      return '링크를 읽고 있어요';
    case 'checking':
      return '외부 링크 정보를 확인하고 있어요';
    case 'slow':
      return '외부 링크 정보를 확인하거나 서버를 깨우고 있어요';
  }
}

export function extractPhaseDetail(phase: ExtractPhase): string {
  switch (phase) {
    case 'starting':
      return '보낸 링크로 장소 초안을 만들고 있어요.';
    case 'checking':
      return '인스타·유튜브·블로그 페이지의 제목과 본문을 읽는 중이에요.';
    case 'slow':
      return `보통 ${Math.round(EXTRACT_SLOW_MS / 1000)}초 안에 끝나요. 기다리지 않으려면 취소하고 캡션으로 직접 입력할 수 있어요.`;
  }
}

/** 실제로 흐른 시간만 표시한다(남은 시간을 추정하지 않는다). */
export function elapsedLabel(elapsedMs: number): string {
  const ms = Number.isFinite(elapsedMs) && elapsedMs > 0 ? elapsedMs : 0;
  if (ms < 1000) return '방금 시작';
  return `${Math.floor(ms / 1000)}초 지남`;
}
