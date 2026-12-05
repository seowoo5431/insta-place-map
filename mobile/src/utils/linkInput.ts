import {
  detectSourcePlatform,
  extractFirstUrl,
  normalizeShareUrl,
  SOURCE_PLATFORM_LABELS,
  stripUrls,
  type SourcePlatform,
} from './shareInput';

/**
 * 직접 붙여넣기(`PasteLinkSheet`)의 입력 검사와 붙여넣기 분류.
 *
 * 화면은 이 결과를 그대로 그린다 — 잘못된 형식이면 "무엇이 문제인지 + 어떻게 고치는지"를
 * 한 번에 보여 주고, 맞는 형식이면 조용히 통과시킨다. 네트워크를 타지 않는다.
 */

export interface LinkCheck {
  /** empty: 아직 아무것도 없음, ok: 그대로 추출, info: 읽되 한 가지 알려 줄 말이 있음, error: 저장 전에 고쳐야 함 */
  status: 'empty' | 'ok' | 'info' | 'error';
  /** 화면에 보여 줄 한 문장(문제). 없으면 null. */
  message: string | null;
  /** 해결 방법. error 일 때는 반드시 있다. */
  solution: string | null;
  /** 추출에 넘길 정규화 주소. error·empty 면 null. */
  normalized: string | null;
  platform: SourcePlatform;
}

const EMPTY: LinkCheck = { status: 'empty', message: null, solution: null, normalized: null, platform: 'none' };

/** 앱이 읽을 수 있는 스킴. 지도 앱 공유(`kakaomap://`)는 서버도 같은 규칙으로 받는다. */
const ALLOWED_SCHEME = /^(https?|kakaomap):\/\//i;
/** 열 수 없는 스킴. 주소로 보이지만 앱에서는 읽지 못한다. */
const BLOCKED_SCHEME = /^(javascript|data|file|ftp|ftps|mailto|tel|sms|intent|content|about):/i;
/** 호스트 모양: 점이 있고 마지막 라벨이 2자 이상(숫자 TLD·한글 도메인 포함). */
const HOST_SHAPE = /^[a-z0-9\u00a1-\uffff-]+(\.[a-z0-9\u00a1-\uffff-]+)+$/i;

function looksLikeSentence(value: string): boolean {
  const words = value.split(/\s+/).filter(Boolean);
  if (words.length >= 3) return true;
  // "오늘 성수동 카페" 처럼 두 단어여도 주소 모양이 아니면 문장으로 본다.
  return words.length === 2 && !/[/.]/.test(value);
}

