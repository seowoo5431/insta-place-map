/** 한 화면에서 보는 공유부터 저장까지의 순서. */
export const GUIDE_INTRO = {
  headline: '장소 담는 법',
  body: '공유한 장소를 확인하고 내 지도에 저장해요.',
} as const;

export type GuideStepKey = 'share' | 'confirm' | 'save';

export interface GuideStep {
  key: GuideStepKey;
  title: string;
  body: string;
}

export const GUIDE_STEPS: readonly GuideStep[] = [
  {
    key: 'share',
    title: '공유에서 땅콩 선택',
    body: '인스타·유튜브·네이버 지도에서 공유를 눌러요.',
  },
  {
    key: 'confirm',
    title: '가게와 주소 확인',
    body: '확인 화면에서 이름과 주소를 보고, 다른 지점이면 바꿔요.',
  },
  {
    key: 'save',
    title: '내 지도에 저장',
    body: '확인한 곳을 담고, 이미 담긴 곳은 지도에서 봐요.',
  },
] as const;

export function guideShareHint(platform: string): string {
  return platform === 'ios'
    ? '공유 메뉴에 땅콩이 없으면 ‘더 보기’를 열어 주세요.'
    : '공유 메뉴에 땅콩이 없으면 ‘전체 앱’을 열어 주세요.';
}
