/** 백엔드(`docs/api.md`)와 1:1로 맞춘 응답 타입. */

export type Category = '식당' | '카페' | '디저트' | '바' | '기타';
export type PlaceStatus = 'before' | 'visited';
export type CoordAccuracy = 'exact' | 'approx' | 'manual';
/** 링크 출처(서버 `source_platform`). 링크 없이 캡션만 주면 `none`. */
export type SourcePlatform =
  | 'instagram'
  | 'youtube'
  | 'naver_blog'
  | 'kakao_map'
  | 'naver_map'
  | 'tiktok'
  | 'web'
  | 'none';

export interface MenuItem {
  name: string;
  price: number | null;
}

export interface PriceRange {
  min: number | null;
  max: number | null;
  avg: number | null;
  count: number;
  label: string | null;
}

export interface Place {
  id: string;
  /** 같은 가게를 여러 사용자가 저장해도 한 줄로 집계하기 위한 정규화 키(`kakao:{id}` 등). */
  canonical_place_key: string | null;
  name: string;
  region: string | null;
  address: string | null;
  category: Category;
  menus: MenuItem[];
  summary: string | null;
  tags: string[];
  note: string | null;
  rating: number;
  status: PlaceStatus;
  lat: number | null;
  lng: number | null;
  coord_accuracy: CoordAccuracy | null;
  source_url: string | null;
  source_text: string | null;
  station: string | null;
  source_platform: SourcePlatform | null;
  is_sample: boolean;
  created_at: string;
  updated_at: string;
  has_coords: boolean;
  coord_label: string;
}

/** 추출 초안. 저장 전 폼의 초기값으로 쓰인다. */
export interface DraftPlace {
  name: string;
  region?: string | null;
  address?: string | null;
  category?: Category;
  menus?: MenuItem[];
  summary?: string | null;
  tags?: string[];
  note?: string | null;
  lat?: number | null;
  lng?: number | null;
  coord_accuracy?: CoordAccuracy | null;
  source_url?: string | null;
  source_text?: string | null;
  station?: string | null;
  source_platform?: SourcePlatform | null;
  source_label?: string | null;
  /** 지도 공유 링크에서 읽은 장소 id(`kakao:{id}` / `naver:{id}`). */
  provider_place_id?: string | null;
  canonical_place_key?: string | null;
  price_range?: PriceRange | null;
}

export type FetchedSource =
  | 'instagram_og'
  | 'generic_og'
  | 'instagram_blocked'
  | 'youtube_og'
  | 'youtube_partial'
  | 'youtube_failed'
  | 'naver_blog_og'
  | 'naver_blog_partial'
  | 'naver_blog_blocked'
  | 'map_page'
  | 'map_page_partial'
  | 'web_jsonld'
  | 'web_og'
  | 'web_partial'
  | 'web_blocked'
  | 'none';

export interface ExtractSignals {
  has_url: boolean;
  source_platform?: SourcePlatform | string;
  source_label?: string;
  is_instagram: boolean;
  is_youtube?: boolean;
  is_naver_blog?: boolean;
  is_map?: boolean;
  has_json_ld?: boolean;
  provider_place_id?: string | null;
  canonical_place_key?: string | null;
  resolved_provider?: string | null;
  fetched_source: FetchedSource | string;
  text_length: number;
  name_source: string;
  matched_district?: string | null;
  hashtags?: string[];
  og_title?: string | null;
  station_line?: string | null;
  station_exit?: string | null;
  confidence_breakdown?: Record<string, number>;
}

export interface ExtractResponse {
  draft: DraftPlace;
  /** 어디서 공유했는지(인스타·유튜브·블로그·지도·틱톡·웹). */
  source_platform?: SourcePlatform | string;
  source_label?: string;
  confidence: number;
  warnings: string[];
  signals: ExtractSignals;
  needs_review: string[];
  seek_text: boolean;
  saved: Place | null;
}

/** 저장(POST /api/places) 본문. 서버가 모르는 필드는 무시한다. */
export interface PlacePayload {
  name: string;
  region?: string | null;
  address?: string | null;
  category?: Category;
  menus?: MenuItem[];
  summary?: string | null;
  tags?: string[];
  note?: string | null;
  rating?: number;
  status?: PlaceStatus;
  lat?: number | null;
  lng?: number | null;
  coord_accuracy?: CoordAccuracy | null;
  source_url?: string | null;
  source_text?: string | null;
  station?: string | null;
  source_platform?: SourcePlatform | null;
}

