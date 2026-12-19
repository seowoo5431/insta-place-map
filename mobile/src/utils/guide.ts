/** 사용 방법 한 화면에 표시할 문구. */
export const GUIDE_INTRO = {
  /** 화면 맨 위 한 줄. 브랜드 약속이라 단계 제목과 섞지 않는다. */
  headline: '가까운 곳부터, 같이 갈 곳',
  /** 무엇을 하면 되는지 한 줄. */
  body: '인스타에서 본 맛집·카페를 저장하고, 이번 주에 같이 갈 곳으로 정해요',
} as const;

export type GuideStepKey = 'share' | 'save' | 'map';

export interface GuideStep {
  key: GuideStepKey;
  /** 카드 제목: 사용자가 다음에 할 행동. */
  title: string;
  /** 왜 그렇게 하는지 한 줄. */
  body: string;
}

export const GUIDE_STEPS: readonly GuideStep[] = [
  { key: 'share', title: '공유하기', body: '인스타·유튜브·네이버 지도에서 공유 → 땅콩을 눌러요.' },
  { key: 'save', title: '장소 확인하기', body: '가게 이름과 주소가 맞는지 확인해요.' },
  { key: 'map', title: '내 지도에 저장', body: '‘내 지도에 저장’을 누르면 핀이 생겨요.' },
] as const;

/** 공유 메뉴에 땅콩이 안 보일 때의 플랫폼별 안내. */
export function guideShareHint(platform: string): string {
  return platform === 'ios'
    ? '공유 메뉴에 땅콩이 없으면 ‘더 보기’를 열어 주세요.'
    : '공유 메뉴에 땅콩이 없으면 ‘전체 앱’을 열어 주세요.';
}
