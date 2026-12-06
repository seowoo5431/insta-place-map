/**
 * 사용 방법 안내(온보딩·설정 '사용법')의 단계.
 *
 * 쏙핀처럼 "① 공유 → ② 자동 저장 → ③ 지도에서 보기" 세 장으로 끊어, 처음 연 사람이
 * 글을 읽지 않고도 다음에 뭘 할지 알 수 있게 한다. 화면(OnboardingGuide)은 이 목록만
 * 그리고, 문구는 여기 한 곳에 둔다(테스트에서 react-native 없이 그대로 검사한다).
 *
 * 캐릭터는 스플래시 전용이라 이 안내에는 쓰지 않는다(designAudit.test.ts).
 */
export type GuideStepKey = 'share' | 'save' | 'map';

export interface GuideStep {
  key: GuideStepKey;
  /** 카드 제목: 사용자가 다음에 할 행동. */
  title: string;
  /** 왜 그렇게 하는지 한 줄. */
  body: string;
}

export const GUIDE_STEPS: readonly GuideStep[] = [
  {
    key: 'share',
    title: '인스타·블로그에서 공유하기',
    body: '가고 싶은 곳 게시물에서 공유 버튼을 누르고 땅콩을 골라요.',
  },
  {
    key: 'save',
    title: '땅콩이 장소를 찾아 저장해요',
    body: '게시물 속 가게 이름과 주소를 찾아 내 지도에 핀으로 담아요.',
  },
  {
    key: 'map',
    title: '내 지도·폴더에서 한눈에',
    body: '담은 곳은 지도와 폴더에서 바로 찾고, 길찾기로 이어져요.',
  },
] as const;

/** 공유 메뉴에 땅콩이 안 보일 때의 플랫폼별 안내. */
export function guideShareHint(platform: string): string {
  return platform === 'ios'
    ? '공유 메뉴에 땅콩이 없으면 ‘더 보기’를 열어 주세요.'
    : '공유 메뉴에 땅콩이 없으면 ‘전체 앱’을 열어 주세요.';
}
