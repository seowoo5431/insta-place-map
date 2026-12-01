/** 백엔드(`docs/api.md`)와 1:1로 맞춘 응답 타입. */

export type Category = '식당' | '카페' | '디저트' | '바' | '기타';
export type PlaceStatus = 'before' | 'visited';
export type CoordAccuracy = 'exact' | 'approx' | 'manual';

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
  price_range?: PriceRange | null;
}

export type FetchedSource = 'instagram_og' | 'generic_og' | 'instagram_blocked' | 'none';

export interface ExtractSignals {
  has_url: boolean;
  is_instagram: boolean;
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

export interface MetaResponse {
  tags: string[];
  categories: Category[];
  statuses: { key: PlaceStatus; label: string }[];
  moods: MoodOption[];
  stats: { total: number; before: number; visited: number; samples: number };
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