export type PlacePatch = Partial<PlacePayload>;

export interface PlaceSearchItem {
  name: string;
  lat: number | null;
  lng: number | null;
  address: string | null;
  road_address?: string | null;
  phone?: string | null;
  place_url?: string | null;
  category?: string | null;
  source: string;
  precision: 'exact' | 'approx';
  distance?: number | null;
}

export interface PlaceSearchResponse {
  query: string;
  provider: string;
  cached: boolean;
  items: PlaceSearchItem[];
  warnings: string[];
}

export interface ListPlacesResponse {
  items: Place[];
  total: number;
  filters: {
    tag: string | null;
    status: string | null;
    category: string | null;
    q: string | null;
    sort: string;
  };
}

export interface MoodOption {
  key: string;
  label: string;
}

export interface PlaceStats {
  total: number;
  before: number;
  visited: number;
  samples: number;
}

export interface MetaResponse {
  tags: string[];
  categories: Category[];
  statuses: { key: PlaceStatus; label: string }[];
  moods: MoodOption[];
  stats: PlaceStats;
  auth?: { required: boolean; authenticated: boolean };
  version: string;
}

export interface RecommendationItem {
  place: Place;
  score: number;
  reason: string;
}

export interface RecommendationsResponse {
  mood: string;
  mood_label: string;
  items: RecommendationItem[];
}

export interface HealthResponse {
  status: string;
  version: string;
  places: number;
  db: string;
}

export interface ListPlacesQuery {
  tag?: string | null;
  status?: PlaceStatus | null;
  category?: Category | null;
  q?: string | null;
  sort?: 'recent' | 'rating' | 'name';
  limit?: number;
}

// --------------------------------------------------------------------------- //
// 인증 (issue #3)
// --------------------------------------------------------------------------- //
export type AuthProvider = 'apple' | 'google' | 'guest';

export interface AuthUser {
  id: string;
  provider: AuthProvider | string;
  email: string | null;
  display_name: string | null;
  created_at: string;
}

export interface AuthResponse {
  access_token: string;
  token_type: string;
  /** 액세스 토큰 유효 기간(초). 만료 전에 다시 로그인하거나 게스트 토큰을 갱신한다. */
  expires_in: number;
  user: AuthUser;
}

export interface MeResponse {
  user: AuthUser;
  stats: PlaceStats;
}

export interface DeleteAccountResponse {
  deleted: boolean;
  user_id: string;
  places_deleted: number;
  users_deleted: number;
}

export type RankingPeriod = 'all' | 'week' | 'month';

/** 기간 비교가 가능할 때만 온다(period=week|month). */
export interface RankingTrend {
  previous_save_count: number;
  change: number;
}

export interface RankingItem {
  rank: number;
  key: string;
  save_count: number;
  user_count: number;
  trend: RankingTrend | null;
  last_saved_at: string;
  place_id: string;
  name: string;
  region: string | null;
  address: string | null;
  category: Category;
  menus: MenuItem[];
  summary: string | null;
  tags: string[];
  lat: number | null;
  lng: number | null;
  coord_accuracy: CoordAccuracy | null;
  station: string | null;
  source_url: string | null;
  source_platform: SourcePlatform | null;
  has_coords: boolean;
  coord_label: string;
  /** 내 지도에 이미 담겨 있는지(중복 담기 방지). */
  already_saved: boolean;
  /** 내 지도에 있는 같은 장소의 id(있을 때). */
  my_place_id: string | null;
  /** 수익화 자리. 지금은 항상 false이고 광고 표시는 별도 라벨을 붙인다. */
  sponsored: boolean;
}

export interface RankingsResponse {
  items: RankingItem[];
  total: number;
  limit: number;
  period: RankingPeriod;
  filters: { region: string | null; category: Category | null };
  /** 노출 최소 표본(서로 다른 저장자 수). */
  min_users: number;
  /** 순위를 만들 만큼 데이터가 없는 상태(정상 응답). */
  empty: boolean;
  message: string | null;
  generated_at: string;
}

/** 1탭 담기 응답. 이미 담겨 있었으면 `created=false`로 기존 장소를 준다(멱등). */
export interface RankingSaveResponse {
  created: boolean;
  place: Place;
  place_id: string;
  key: string;
}

export interface RankingsQuery {
  limit?: number;
  period?: RankingPeriod;
  region?: string | null;
  category?: Category | null;
}
