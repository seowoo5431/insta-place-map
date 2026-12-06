/**
 * 이미지·스토리 공유(#21) — 네이티브 모듈 없이 양 플랫폼에서 같은 흐름.
 *
 * 1) `instagram-stories://share` 스킴을 열 수 있으면 인스타 스토리를 연다.
 *    (Installed 여부는 `Linking.canOpenURL` 로만 확인한다. Expo Go·미설치 기기에서는 false.)
 * 2) 없으면 시스템 공유 시트로 링크+문구를 보낸다. 카드 그림은 서버 주소(`…/story.png`)라
 *    링크를 연 사람이 그대로 본다(앱에 이미지 파일을 남기지 않아도 된다).
 * 3) 공유 시트도 실패하면 복사 안내로 넘긴다.
 *
 * 서버가 그린 9:16 카드 주소를 쓰므로 `react-native-view-shot`·`expo-sharing` 같은
 * 네이티브 모듈이 필요 없다(지금 빌드로도 동작).
 */

export const INSTAGRAM_STORIES_SCHEME = 'instagram-stories://share';

export interface ShareCardInput {
  title: string;
  /** 가게·코스 한 줄 소개. */
  subtitle?: string | null;
  /** 공유 링크(카톡·문자로 붙일 주소). */
  shareUrl: string;
  /** 서버가 그린 9:16 카드 주소(있으면 문구에 함께 넣는다). */
  storyUrl?: string | null;
  /** 앱 이름. */
  brand?: string;
}

export interface ShareCardDeps {
  canOpenUrl: (url: string) => Promise<boolean>;
  openUrl: (url: string) => Promise<unknown>;
  share: (payload: { message: string; url?: string; title?: string }) => Promise<unknown>;
}

export type StoryShareResult = 'instagram' | 'share_sheet' | 'failed';

/** 공유 시트에 넣을 문구. 링크는 마지막 줄에 따로 둔다(미리보기가 뜨게). */
export function shareCardMessage(input: ShareCardInput): string {
  const brand = input.brand ?? '땅콩';
  const head = [input.title, input.subtitle].filter(Boolean).join(' · ');
  return `${head}\n${brand}에서 저장한 곳이에요. 링크를 누르면 바로 담을 수 있어요.\n${input.shareUrl}`;
}

/** 인스타 스토리를 열 수 있는지에 따라 할 일을 정한다(순수 판단, 테스트 대상). */
export function storyPlan(instagramAvailable: boolean): 'instagram' | 'share_sheet' {
  return instagramAvailable ? 'instagram' : 'share_sheet';
}

export async function shareToStory(deps: ShareCardDeps, input: ShareCardInput): Promise<StoryShareResult> {
  let available = false;
  try {
    available = await deps.canOpenUrl(INSTAGRAM_STORIES_SCHEME);
  } catch {
    available = false;
  }
  if (storyPlan(available) === 'instagram') {
    try {
      await deps.openUrl(INSTAGRAM_STORIES_SCHEME);
      return 'instagram';
    } catch {
      // 열리지 않으면 공유 시트로 물러선다.
    }
  }
  try {
    await deps.share({ message: shareCardMessage(input), url: input.shareUrl, title: input.title });
    return 'share_sheet';
  } catch {
    return 'failed';
  }
}

/** 스토리 공유 뒤 사용자에게 보여 줄 한 줄. */
export function storyResultMessage(result: StoryShareResult): string | null {
  if (result === 'instagram') return '인스타그램 스토리를 열었어요. 카드 링크를 붙여 보세요.';
  if (result === 'share_sheet') return '공유 시트를 열었어요.';
  return '공유하지 못했어요. 링크를 복사해 붙여 주세요.';
}
