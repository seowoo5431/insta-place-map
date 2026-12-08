/**
 * 사진 캐시 정리.
 *
 * 사진은 대부분 `memory-disk` 로 캐시해 목록을 오가도 다시 받지 않는다. 그런데 **내 사진**과
 * **공유 링크로 잠깐 열린 사진**은 나만 볼 수 있는 것이라, 로그아웃하거나 다른 계정으로
 * 바꾸면 기기에 남은 파일을 지운다. 다음 사람이 폰을 열었을 때 이전 계정의 사진이
 * 캐시에서 되살아나지 않게 하는 것이 목적이다(서버도 `Cache-Control: private, no-store`).
 */
import { Image } from 'expo-image';

/** 기기에 남은 사진 캐시(메모리·디스크)를 모두 지운다. 실패해도 화면은 그대로 쓸 수 있다. */
export async function clearPhotoCaches(): Promise<void> {
  try {
    await Promise.all([Image.clearMemoryCache(), Image.clearDiskCache()]);
  } catch {
    // 캐시 모듈이 없는 환경(테스트·웹)에서는 지울 것도 없다.
  }
}
