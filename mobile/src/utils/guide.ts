/**
 * 사용 방법 안내(온보딩·설정 '사용법')의 단계.
 *
 * 쏙핀 온보딩처럼 **한 장에 한 단계**씩 넘기는 세 장으로 끊어, 처음 연 사람이 글을 읽지 않고도
 * 다음에 뭘 할지 알 수 있게 한다. 화면(OnboardingGuide)은 이 목록만 그리고, 문구는 여기 한 곳에
 * 둔다(테스트에서 react-native 없이 그대로 검사한다).
 *
 * 2026-12-17 서우 님: "사용방법도 쏙핀처럼 바꾸고 싶음" — 세 카드를 한 화면에 우겨 넣던 것을
 * 가로 스와이프 3단계로 바꾸면서, 단계 문구도 같은 순서로 다시 썼다.
 * 1) SNS에서 공유 → 땅콩, 2) AI가 이름·주소를 찾아 한 번에 확인, 3) 지도·폴더 저장 + 동선·공유.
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
    title: 'SNS에서 공유하고 땅콩을 골라요',
    body: '인스타·유튜브·네이버 지도에서 공유 버튼을 누른 뒤 땅콩을 선택해요.',
  },
  {
    key: 'save',
    title: 'AI가 가게 이름과 주소를 찾아요',
    body: '링크만 붙이면 가게 이름·주소를 한 번에 확인하고 그대로 담아요.',
  },
  {
    key: 'map',
    title: '지도·폴더에 쏙, 동선·공유까지',
    body: '담은 곳은 지도와 폴더에서 바로 보고, 동선과 같이 가자로 이어져요.',
  },
] as const;

/** 공유 메뉴에 땅콩이 안 보일 때의 플랫폼별 안내. */
export function guideShareHint(platform: string): string {
  return platform === 'ios'
    ? '공유 메뉴에 땅콩이 없으면 ‘더 보기’를 열어 주세요.'
    : '공유 메뉴에 땅콩이 없으면 ‘전체 앱’을 열어 주세요.';
}
