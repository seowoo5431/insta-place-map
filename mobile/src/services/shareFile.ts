/**
 * 원격 이미지를 기기 파일로 받아 **이미지 자체**를 공유한다(#21·#42).
 *
 * - 서버가 그린 스토리 카드(`/og/.../story.png`)나 장소 사진을 `expo-file-system` 으로
 *   캐시 폴더에 받고, `expo-sharing` 의 시스템 공유 시트로 넘긴다(카톡·인스타·에어드롭).
 * - 두 모듈이 없는 환경(웹·구버전)에서는 조용히 `unavailable` 을 돌려준다. 부르는 쪽은
 *   기존 '링크 공유'로 물러선다 — 공유 기능 때문에 저장·화면이 막히면 안 된다.
 * - 다운로드가 실패하면 `failed`. 같은 파일이 이미 있으면 덮어쓴다(idempotent).
 */

export type RemoteShareResult = 'shared' | 'unavailable' | 'failed';

export interface RemoteShareOptions {
  /** 파일 이름(확장자 포함). 캐시 폴더에 이 이름으로 받는다. */
  fileName: string;
  mimeType?: string;
  /** iOS 공유 시트의 UTI(예: public.png). */
  uti?: string;
  dialogTitle?: string;
}

function safeFileName(name: string): string {
  const cleaned = name.replace(/[^A-Za-z0-9._-]/g, '-').replace(/^-+/, '');
  return cleaned || 'ttangkong-image';
}

export async function shareRemoteImage(url: string, options: RemoteShareOptions): Promise<RemoteShareResult> {
  if (!/^https?:\/\//i.test(url)) return 'failed';
  try {
    const [Sharing, FileSystem] = await Promise.all([import('expo-sharing'), import('expo-file-system')]);
    const available = await Sharing.isAvailableAsync();
    if (!available) return 'unavailable';
    const target = new FileSystem.File(FileSystem.Paths.cache, safeFileName(options.fileName));
    const file = await FileSystem.File.downloadFileAsync(url, target, { idempotent: true });
    await Sharing.shareAsync(file.uri, {
      mimeType: options.mimeType ?? 'image/png',
      UTI: options.uti ?? 'public.png',
      dialogTitle: options.dialogTitle ?? '땅콩',
    });
    return 'shared';
  } catch {
    return 'failed';
  }
}

/** 공유 결과를 사용자 말로. 실패해도 앱을 막지 않는다. */
export function remoteShareMessage(result: RemoteShareResult): string {
  if (result === 'shared') return '공유 시트를 열었어요.';
  if (result === 'unavailable') return '이 기기에서는 이미지 공유를 쓸 수 없어요. 링크로 공유할게요.';
  return '이미지를 준비하지 못했어요. 잠시 뒤 다시 시도해 주세요.';
}