export function checkLinkInput(raw: string | null | undefined): LinkCheck {
  const value = (raw ?? '').trim();
  if (!value) return EMPTY;

  // 1) 캡션을 통째로 붙여넣은 경우: 안에 있는 첫 링크만 골라 쓴다.
  const inside = extractFirstUrl(value);
  if (inside && inside !== value.replace(/[.,)\]]+$/, '')) {
    const platform = detectSourcePlatform(inside);
    return {
      status: 'info',
      message: '붙여넣은 글에서 링크만 골라 쓸게요.',
      solution: '캡션은 아래 캡션 칸에 따로 넣으면 이름·메뉴까지 더 정확해져요.',
      normalized: normalizeShareUrl(inside) || inside,
      platform,
    };
  }

  const singleLine = value.replace(/\s+/g, ' ').trim();
  const candidate = extractFirstUrl(singleLine) ?? singleLine;

  // 2) 열 수 없는 스킴
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(candidate)?.[1] ?? null;
  if (scheme && BLOCKED_SCHEME.test(candidate)) {
    return {
      status: 'error',
      message: `‘${scheme}:’ 주소는 앱에서 열지 못해요.`,
      solution: '인스타그램·유튜브·블로그·지도 앱의 공유 메뉴에서 “링크 복사”한 http(s) 주소를 붙여넣어 주세요.',
      normalized: null,
      platform: 'none',
    };
  }

  // 3) 링크가 아니라 문장
  if (!ALLOWED_SCHEME.test(candidate) && looksLikeSentence(candidate)) {
    return {
      status: 'error',
      message: '링크가 아니라 글로 보여요.',
      solution: '링크 칸에는 주소만 넣고, 가게 이름·메뉴 같은 글은 아래 캡션 칸에 붙여넣어 주세요.',
      normalized: null,
      platform: 'none',
    };
  }

  const withScheme = ALLOWED_SCHEME.test(candidate) ? candidate : `https://${candidate.replace(/^\/+/, '')}`;

  // 지도 앱 공유 스킴(`kakaomap://place/123`)은 호스트가 점 없는 경로라 일반 주소 검사에서 뺀다.
  if (/^kakaomap:\/\//i.test(withScheme)) {
    if (!/^kakaomap:\/\/[^\s/]+\/[^\s]+/i.test(withScheme)) {
      return {
        status: 'error',
        message: '카카오맵 공유 주소 형식이 아니에요.',
        solution: '카카오맵에서 “공유 → 링크 복사”한 주소(place.map.kakao.com/…)를 붙여넣어 주세요.',
        normalized: null,
        platform: 'none',
      };
    }
    return { status: 'ok', message: null, solution: null, normalized: normalizeShareUrl(withScheme) || withScheme, platform: 'kakao_map' };
  }

  const host = /^[a-z][a-z0-9+.-]*:\/\/([^/?#]+)/i.exec(withScheme)?.[1] ?? '';
  const bareHost = host.toLowerCase().replace(/^www\./, '').split(':')[0] ?? '';

  // 4) 주소 모양이 아님
  if (!bareHost || !HOST_SHAPE.test(bareHost)) {
    return {
      status: 'error',
      message: '주소 형식이 아니에요.',
      solution: '예) https://www.instagram.com/reel/ABC123/ — 앱의 공유 메뉴에서 복사한 주소를 그대로 붙여넣어 주세요.',
      normalized: null,
      platform: 'none',
    };
  }

  const normalized = normalizeShareUrl(withScheme) || withScheme;
  const platform = detectSourcePlatform(withScheme);

  // 5) 스킴 없이 붙여넣은 주소는 https:// 를 붙인다.
  if (!ALLOWED_SCHEME.test(candidate)) {
    return {
      status: 'info',
      message: 'https:// 를 붙여서 읽을게요.',
      solution: null,
      normalized,
      platform,
    };
  }

  // 6) 지원 목록 밖 링크는 일반 웹 페이지로 읽는다(막지 않는다).
  if (platform === 'web') {
    return {
      status: 'info',
      message: '지원 목록 밖 링크라 일반 웹 페이지로 읽어 볼게요.',
      solution: '가게 이름과 주소가 본문에 있으면 대개 찾아냅니다. 안 되면 캡션을 함께 붙여넣어 주세요.',
      normalized,
      platform,
    };
  }

  return {
    status: 'ok',
    message: null,
    solution: null,
    normalized,
    platform,
  };
}

/** 붙여넣기 버튼을 눌렀을 때: 클립보드 글을 어느 칸에 넣을지 정한다. */
export interface ClipboardPlacement {
  target: 'none' | 'url' | 'text' | 'both';
  url: string;
  caption: string;
}

export function classifyClipboardText(raw: string | null | undefined): ClipboardPlacement {
  const value = (raw ?? '').trim();
  if (!value) return { target: 'none', url: '', caption: '' };

  const url = extractFirstUrl(value);
  const caption = stripUrls(value);
  const linkOnly = Boolean(url) && caption.length === 0;

  if (url && !linkOnly) return { target: 'both', url: normalizeShareUrl(url) || url, caption };
  if (url) return { target: 'url', url: normalizeShareUrl(url) || url, caption: '' };
  return { target: 'text', url: '', caption: value };
}

/** 붙여넣기 결과 안내. 클립보드가 비었거나 권한이 없을 때도 이유를 글로 알려 준다. */
export function clipboardPlacementMessage(placement: ClipboardPlacement): string {
  switch (placement.target) {
    case 'url':
      return '링크를 링크 칸에 넣었어요.';
    case 'both':
      return '링크는 링크 칸에, 나머지 글은 캡션 칸에 넣었어요.';
    case 'text':
      return '링크가 없어 캡션 칸에 넣었어요. 링크도 있으면 함께 넣어 주세요.';
    default:
      return '';
  }
}

export interface SupportedSource {
  platform: SourcePlatform;
  label: string;
  example: string;
  hint: string;
}

/** 붙여넣기 화면에 보여 줄 지원 링크. 서버 추출기가 읽는 출처와 같은 목록이다. */
export const SUPPORTED_SOURCES: SupportedSource[] = [
  {
    platform: 'instagram',
    label: SOURCE_PLATFORM_LABELS.instagram,
    example: 'https://www.instagram.com/reel/…',
    hint: '릴스·게시물 공유 링크',
  },
  {
    platform: 'youtube',
    label: SOURCE_PLATFORM_LABELS.youtube,
    example: 'https://youtu.be/…',
    hint: '영상·쇼츠 링크',
  },
  {
    platform: 'tiktok',
    label: SOURCE_PLATFORM_LABELS.tiktok,
    example: 'https://www.tiktok.com/@…/video/…',
    hint: '영상·사진 게시물 링크',
  },
  {
    platform: 'facebook',
    label: SOURCE_PLATFORM_LABELS.facebook,
    example: 'https://www.facebook.com/…',
    hint: '공개 게시물 링크',
  },
  {
    platform: 'threads',
    label: SOURCE_PLATFORM_LABELS.threads,
    example: 'https://www.threads.com/…',
    hint: '공개 게시물 링크',
  },
  {
    platform: 'x',
    label: SOURCE_PLATFORM_LABELS.x,
    example: 'https://x.com/…',
    hint: '공개 게시물 링크',
  },
  {
    platform: 'naver_blog',
    label: SOURCE_PLATFORM_LABELS.naver_blog,
    example: 'https://blog.naver.com/…',
    hint: '본문에 소개된 가게',
  },
  {
    platform: 'kakao_map',
    label: SOURCE_PLATFORM_LABELS.kakao_map,
    example: 'https://place.map.kakao.com/…',
    hint: '장소 페이지 링크',
  },
  {
    platform: 'naver_map',
    label: SOURCE_PLATFORM_LABELS.naver_map,
    example: 'https://map.naver.com/p/entry/place/…',
    hint: '장소 페이지 링크',
  },
  {
    platform: 'google_map',
    label: SOURCE_PLATFORM_LABELS.google_map,
    example: 'https://maps.app.goo.gl/…',
    hint: '장소 공유 링크',
  },
];

/** 캡션 예시(서버 휴리스틱이 읽는 모양 그대로). */
export const CAPTION_EXAMPLE = '📍성수동 어니언 성수\n팡도르 7,000원 #데이트';
