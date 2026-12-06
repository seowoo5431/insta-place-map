/**
 * 홈 화면 위젯에 넘길 스냅숏(#52).
 *
 * 네이티브 위젯(iOS WidgetKit · Android AppWidget)은 앱 그룹의 저장소에서 작은 JSON 하나를 읽어
 * "최근 담은 곳 4곳 + 전체 개수 + 담기 버튼"을 그린다. 앱은 저장·삭제·로그인 때마다 이 스냅숏을
 * 다시 써 둔다. 위젯이 아직 없는 빌드(Expo Go·개발 클라이언트)에서는 그냥 저장만 되고 아무 일도
 * 일어나지 않는다(안전한 no-op).
 *
 * - 개인정보: 위젯에는 **이름·동네·카테고리·방문 여부**만 넣는다. 메모·주소·좌표·사진 주소는 넣지 않는다.
 *   잠금화면에 보일 수 있는 정보라 최소로 둔다.
 * - 최근 담은 순서(created_at 내림차순)로 4곳. 개수는 4로 자른다(위젯 레이아웃 한계).
 */

export const WIDGET_SNAPSHOT_VERSION = 1;
export const WIDGET_PLACE_LIMIT = 4;

export interface WidgetPlace {
  id: string;
  name: string;
  region: string | null;
  category: string | null;
  visited: boolean;
}

export interface WidgetSnapshot {
  version: number;
  /** 만든 시각(ISO). 위젯이 오래된 스냅숏을 구분한다. */
  updatedAt: string;
  owner: string | null;
  total: number;
  visited: number;
  places: WidgetPlace[];
  /** 위젯의 담기 버튼이 여는 주소. */
  quickCaptureUrl: string;
}

export interface WidgetPlaceInput {
  id: string;
  name: string;
  region?: string | null;
  category?: string | null;
  visited?: boolean | null;
  status?: string | null;
  created_at?: string | null;
}

/** 저장 목록 → 위젯 스냅숏. 이름이 빈 곳은 뺀다. */
export function buildWidgetSnapshot(input: {
  ownerId: string | null;
  places: WidgetPlaceInput[];
  total: number;
  visited: number;
  updatedAt?: string;
  quickCaptureUrl?: string;
}): WidgetSnapshot {
  const ordered = [...input.places]
    .filter((place) => (place.name ?? '').trim().length > 0)
    .sort((a, b) => (b.created_at ?? '').localeCompare(a.created_at ?? ''));
  return {
    version: WIDGET_SNAPSHOT_VERSION,
    updatedAt: input.updatedAt ?? new Date().toISOString(),
    owner: input.ownerId,
    total: Math.max(0, Math.round(input.total)),
    visited: Math.max(0, Math.round(input.visited)),
    places: ordered.slice(0, WIDGET_PLACE_LIMIT).map((place) => ({
      id: place.id,
      name: place.name.trim(),
      region: place.region ?? null,
      category: place.category ?? null,
      visited: place.visited ?? place.status === 'visited',
    })),
    quickCaptureUrl: input.quickCaptureUrl ?? 'pinmap://add',
  };
}

/** 계정별 저장 키. 로그아웃하면 그 계정 스냅숏을 지운다. */
export function widgetSnapshotKey(baseUrl: string, ownerId: string | null): string {
  const base = baseUrl.replace(/\/+$/, '');
  return `ttangkong.widget.v1:${base}:${ownerId ?? 'guest'}`;
}

/** 위젯이 보여 줄 한 줄(디버그·설정 안내용). */
export function widgetSummaryText(snapshot: WidgetSnapshot | null): string {
  if (!snapshot) return '위젯에 보여 줄 장소가 아직 없어요';
  if (!snapshot.places.length) return '담은 곳이 생기면 위젯에 보여 드려요';
  return `위젯에 최근 ${snapshot.places.length}곳 · 전체 ${snapshot.total}곳`;
}
