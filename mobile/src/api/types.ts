/** 백엔드(`docs/api.md`)와 1:1로 맞춘 응답 타입. */

export type Category = '맛집' | '카페' | '술집' | '쇼핑' | '숙소' | '기타';
export type VisitVerdict = 'love' | 'ok' | 'skip';

export interface VisitFields {
  visited?: boolean;
  visited_at?: string | null;
  visit_verdict?: VisitVerdict | null;
  visit_note?: string | null;
}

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
  | 'facebook'
  | 'threads'
  | 'x'
  | 'google_map'
  | 'web'
  | 'none';

export interface MenuItem {
  name: string;
  price: number | null;
  /** 가게가 쓴 메뉴 설명(네이버 플레이스). 없으면 없다. */
  description?: string | null;
  /** 메뉴 사진(640px 썸네일 주소). */
  image?: string | null;
  /** 가격 표기 원문("2,600원"). 가격이 숫자로 읽히지 않을 때만 이것으로 보여 준다. */
  price_text?: string | null;
}

export interface PriceRange {
  min: number | null;
  max: number | null;
  avg: number | null;
  count: number;
  label: string | null;
}

/** 길찾기 링크: 지도 앱 스킴(`app`)과 앱이 없을 때 열 웹 주소(`web`). */
export interface RouteLink {
  provider: string;
  label: string;
  app: string;
  /** 앱이 없을 때 열 주소(웹 또는 스토어). */
  web: string;
  /** 티맵처럼 iOS와 Android 스토어가 다른 앱의 iOS 주소. */
  ios_store?: string;
}

export interface PlaceRouteLinks {
  kakao: RouteLink;
  naver: RouteLink;
  /** 티맵: 공개 웹 길찾기가 없어 스토어로 폴백한다(예전 응답에는 없을 수 있다). */
  tmap?: RouteLink;
}

/** 예약 제휴 링크. 서버에서 제휴 설정이 켜져 있을 때만 온다. */
export interface PlaceAffiliate {
  enabled: boolean;
  provider: string;
  provider_label: string;
  label: string;
  url: string;
  /** 항상 `제휴` 라벨을 붙인다(issue #13). */
  disclosure: string;
}

/** 장소 사진 한 장. `url`은 서버 기준 경로(`/api/photos/…`)라 `baseUrl`을 앞에 붙인다. */
export interface PlacePhoto {
  id: string;
  url: string;
  /** 'place' 일반 사진 · 'visit' 다녀왔어요 방문 사진. */
  kind?: 'place' | 'visit';
  caption: string | null;
  width: number | null;
  height: number | null;
  byte_size: number;
  created_at: string;
}

/**
 * 매장(구글) 사진의 출처 표시. 구글 약관이 사진마다 작성자 이름과 사진 페이지를
 * 함께 보여 주도록 요구한다(`자료 제공: Google`, 작성자 이름).
 *
 * `author_uri`(작성자 프로필)와 `photo_uri`(그 사진의 구글 지도 주소)는 서로 다른 값이다.
 * 사진을 누르면 열 주소는 `photo_uri` 하나뿐이며, 없을 때 작성자 프로필로 대신 열지 않는다.
 */
export interface VenuePhotoAttribution {
  /** 사진 제공처. 없으면 예전 응답이라 Google로 본다. */
  provider?: 'google' | 'naver';
  /** 사진을 올린 사람 이름. 제공처가 주지 않으면 없을 수 있다(네이버는 "네이버 플레이스"). */
  display_name?: string;
  /** 작성자의 구글 지도 프로필 주소 — 사진 링크가 아니다. */
  author_uri?: string;
  /** 그 사진을 제공처에서 보는 주소 — 실제 링크. 네이버는 가게 상세 페이지다. */
  photo_uri?: string;
}

/** 상세 갤러리 사진 한 장. `url`이 `/`로 시작하면 서버 경로다(API 주소를 앞에 붙인다). */
export interface VenuePhotoItem {
  url: string;
  width?: number;
  height?: number;
  /** 카드·미리보기용 400px 썸네일(네이버). 있으면 작은 자리는 이 주소로 그린다(124KB → 70KB). */
  thumb?: string;
}

/** 매장 사진 갤러리(최대 6장). 네이버 → 구글 순서로 서버가 고른다. */
export interface VenuePhotos {
  photos: VenuePhotoItem[];
  total: number | null;
  source: 'naver_place' | 'google_places';
  attribution: VenuePhotoAttribution;
}

/** AI 핵심 요약의 불릿 한 줄. `key`는 menu·mood·tip. */
export interface AISummaryBullet {
  key: string;
  label: string;
  text: string;
}

/** 한 줄 제목 + 불릿(최대 4개). 서버가 규칙·패턴으로 만들고, 앱은 메모로 옮길 수 있다. */
export interface AISummary {
  headline: string;
  bullets: AISummaryBullet[];
}

export interface MenuSource {
  label: string;
  url: string;
  as_of: string;
}

export interface VenueMenu {
  menus: MenuItem[];
  menu_source: MenuSource;
}

export interface Place extends VisitFields {
  id: string;
  /** 같은 가게를 여러 사용자가 저장해도 한 줄로 집계하기 위한 정규화 키(`kakao:{id}` 등). */
  canonical_place_key: string | null;
  name: string;
  region: string | null;
  address: string | null;
  category: Category;
  /** 세부 업종(베이커리·브런치 등). 없으면 null. */
  sub_category?: string | null;
  menus: MenuItem[];
  menu_source?: MenuSource;
  phone?: string | null;
  summary: string | null;
  /** AI 핵심 요약(추천 메뉴·분위기·방문 팁). 없으면 null. */
  ai_summary?: AISummary | null;
  /** 자유 태그(사전 밖의 말도 저장). */
  tags: string[];
  note: string | null;
  rating: number;
  status: PlaceStatus;
  lat: number | null;
  lng: number | null;
  coord_accuracy: CoordAccuracy | null;
  source_url: string | null;
  source_photo_url?: string | null;
  source_text: string | null;
  station: string | null;
  source_platform: SourcePlatform | null;
  is_sample: boolean;
  created_at: string;
  updated_at: string;
  has_coords: boolean;
  coord_label: string;
  /** 이 장소가 담긴 첫 폴더(지도 핀 색에 쓴다). */
  folder_id?: string | null;
  folder_title?: string | null;
  folder_color?: FolderColor | null;
  /** 공동 편집 폴더에서 남이 담은 장소는 읽기만 한다(false). 일반 장소는 없음. */
  editable?: boolean;
  /** 다녀왔어요 기록 사진(kind='visit'). */
  visit_photos?: PlacePhoto[];
  visit_photo_count?: number;
  /** 길찾기 딥링크(카카오·네이버·티맵). 좌표가 없으면 null. */
  route_links?: PlaceRouteLinks | null;
  /** 예약 제휴 링크(서버 설정이 없으면 null). */
  affiliate?: PlaceAffiliate | null;
  /** 음식·분위기 사진(핀맵 보완). 카드 썸네일·상세 갤러리에 쓴다. */
  photos?: PlacePhoto[];
  photo_count?: number;
  /** `q`가 메뉴 이름에 걸린 항목(#55). 카드에서 노란 강조·가격을 보여 준다. */
  menu_matches?: MenuItem[];
  /** 메뉴 중 가장 싼 값(#55 가격 칩). 메뉴가 없으면 null. */
  menu_min_price?: number | null;
  menu_min_price_label?: string;
  /** `sort=near` 응답에만 붙는다(직선 거리). */
  distance_m?: number | null;
  distance_label?: string | null;
  /** `POST /api/places` 응답에만 붙는다: 이미 저장한 같은 가게라 새 핀을 만들지 않았는지. */
  duplicate?: boolean;
}

/** 영업시간 안내(`GET /api/places/{id}/opening-hours`). 값이 없으면 배지를 그리지 않는다. */
export interface OpeningHoursPeriod {
  /** 0=일요일 … 6=토요일. */
  open_day: number;
  /** 자정 기준 분(11:00 → 660). */
  open_minute: number;
  /** 닫는 요일. 24시간 영업이면 null. */
  close_day: number | null;
  close_minute: number | null;
}

export type BusinessStatus = 'OPERATIONAL' | 'CLOSED_TEMPORARILY' | 'CLOSED_PERMANENTLY';

export interface OpeningHours {
  source: 'google_places' | 'naver_place';
  fetched_at: string;
  business_status: BusinessStatus | null;
  /** 조회 시점 제공처 판단(앱은 periods로 직접 계산하고 이 값은 보조로 쓴다). */
  open_now: boolean | null;
  /** 현지 시각 계산용. 한국은 540. */
  utc_offset_minutes: number;
  periods: OpeningHoursPeriod[] | null;
  current_periods: OpeningHoursPeriod[] | null;
  weekday_descriptions: string[] | null;
}

export interface OpeningHoursResponse {
  opening_hours: OpeningHours | null;
}

/**
 * 상세 한 번에 받는 가게 자료(2026-12-13 초스피드).
 *
 * 예전에는 사진·메뉴·영업시간을 세 요청으로 받아 요청마다 인증·장소 조회로 서버 DB를
 * 왕복했다(히트인데도 0.9초). 이제 한 요청으로 받는다.
 * `ready`가 false면 서버가 아직 세 구역을 다 받지 못한 것 — `pending`에 어느 구역인지 온다.
 */
export interface VenueBundle {
  place_id: string;
  venue_photos: VenuePhotos | null;
  venue_menu: VenueMenu | null;
  opening_hours: OpeningHours | null;
  /** 카드 한 장용 서명 경로(`/venue-photos/{token}`). 없으면 null. */
  photo_path: string | null;
  attribution: VenuePhotoAttribution | null;
  ready: boolean;
  pending: string[];
}

/** 지도 선반입 응답: 한 요청에 여러 곳의 가게 자료. */
export interface VenueBundlesResponse {
  items: Record<string, VenueBundle>;
  /** 아직 서버 캐시에 없어 백그라운드로 채우는 중인 장소 id. */
  pending: string[];
}

/** 클릭 카운터가 세는 아웃바운드 링크 유형. */
export type OutboundEventType = 'kakao_route' | 'naver_route' | 'tmap_route' | 'affiliate_booking';

export interface OutboundEventResponse {
  recorded: boolean;
  type: OutboundEventType;
  count: number;
}

/** 추출 초안. 저장 전 폼의 초기값으로 쓰인다. */
export interface DraftPlace {
  name: string;
  region?: string | null;
  address?: string | null;
  category?: Category;
  /** 표준 카테고리 아래 세부 업종(예: 베이커리·브런치·술집·전시·팝업). 목록 필터에는 쓰지 않는다. */
  category_detail?: string | null;
  menus?: MenuItem[];
  summary?: string | null;
  ai_summary?: AISummary | null;
  tags?: string[];
  note?: string | null;
  lat?: number | null;
  lng?: number | null;
  coord_accuracy?: CoordAccuracy | null;
  source_url?: string | null;
  source_photo_url?: string | null;
  source_text?: string | null;
  station?: string | null;
  source_platform?: SourcePlatform | null;
  source_label?: string | null;
  /** 지도 공유 링크에서 읽은 장소 id(`kakao:{id}` / `naver:{id}`). */
  provider_place_id?: string | null;
  /** 12차 B: 지도에서 찾은 주소가 사진에 적힌 주소와 달라 후보로 남긴 값. */
  address_candidate?: string | null;
  /** 12차 B: 주소 출처(`image` | `search` | `image+search`). */
  address_source?: string | null;
  canonical_place_key?: string | null;
  price_range?: PriceRange | null;
}

export type FetchedSource =
  | 'instagram_structured'
  | 'instagram_og'
  | 'generic_og'
  | 'instagram_blocked'
  | 'youtube_og'
  | 'youtube_oembed'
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
  auto_save_match?: boolean;
  multiple_addresses?: boolean;
  location_review_reason?: 'address_conflict' | 'map_conflict' | 'multiple_matches';
  matched_district?: string | null;
  hashtags?: string[];
  hashtag_regions?: string[];
  category_detail?: string | null;
  candidate_count?: number;
  oembed_used?: boolean;
  youtube_channel?: string | null;
  og_title?: string | null;
  station_line?: string | null;
  station_exit?: string | null;
  confidence_breakdown?: Record<string, number>;
}

export interface ExtractCandidate {
  name: string;
  region?: string | null;
  source?: string;
  confidence?: number;
}

export interface ExtractResponse {
  draft: DraftPlace;
  /** 어디서 공유했는지(인스타·유튜브·블로그·지도·틱톡·웹). */
  source_platform?: SourcePlatform | string;
  source_label?: string;
  confidence: number;
  /** 이름이 모호할 때 서버가 함께 내려주는 다른 후보(최대 3개). */
  candidates?: ExtractCandidate[];
  warnings: string[];
  signals: ExtractSignals;
  needs_review: string[];
  seek_text: boolean;
  saved: Place | null;
  auto_save?: 'created' | 'existing';
}

/** 저장(POST /api/places) 본문. 서버가 모르는 필드는 무시한다. */
export interface PlacePayload {
  name: string;
  region?: string | null;
  address?: string | null;
  category?: Category;
  /** 세부 업종(베이커리·브런치·전시·팝업 등, #45). */
  sub_category?: string | null;
  menus?: MenuItem[];
  summary?: string | null;
  ai_summary?: AISummary | null;
  tags?: string[];
  note?: string | null;
  rating?: number;
  status?: PlaceStatus;
  lat?: number | null;
  lng?: number | null;
  coord_accuracy?: CoordAccuracy | null;
  source_url?: string | null;
  source_photo_url?: string | null;
  source_text?: string | null;
  station?: string | null;
  source_platform?: SourcePlatform | null;
}

export type PlacePatch = Partial<PlacePayload> & Omit<VisitFields, 'visited'> & { visited?: boolean | null };

export interface PlaceSearchItem {
  name: string;
  lat: number | null;
  lng: number | null;
  address: string | null;
  road_address?: string | null;
  phone?: string | null;
  place_url?: string | null;
  /** 프로바이더 원문 업종(예: `음식점 > 카페 > 커피전문점`). */
  category?: string | null;
  /** 땅콩 6종으로 접은 카테고리(서버가 계산). */
  category_group?: Category | null;
  /** 카카오 장소 페이지(직접 검색으로 담은 곳의 원본 링크). */
  kakao_place_url?: string | null;
  /** 이름·주소에서 읽은 동네(내장 상권 사전에 있을 때만). */
  region?: string | null;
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

export interface MapSymbolTap {
  caption: string;
  latitude: number;
  longitude: number;
}

export interface MapSymbolPlace {
  name: string;
  address: string;
  region: string | null;
  category: Category;
  provider_category: string | null;
  lat: number;
  lng: number;
  phone: string | null;
  source_url: string | null;
  menus: MenuItem[];
  menu_source: MenuSource | null;
}

export interface MapSymbolResult {
  place: MapSymbolPlace | null;
  saved: Place | null;
  photo_path: string | null;
  /** 지도에서 바로 연 카드의 사진 출처(작성자·사진 링크). 서버가 모르면 없거나 `null`. */
  attribution?: VenuePhotoAttribution | null;
  /** 저장 안 된 이름표의 매장 사진 여러 장(최대 6장). 서버가 아직 안 주면 없거나 `null`. */
  venue_photos?: VenuePhotos | null;
  venue_menu?: VenueMenu | null;
}

export interface NearbyEvent {
  image_url?: string | null;
  id: string;
  name: string;
  address: string | null;
  start_date: string;
  end_date: string;
  lat: number;
  lng: number;
  distance_m: number;
}

export interface NearbyEventsResponse {
  items: NearbyEvent[];
  source_url: string;
  status: 'available' | 'unconfigured' | 'unavailable';
}

export interface ListPlacesResponse {
  items: Place[];
  total: number;
  /** 페이지와 무관한 전체 개수(지도 배지 "성수동 12곳", #6). */
  matched?: number;
  /** bbox 안 장소들의 가장 흔한 동네. 모르면 null. */
  region_label?: string | null;
  next_offset?: number | null;
  filters: {
    tag: string | null;
    status: string | null;
    category: string | null;
    q: string | null;
    sort: string;
  };
}

// --------------------------------------------------------------------------- //
// 내 주변 가볼 곳 (issue #12)
// --------------------------------------------------------------------------- //
/** 저장 장소 + 현재 위치에서의 거리. 서버는 요청 좌표를 저장·에코하지 않는다. */
export interface NearbyPlace extends Place {
  distance_m: number;
  distance_label: string;
}

export interface NearbyPlacesResponse {
  items: NearbyPlace[];
  /** 실제로 내려준 개수(limit 적용 후). */
  total: number;
  /** 반경 안에서 찾은 전체 개수(limit 전). */
  matched: number;
  radius_m: number;
  status: 'before' | 'visited' | 'all';
  limit: number;
}

export interface NearbyPlacesQuery {
  radiusM?: number;
  status?: 'before' | 'visited' | 'all';
  limit?: number;
}

export interface MoodOption {
  key: string;
  label: string;
}

export interface PlaceStats {
  love?: number;
  ok?: number;
  skip?: number;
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
  /** 어떤 로그인 방식에 서버 키가 설정되어 있는지(비밀값 없이 bool 만). */
  auth_providers?: AuthProviders;
  /** 수익화 설정(issue #13). 서버가 주지 않는 예전 버전이면 없을 수 있다. */
  monetization?: MonetizationInfo;
  version: string;
}

/** `GET /api/meta.auth_providers` — 서버에 키가 설정된 로그인 방식. */
export interface AuthProviders {
  apple: boolean;
  google: boolean;
  kakao: boolean;
  naver: boolean;
}

/** 카카오·네이버 로그인 요청(인가 코드 방식). 코드 교환은 서버가 한다. */
export interface SocialLoginInput {
  code: string;
  redirectUri: string;
  /** 네이버는 필수, 카카오는 선택. */
  state?: string | null;
  displayName?: string | null;
  email?: string | null;
}

export interface MonetizationInfo {
  affiliate: {
    enabled: boolean;
    disclosure: string;
    providers: { provider: string; provider_label: string; env: string; configured: boolean; sample: string }[];
  };
  ad_free: {
    product_id: string;
    price_krw: number;
    price_label: string;
    test_mode: boolean;
    admob_enabled: boolean;
  };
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
  /** 세부 업종(베이커리·브런치 등) 칩(#45). */
  sub_category?: string | null;
  /** 동네 칩(#45). */
  region?: string | null;
  q?: string | null;
  sort?: 'recent' | 'rating' | 'name' | 'near';
  /** `sort=near`일 때 필수. 현재 위치 또는 지도 중심 좌표. */
  lat?: number | null;
  lng?: number | null;
  /** 지도에 보이는 영역 `서,남,동,북`(이 지역 재검색, #6). */
  bbox?: string | null;
  /** 개수만 받을 때(지도 배지). items 는 빈 배열. */
  count_only?: boolean;
  /** 메뉴 가격 상한(원). 예: 10000 → 1만원 이하 메뉴가 있는 곳(#55). */
  max_price?: number | null;
  /** 가격 칩 키(under_5000·under_10000·under_20000·under_30000). */
  price_filter?: string | null;
  /** `q`가 메뉴 이름에 걸린 곳만(#55). */
  menu_only?: boolean;
  limit?: number;
  offset?: number;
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
  /** 광고 제거 1회 결제를 적용한 계정인지(issue #13). */
  ad_free: boolean;
  /** 내 추천코드(`PN-AB3K`). 처음 추천 화면을 열 때 서버가 만든다. */
  referral_code?: string | null;
  created_at: string;
}

export interface AuthResponse {
  access_token: string;
  token_type: string;
  /** 액세스 토큰 유효 기간(초). 만료 전에 다시 로그인하거나 게스트 토큰을 갱신한다. */
  expires_in: number;
  user: AuthUser;
  /** 초대 링크로 가입했을 때만 붙는다(실패해도 로그인은 성공). */
  referral?: LoginReferralResult | null;
  party?: LoginPartyResult | null;
}

export interface MeResponse {
  user: AuthUser;
  stats: PlaceStats;
  /** 오늘의 AI 분석 한도(서버가 주지 않는 예전 빌드면 없을 수 있다). */
  ai_quota?: AiQuota;
}

export interface DeleteAccountResponse {
  deleted: boolean;
  user_id: string;
  /** Apple 계정이면 refresh_token 회수(/auth/revoke)까지 했는지. */
  apple_revoked?: boolean;
  /** 회수할 토큰이나 서버 키가 없어 건너뛰었는지. */
  apple_revoke_skipped?: boolean;
  places_deleted: number;
  /** 계정과 함께 폐기된 공유 링크 수. */
  collections_deleted: number;
  folders_deleted?: number;
  /** 계정과 함께 지운(내가 만든) 파티 수. */
  parties_deleted?: number;
  users_deleted: number;
}

/** 광고 제거 1회 결제 영수증 검증 결과. */
export interface AdFreeVerifyResponse {
  ad_free: boolean;
  verified: boolean;
  /** `test`는 개발용 테스트 결제, `store`는 App Store/Google Play 영수증 검증. */
  mode: 'test' | 'store';
  provider: string;
  product_id: string;
  /** Google Play 거래를 계정에 적용한 뒤 승인했는지(승인 불필요·미승인이면 null). */
  acknowledged?: boolean | null;
  user: AuthUser;
  message: string;
}

/** 광고 제거 결제를 이 계정에 묶는 값(StoreKit `appAccountToken`). */
export interface AppAccountTokenResponse {
  /** 계정마다 하나, 바뀌지 않는 UUID. 없으면 빈 문자열이 아니라 오류(401)다. */
  app_account_token: string;
}

/**
 * AI 분석 오늘의 한도 상태(`GET /api/billing/quota`, `me.ai_quota`).
 *
 * - `unlimited: true`(광고 제거 계정)이면 `limit`·`remaining`은 null이다.
 * - `limit` = `daily_free_limit` + `rewarded_bonus` × `rewarded_today`.
 */
export interface AiQuota {
  authenticated: boolean;
  ad_free: boolean;
  unlimited: boolean;
  /**
   * 공정사용 계정(평생 광고 제거·추천 7일 패스): 하루 한도는 남아 있지만 광고로 늘릴 수 없다.
   * 서버가 `limit`·`remaining`을 채워 주고 `rewards_left`는 0으로 보낸다(2026-12-24).
   */
  fair_use?: boolean;
  fair_use_daily_limit?: number | null;
  referral_pass?: boolean;
  day: string;
  used: number;
  limit: number | null;
  remaining: number | null;
  daily_free_limit: number;
  /** 악용 방지 상한(무료+보상을 더해도 넘지 않는다, 기본 30). */
  daily_hard_limit?: number;
  rewarded_bonus: number;
  rewarded_today: number;
  rewards_left: number;
  reward_max_per_day: number;
  reward_cooldown_seconds: number;
  reward_cooldown_left?: number;
  resets_at: string;
  resets_in_seconds: number;
}

export interface AiQuotaResponse {
  quota: AiQuota;
}

export interface RewardedQuotaResponse {
  granted: boolean;
  quota: AiQuota;
  message: string;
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
  /** 출시 초기 에디터 후보(사용자 저장이 모자라 순위 대신 보여 줄 때). */
  seed?: boolean;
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
  /** 순위 대신 에디터 후보를 채운 상태. */
  seeded?: boolean;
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

// --------------------------------------------------------------------------- //
// 공유 지도·코스 (issue #11)
// --------------------------------------------------------------------------- //
/** 공유 링크로 보이는 장소. 메모·별점은 공유자가 허용했을 때만 채워진다. */
export interface SharedCollectionPlace {
  id: string;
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
  /** 내 지도에 이미 있는지(통째로 담기에서 건너뛴다). */
  already_saved: boolean;
  my_place_id: string | null;
  note: string | null;
  rating: number | null;
  /** 공유자가 방문 배지를 켰을 때만 온다(#26). 기본은 null(비공개). */
  visited?: boolean | null;
  visit_verdict?: 'love' | 'ok' | 'skip' | null;
  /** 음식·분위기 사진(핀맵 보완). */
  photos: PlacePhoto[];
  photo_count: number;
  /** 핀별 하트 수와 내가 눌렀는지. */
  like_count: number;
  liked_by_me: boolean;
  /** 핀 한줄 코멘트(오래된 것부터 최대 20개). */
  comments: PlacePinComment[];
}

/** 공유 핀에 남긴 한줄 코멘트. 작성자의 계정 정보는 오지 않는다. */
export interface PlacePinComment {
  id: string;
  place_id: string;
  body: string;
  author_name: string;
  /** 작성자를 가리키는 익명 키(계정·닉네임 해시). '이 작성자 코멘트 숨기기'에 쓴다. */
  author_key: string;
  created_at: string;
  /** 신고가 쌓여 가려진 코멘트인지(내 글은 내 화면에 남는다). */
  hidden?: boolean;
  /** 내가 쓴 코멘트인지(로그인한 경우에만 판별된다). */
  mine: boolean;
}

/** 코멘트 신고 결과. 같은 사람은 여러 번 눌러도 한 번만 센다. */
export interface PinCommentReportResponse {
  reported: boolean;
  comment_id: string;
  report_count: number;
  hidden: boolean;
  duplicate: boolean;
}

/** 게스트 → 로그인 계정 이관 결과(장소·폴더·사진·코멘트·파티). */
export interface AccountLinkSummary {
  places_moved: number;
  places_merged: number;
  folders_moved: number;
  photos_moved: number;
  comments_moved: number;
  parties_moved: number;
  shared_maps_moved: number;
  likes_moved: number;
}

/** `POST /api/auth/link` 응답: 새 계정 토큰 + 이관 결과. */
export interface AccountLinkResponse extends AuthResponse {
  linked: AccountLinkSummary;
  guest_user_id: string;
}

/** 게스트 장소를 이어갈 새 계정의 자격 증명. 방식은 로그인과 같다. */
export interface AccountLinkInput {
  provider: 'apple' | 'google' | 'kakao' | 'naver';
  identityToken?: string | null;
  idToken?: string | null;
  authorizationCode?: string | null;
  code?: string | null;
  state?: string | null;
  redirectUri?: string | null;
  accessToken?: string | null;
  displayName?: string | null;
  email?: string | null;
  /** 현재 게스트 토큰(Authorization 헤더가 없을 때). */
  guestToken?: string | null;
}

export interface PinLikeResponse {
  place_id: string;
  like_count: number;
  liked_by_me: boolean;
}

export interface PinCommentResponse {
  comment: PlacePinComment;
  comments: PlacePinComment[];
  comment_count: number;
}

/** 공유 지도·코스. `items`는 만들기/열람 응답에만 온다(목록 요약에는 없다). */
export interface SharedCollection {
  slug: string;
  title: string;
  description: string | null;
  region: string | null;
  place_count: number;
  include_notes: boolean;
  /** '다녀옴 · 또 갈래요' 배지를 함께 공개했는지(#26). */
  include_visits?: boolean;
  view_count: number;
  clone_count: number;
  created_at: string;
  /** 앱 안에서 열 때 쓰는 경로(`/m/{slug}`). */
  url: string;
  /** 카카오톡·문자로 보낼 절대 주소. */
  share_url: string;
  /** 공유 링크에 ref id를 붙인 주소(서버가 준다). 옛 서버면 없다. */
  share_url_ref?: string;
  ref?: string;
  /** 앱 딥링크(`pinmap://m/{slug}`). */
  deep_link: string;
  /** 딥링크에 `?ref=`를 붙인 값(서버가 준다). 옛 서버면 없다. */
  deep_link_ref?: string;
  /** 이 지도를 만든 사람을 따라가는 중인지(#25). */
  following?: boolean;
  /** 내가 만든 지도인지. */
  mine?: boolean;
  items: SharedCollectionPlace[];
}

export type SharedCollectionSummary = Omit<SharedCollection, 'items'>;

export interface ListCollectionsResponse {
  items: SharedCollectionSummary[];
  total: number;
}

/** 공유 만들기. `place_ids`가 없으면 `tag`·`region`·`category` 필터(없으면 내 지도 전체). */
export interface CreateCollectionPayload {
  title: string;
  description?: string | null;
  region?: string | null;
  tag?: string | null;
  category?: Category | null;
  place_ids?: string[];
  include_notes?: boolean;
  /** '다녀옴 · 또 갈래요' 배지를 함께 공개(#26). 기본 비공개. */
  include_visits?: boolean;
}

export interface CloneCollectionResponse {
  slug: string;
  created_count: number;
  skipped_count: number;
  total: number;
  message: string;
  places: Place[];
}

export interface DeleteCollectionResponse {
  deleted: boolean;
  slug: string;
}

/** 핀 한줄 코멘트 삭제(쓴 사람 또는 공유 지도 주인만). */
export interface DeletePinCommentResponse {
  deleted: boolean;
  id: string;
}

// --------------------------------------------------------------------------- //
// 동선 짜기 (핀맵 보완: 저장한 곳 2곳 이상으로 코스 추천)
// --------------------------------------------------------------------------- //
export type RouteMode = 'walk' | 'car';

/** 출발지(현재 위치 또는 검색으로 고른 지점). 없으면 첫 번째 장소에서 출발한다. */
export interface RouteStartPoint {
  lat: number;
  lng: number;
  label?: string | null;
}

export interface RouteSegment {
  distance_m: number;
  distance_label: string | null;
  duration_min: number;
}

export interface RouteLeg extends RouteSegment {
  /** 출발지에서 첫 구간이면 null. */
  from_order: number | null;
  to_order: number;
  to_place_id: string;
}

export interface RouteStop {
  order: number;
  place_id: string;
  name: string;
  region: string | null;
  address: string | null;
  category: Category;
  lat: number;
  lng: number;
  segment_from_prev: RouteSegment;
  cumulative_distance_m: number;
  cumulative_duration_min: number;
  /** 그 장소로 바로 이어지는 카카오·네이버 길찾기 링크. */
  route_links: PlaceRouteLinks | null;
}

export interface RoutePlan {
  mode: RouteMode;
  mode_label: string;
  mode_hint: string;
  start: RouteStartPoint | null;
  stops: RouteStop[];
  legs: RouteLeg[];
  total: {
    distance_m: number;
    distance_label: string;
    duration_min: number;
    stop_count: number;
    return_to_start: boolean;
    return_leg: RouteSegment | null;
  };
  /** 지도에 그릴 순서 좌표 `[[lat, lng], …]`. */
  polyline: number[][];
  /** 고른 순서와 계산된 방문 순서가 다른지. */
  optimized: boolean;
  warning: string;
  generated_at: string;
}

export interface RoutePlanInput {
  placeIds: string[];
  start?: RouteStartPoint | null;
  mode?: RouteMode;
  returnToStart?: boolean;
}

// --------------------------------------------------------------------------- //
// 동선 실제 길찾기 (POST /api/routes/directions — 카카오 도보·대중교통·차)
// --------------------------------------------------------------------------- //
export type RouteDirectionsMode = 'walk' | 'transit' | 'car';

export interface RouteDirectionsStop {
  name: string;
  lat: number;
  lng: number;
}

export interface RouteDirectionsVehicle {
  name: string;
  type?: string | null;
}

/** 구간 안내 한 단계 — 도보 방향, 버스·지하철 노선·정류장·환승, 자동차 회전 안내. */
export interface RouteDirectionsStep {
  guidance: string;
  /** `walk` | `bus` | `subway` | `train` | `left` | `right` | `start` | `end` … */
  type: string;
  distance_m: number;
  duration_sec: number;
  /** 버스·지하철 정류장·역 이름(처음 → 끝). */
  stops?: string[];
  /** 버스 번호·지하철 노선명. */
  vehicles?: RouteDirectionsVehicle[];
}

export interface RouteDirectionsLeg {
  from_index: number;
  to_index: number;
  distance_m: number;
  duration_sec: number;
  /** 대중교통은 `버스+지하철 · 38분 · 환승 1회 · 1,550원`, 차는 택시·통행료 요약. */
  summary: string;
  steps: RouteDirectionsStep[];
  /** 지도에 그릴 실제 경로 `[[위도, 경도], …]`. */
  path: number[][];
  source?: string;
}

export interface RouteDirectionsFailedLeg {
  from_index: number;
  to_index: number;
  reason: string;
}

export interface RouteDirectionsResponse {
  mode: RouteDirectionsMode;
  mode_label: string;
  provider: string;
  status: 'ok' | 'partial' | 'limited';
  legs: RouteDirectionsLeg[];
  total: { distance_m: number; duration_sec: number; leg_count: number };
  failed_legs?: RouteDirectionsFailedLeg[];
  warning?: string | null;
  generated_at?: string;
}

export interface RouteDirectionsInput {
  mode: RouteDirectionsMode;
  stops: RouteDirectionsStop[];
}

// --------------------------------------------------------------------------- //
// AI 자연어 코스 추천 (POST /api/courses/recommend)
// ---------------------------------------------------------------------------

/** 서버가 돌려주는 테마 키. */
export type CourseTheme = 'date' | 'cafe' | 'food' | 'drinks' | 'walk';
/** 화면의 빠른 칩 라벨(요청의 `theme`). */
export type CourseThemeLabel = '데이트' | '카페투어' | '맛집탐방' | '저녁술집' | '혼자산책';

export interface CourseStop {
  order: number;
  /** 내가 저장한 곳이면 그 장소 id, 검색 결과면 null. */
  place_id: string | null;
  name: string;
  category: Category;
  address: string | null;
  region: string | null;
  lat: number;
  lng: number;
  /** 이미 내 지도에 있는 곳인지. false면 '한꺼번에 담기' 대상이다. */
  is_saved: boolean;
  /** `saved` | `kakao` | `naver` | `nominatim` … */
  source: string;
  source_url: string | null;
  segment_from_prev: RouteSegment;
  links: PlaceRouteLinks | null;
}

export interface Course {
  id: string;
  theme: CourseTheme;
  theme_label: string;
  title: string;
  description: string;
  /** `A → B → … 3곳` 한 줄 요약. */
  summary: string;
  stops: CourseStop[];
  total: {
    distance_m: number;
    distance_label: string;
    duration_min: number;
    stop_count: number;
    saved_count: number;
    new_count: number;
  };
  /** 지도에 그릴 순서 좌표 `[[lat, lng], …]`. */
  polyline: number[][];
  mode: RouteMode;
  mode_label: string;
}

export interface CourseRecommendInput {
  prompt: string;
  theme?: CourseThemeLabel | null;
  lat?: number | null;
  lng?: number | null;
  mode?: RouteMode;
  /** 만들 코스 수 2~3(기본 3). */
  limit?: number;
}

export interface CourseRecommendResponse {
  prompt: string;
  region: string | null;
  region_short: string | null;
  center: { lat: number; lng: number } | null;
  parsed: { themes: CourseTheme[]; moods: string[]; region_names: string[] };
  courses: Course[];
  count: number;
  saved_used: number;
  external_found: number;
  warnings: string[];
  warning: string;
  generated_at: string;
}

// --------------------------------------------------------------------------- //
// 장소 사진 (핀맵 보완: 음식·분위기 사진)
// --------------------------------------------------------------------------- //
export interface PlacePhotoUpload {
  data_base64: string;
  mime: 'image/jpeg' | 'image/png' | 'image/webp' | 'image/heic' | 'image/heif';
  caption?: string | null;
  width?: number | null;
  height?: number | null;
  /** 'visit'면 다녀왔어요 기록 사진으로 저장한다. */
  kind?: 'place' | 'visit';
}

export interface PlacePhotosResponse {
  photos: PlacePhoto[];
  photo_count: number;
  visit_photos?: PlacePhoto[];
  visit_photo_count?: number;
  photo?: PlacePhoto;
  deleted?: boolean;
  id?: string;
}

// --------------------------------------------------------------------------- //
// 캡처로 담기 (Central Save + 피드맵: 스크린샷 최대 10장)
// --------------------------------------------------------------------------- //
export interface CaptureImageInput {
  data_base64: string;
  mime: 'image/jpeg' | 'image/png' | 'image/webp' | 'image/heic' | 'image/heif';
  width?: number | null;
  height?: number | null;
  /** 캡처와 함께 붙여넣은 글(선택). 있으면 OCR 없이도 후보를 만든다. */
  text_hint?: string | null;
  name_hint?: string | null;
}

/** 캡처에서 상호명을 못 읽은 초안은 `name`이 null일 수 있다. */
export type CaptureDraft = Omit<DraftPlace, 'name'> & { name: string | null };

/** 캡처 한 장의 후보. `draft`는 저장 폼과 같은 모양이다. */
export interface CaptureExtractItem {
  index: number;
  draft: CaptureDraft;
  candidates: ExtractCandidate[];
  confidence: number;
  needs_review: string[];
  warnings: string[];
  text_read: string | null;
  /** 후보를 만든 단서: 붙여넣은 글 | 이미지 글자(비전·OCR) | 없음. */
  text_source: 'text_hint' | 'vision' | 'ocr' | 'none';
  has_name: boolean;
  photo: { mime: string; width: number | null; height: number | null };
  /** 오늘 무료 AI 횟수를 다 써서 이 캡처만 AI로 읽지 못했다(상호명을 넣으면 저장된다). */
  ai_limited?: boolean;
}

/** 캡처 일괄 읽기에서 AI 일일 한도에 막혔다는 신호(429 `ai_daily_limit_reached`와 같은 값). */
export interface AiLimitSignal {
  code: string;
  message?: string;
  remaining?: number;
  resets_at?: string;
  quota?: AiQuota;
}

export interface CaptureExtractResponse {
  provider: string;
  ocr_available: boolean;
  count: number;
  named_count: number;
  items: CaptureExtractItem[];
  warnings: string[];
  /** AI 한도에 막힌 캡처가 있으면 함께 온다(앱은 기존 AiQuotaSheet를 띄운다). */
  ai_limit?: AiLimitSignal | null;
}

/** 일괄 저장 항목: 장소 하나 + (선택) 캡처 원본 사진. */
export interface BatchPlaceItem {
  place: PlacePayload;
  photo?: PlacePhotoUpload | null;
}

export interface MultiExtractItem {
  draft: DraftPlace;
  confidence: number;
  warnings: string[];
  needs_review: string[];
}

export interface MultiExtractResponse {
  items: MultiExtractItem[];
  count: number;
  /** 12차 D: 서버가 찾은 전체 후보 수(잘린 목록과 별개). */
  total?: number;
  /** 아직 목록에 싣지 않은 후보 수. */
  remaining?: number;
  truncated?: boolean;
  /** 13차 P1-2: 이름·주소를 읽지 못해 목록에 없는 덩어리의 머리줄(더 보기에 보여 준다). */
  unreadable?: { label: string; reason?: string }[];
  unreadable_count?: number;
  reason: 'single' | null;
  source_platform: SourcePlatform | string;
  source_url: string | null;
}

export interface BatchCreateResponse {
  created: Place[];
  skipped: { index: number; place_id: string; name: string }[];
  failed: { index: number; code: string; message: string }[];
  count: number;
  skipped_count: number;
  failed_count: number;
  total: number;
}

// --------------------------------------------------------------------------- //
// 파티(모임) 공동 지도 · 투표 · 취향 매칭
// --------------------------------------------------------------------------- //
/** 겹친 한 곳(나와 상대가 같은 가게). 상대의 저장 id 는 서버가 채워 준다. */
export interface PartyOverlapPlace {
  name: string;
  region: string | null;
  category: Category | null;
  lat: number | null;
  lng: number | null;
  /** `same_place`(같은 가게) | `nearby`(100m 안). */
  match_type: 'same_place' | 'nearby';
  distance_m: number | null;
  my_place_id: string | null;
  /** 서버는 더 이상 내려주지 않는다(상대 장소 id 는 응답에서 뺐다). 예전 응답 호환용. */
  their_place_id?: string | null;
}

/** 취향 매칭률: 겹침 ÷ 합집합(자카드). */
export interface PartyMatch {
  overlap_count: number;
  match_percent: number;
  overlap_places: PartyOverlapPlace[];
}

export interface PartyMember {
  /** 파티 안에서만 통하는 멤버 id(강퇴 API용). 계정 id 는 내려오지 않는다. */
  member_id: string;
  name: string;
  joined_at: string;
  is_owner: boolean;
  is_me: boolean;
  /** 나와 이 멤버의 매칭(로그인 전이면 null). */
  match: PartyMatch | null;
}

/** 파티 후보 한 곳. 다른 사람이 올린 곳은 `place_id`가 null 이다. */
export interface PartyItem {
  id: string;
  place_id: string | null;
  name: string;
  region: string | null;
  address: string | null;
  category: Category;
  lat: number | null;
  lng: number | null;
  note: string | null;
  added_by_name: string;
  mine: boolean;
  has_coords: boolean;
  vote_count: number;
  voted_by_me: boolean;
  /** 1부터(득표순). 1·2·3등 배지에 쓴다. */
  rank: number;
  created_at: string;
}

export interface PartySummary {
  id: string;
  invite_code: string;
  title: string;
  /** 파티 테마(데이트·친구·가족·회사·여행·기타). 예전 파티는 null. */
  theme: string | null;
  memo: string | null;
  meet_date: string | null;
  /** 여행처럼 여러 날이면 끝나는 날(YYYY-MM-DD). 하루짜리는 null. */
  end_date: string | null;
  created_at: string;
  member_count: number;
  place_count: number;
  is_member: boolean;
  deep_link: string;
  /** 카톡 미리보기가 뜨는 웹 초대 페이지(서버가 host 기준으로 만든다). */
  share_url?: string | null;
  /** 초대 링크에 ref id를 붙인 주소(서버가 준다). */
  share_url_ref?: string | null;
  ref?: string | null;
  /** 카톡·문자에 그대로 붙이는 초대 문구(웹 주소 포함). */
  share_text: string;
  /** 추억: 후보 장소에 붙은 사진(새 업로드 없이 기존 사진 재사용). */
  cover_photo: PlacePhoto | null;
  photo_count: number;
  /** 득표 1등 후보(없으면 null). 지난 파티 한 줄에 쓴다. */
  top_place: { name: string; category: string; vote_count: number } | null;
}

export interface PartyViewer {
  authenticated: boolean;
  is_member: boolean;
  can_vote: boolean;
}

export interface PartyDetail extends PartySummary {
  /** 후보·투표·멤버·날짜가 바뀌면 달라지는 지문(#23 실시간 갱신). */
  revision?: string;
  viewer: PartyViewer;
  members: PartyMember[];
  items: PartyItem[];
  /** 파티 사진 그리드(최대 12장). 비멤버에게는 빈 목록. */
  photos: PlacePhoto[];
  /** 나와 다른 멤버 전원의 매칭(로그인 전이면 null). */
  match: PartyMatch | null;
  /** 아직 참여하지 않은 사람에게 보내는 미리보기(메모·날짜·참가자·사진이 숨겨져 있다). */
  preview?: boolean;
  /** 멤버에게만 주는 캘린더(.ics) 주소 — 1시간짜리 서명 티켓이 붙어 있다. */
  calendar_url?: string | null;
}

/** 아직 참여하지 않은 사람이 보는 파티 미리보기(멤버 전용 필드가 비어 있다). */
export interface PartyPreview {
  title: string;
  theme?: string | null;
  invite_code: string;
  member_count: number;
  place_count: number;
  is_member: false;
  preview: true;
  items: Array<Pick<PartyItem, 'id' | 'name' | 'region' | 'category' | 'vote_count' | 'rank'>>;
}

export interface PartyListResponse {
  items: PartySummary[];
  total: number;
}

export interface CreatePartyPayload {
  /** 비우면 서버가 테마 기반 `데이트 파티` 또는 만든 날 기준 `12월 2일 파티`로 채운다. */
  title?: string | null;
  theme?: string | null;
  memo?: string | null;
  meet_date?: string | null;
  end_date?: string | null;
}

/** 파티 이름·만나는 날·메모·테마 고치기(보낸 값만 바뀐다). */
export interface UpdatePartyPayload {
  title?: string | null;
  theme?: string | null;
  memo?: string | null;
  meet_date?: string | null;
  end_date?: string | null;
}

/** 파티 수정 응답(파티 상세 + updated). */
export interface PartyUpdateResponse extends PartyDetail {
  updated: boolean;
}

export interface AddPartyPlacePayload {
  place_id?: string | null;
  name?: string | null;
  region?: string | null;
  address?: string | null;
  category?: Category;
  lat?: number | null;
  lng?: number | null;
  note?: string | null;
}

export interface PartyVoteResponse {
  item_id: string;
  vote_count: number;
  voted_by_me: boolean;
  items: PartyItem[];
  message: string;
}

/** 파티 후보 올리기 응답(파티 상세 + created/message). */
export interface PartyPlaceResponse extends PartyDetail {
  created: boolean;
  message: string;
}

/** 파티 합류 응답. */
export interface PartyJoinResponse extends PartyDetail {
  joined: boolean;
  message: string;
}

// --------------------------------------------------------------------------- //
// 추천코드(레퍼럴)
// --------------------------------------------------------------------------- //
export interface ReferralReward {
  label: string;
  days: number;
  status: 'active' | 'none';
  active_until: string | null;
}

export interface ReferralSummary {
  /** 내 코드(`PN-AB3K`). */
  code: string;
  invited_count: number;
  /** 내가 넣은 친구 코드(없으면 null). */
  applied_code: string | null;
  reward: ReferralReward;
  share_text: string;
  deep_link: string;
  invite_url: string;
}

export interface ReferralApplyResponse extends ReferralSummary {
  applied: true;
  message: string;
  user: AuthUser;
}

/** 앱 첫 실행 어트리뷰션 — 공유 링크 ref를 한 번 보낸 결과(횟수만 센다). */
export interface FirstOpenAttributionResponse {
  recorded: boolean;
  kind: 'app_open';
  ref: string;
  count: number;
}

/** 로그인 응답에 함께 오는 초대 처리 결과(실패해도 로그인은 성공). */
export interface LoginReferralResult {
  applied: boolean;
  reason?: string;
  message?: string;
  code?: string | null;
  reward?: ReferralReward;
}

export interface LoginPartyResult {
  joined: boolean;
  reason?: string;
  message?: string;
  id?: string;
  invite_code?: string;
  title?: string;
}


export type MapFolderItem = Pick<Place, 'id' | 'name' | 'category' | 'region' | 'photos' | 'lat' | 'lng'>;

/** 폴더 대표 색 이름(서버 `FOLDER_COLORS`와 같은 값). 실제 색은 앱 테마가 정한다. */
export type FolderColor =
  | 'peanut'
  | 'peach'
  | 'rose'
  | 'lavender'
  | 'sky'
  | 'mint'
  | 'olive'
  | 'slate';

export type FolderRole = 'owner' | 'editor' | null;

export interface MapFolder<Item = Place> {
  id: string;
  title: string;
  emoji: string | null;
  color?: FolderColor | null;
  place_count: number;
  place_ids: string[];
  created_at: string;
  updated_at: string;
  share_code: string | null;
  share_url: string | null;
  /** 공유 링크에 ref id를 붙인 주소(서버가 준다). 옛 서버면 없다. */
  share_url_ref?: string | null;
  deep_link: string | null;
  /** 'owner' 내가 만든 폴더 · 'editor' 초대받아 함께 편집하는 폴더. */
  role?: FolderRole;
  is_owner?: boolean;
  member_count?: number;
  /** 목록·상세 응답에 함께 오는 대표 사진 최대 3장(폴더 카드 콜라주). 없는 응답도 있다. */
  preview_photos?: PlacePhoto[];
  items: Item[];
}

export interface FolderUpdatePayload {
  title?: string;
  emoji?: string | null;
  color?: FolderColor | null;
}

export interface FolderCreatePayload extends FolderUpdatePayload {
  title: string;
  place_ids?: string[];
}

export interface SharedFolderItem extends Pick<Place,
  'name' | 'region' | 'address' | 'category' | 'summary' | 'ai_summary' | 'tags' | 'lat' | 'lng' |
  'route_links' | 'affiliate'> {
  menu: MenuItem[];
  coord: CoordAccuracy | null;
  photos: Omit<PlacePhoto, 'caption' | 'byte_size'>[];
  already_saved?: boolean;
}

export interface SharedFolder {
  title: string;
  emoji: string | null;
  color?: FolderColor | null;
  place_count: number;
  items: SharedFolderItem[];
  shared_by: null;
  role?: FolderRole;
  joined?: boolean;
  can_edit?: boolean;
  member_count?: number;
}

export interface FolderJoinResponse extends SharedFolder {
  id: string;
  joined: true;
  role: Exclude<FolderRole, null>;
  message: string;
  items: SharedFolderItem[];
}

export interface FolderShare {
  share_code: string;
  share_url: string;
  /** 공유 링크에 ref id를 붙인 주소(서버가 준다). 옛 서버면 없다. */
  share_url_ref?: string | null;
  ref?: string | null;
  deep_link: string;
  share_text: string;
  /** 같은 링크로 친구·연인이 함께 담는다는 안내. */
  join_text?: string;
  place_count: number;
  title: string;
  emoji: string | null;
  color?: FolderColor | null;
}

export interface FolderImportResponse {
  created_count: number;
  skipped_count: number;
  total: number;
  message: string;
  places: Place[];
}

// 공유 분석은 장소 저장과 분리된, 사용자 소유의 지속 작업이다.
export type PlaceAnalysisStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'canceled';
export interface PlaceAnalysisJob {
  id: string;
  idempotency_key: string;
  url: string | null;
  text: string;
  status: PlaceAnalysisStatus;
  attempts: number;
  result: ExtractResponse | null;
  error: { code: string; message: string } | null;
  created_at: string;
  updated_at: string;
  saved_place_id: string | null;
  /** 공유 시트에서 바로 고른 폴더(있으면 저장할 때 그 폴더에 담는다). */
  folder_id?: string | null;
}
export interface PublicAuthConfig {
  providers: { apple: boolean; kakao: boolean; naver: boolean; google: boolean };
  client_ids: { kakao: string | null; naver: string | null; google: string | null };
}

export interface StartPlaceAnalysisInput {
  manual_save?: boolean;
  /** iOS 공유 확장 대기 큐 재전송: 서버가 확실한 장소를 바로 저장하도록 알린다. */
  source?: 'ios_share';
  url?: string | null;
  text?: string | null;
  idempotency_key: string;
  folder_id?: string | null;
  /** 공유 시트의 '새 폴더 만들기'로 적은 이름(선택). 서버가 그 이름의 폴더를 만든다(2026-12-21). */
  new_folder_name?: string | null;
}
export interface PlaceAnalysisResponse { job: PlaceAnalysisJob; duplicate?: boolean }
export interface PlaceAnalysisListResponse { items: PlaceAnalysisJob[]; total: number }
export interface PlaceAnalysisSaveResponse { place: Place; created: boolean; folder?: Pick<MapFolder, 'id' | 'title' | 'color'> }

// --------------------------------------------------------------------------- //
// 3단계(재밌음·바이럴): 장소 1곳 공유·나의 기록·테마·발견·친구
// --------------------------------------------------------------------------- //
/** `POST /api/places/{id}/share` — 장소 1곳 공유 링크(#20). */
export interface PlaceShare {
  slug: string;
  url: string;
  share_url: string;
  /** 공유 링크에 실을 ref id를 붙인 주소(서버가 준다). 옛 서버면 없다. */
  share_url_ref?: string;
  /** 이 공유물의 ref id(`p-<slug>` 등). */
  ref?: string;
  deep_link: string;
  /** 딥링크에 `?ref=`를 붙인 값(서버가 준다). 옛 서버면 없다. */
  deep_link_ref?: string;
  /** 카카오톡 미리보기 카드(1200×630). */
  card_url: string;
  /** 인스타 스토리 카드(1080×1920, #21). */
  story_url: string;
  name: string;
  region: string | null;
  address: string | null;
  category: Category;
  summary: string | null;
  tags: string[];
  menus: MenuItem[];
  lat: number | null;
  lng: number | null;
  has_coords: boolean;
  coord_label: string;
  note: string | null;
  rating: number;
  /** 공유자가 방문 배지를 켰을 때만 값이 있다. */
  visited: boolean | null;
  visit_verdict: 'love' | 'ok' | 'skip' | null;
  include_notes: boolean;
  include_visits: boolean;
  place_count: number;
  view_count: number;
  created_at: string | null;
  photo_ids: string[];
  photo_count: number;
}

export interface PlaceShareOptions {
  include_notes?: boolean;
  include_visits?: boolean;
}

/** 나의 기록(#19). */
export interface RecordCount {
  name: string;
  count: number;
  visited: number;
}

export interface RecordMonth {
  month: string;
  count: number;
}

export interface RecordVisitedPlace {
  place: Place;
  visited_at: string | null;
  visit_verdict: 'love' | 'ok' | 'skip' | null;
  visit_note: string | null;
}

export interface RecordsResponse {
  totals: { total: number; saved: number; visited: number; love: number; ok: number; skip: number; again: number };
  top_regions: RecordCount[];
  top_categories: RecordCount[];
  monthly_visits: RecordMonth[];
  monthly_saved: RecordMonth[];
  recent_visits: RecordVisitedPlace[];
  share_text: string;
}

/** 계절·큐레이션 테마 카드(#29). */
export interface DiscoverTheme {
  id: string;
  title: string;
  emoji: string;
  subtitle: string;
  accent: string | null;
  seasonal: boolean;
  region: string | null;
}

export interface ThemesResponse {
  month: number;
  themes: DiscoverTheme[];
}

/** 테마·발견 카드 한 곳. `key`가 있으면 랭킹 1탭 담기를 쓸 수 있다. */
export interface DiscoveryPlace extends Place {
  reason: string;
  source: 'saved' | 'public' | 'taste';
  key: string | null;
  save_count: number;
  already_saved: boolean;
  my_place_id: string | null;
}

export interface ThemeDetailResponse extends DiscoverTheme {
  items: DiscoveryPlace[];
  total: number;
}

export interface TasteProfile {
  loved_count: number;
  tags: string[];
  categories: string[];
  regions: string[];
}

export interface TasteRecommendationItem {
  place: Place;
  reason: string;
  source: string;
}

export interface TasteResponse {
  profile: TasteProfile;
  items: TasteRecommendationItem[];
  total: number;
  message: string | null;
}

export interface FriendSummary {
  name: string | null;
  followed_at: string;
  shared_count: number;
  latest_slug: string | null;
  latest_title: string | null;
  latest_at: string | null;
}

export interface FriendFeedItem {
  title: string;
  slug: string;
  owner_name: string | null;
  region: string | null;
  place_count: number;
  created_at: string;
  share_url?: string | null;
}

export interface FriendsResponse {
  items: FriendSummary[];
  total: number;
}

export interface FriendsFeedResponse {
  items: FriendFeedItem[];
  total: number;
}

/** 둘러보기 피드(#48·#50). */
export interface DiscoverFeedResponse {
  themes: DiscoverTheme[];
  hot: DiscoveryPlace[];
  new: DiscoveryPlace[];
  nearby: DiscoveryPlace[];
  taste: TasteRecommendationItem[];
  taste_profile: TasteProfile;
  friends: FriendFeedItem[];
  friend_count: number;
  generated_at: string;
}

// --------------------------------------------------------------------------- //
// 앱 '의견 보내기'(2026-12-17) — 버그 제보 · 기능 제안 · 기타 한 줄
// --------------------------------------------------------------------------- //
export type FeedbackCategory = 'bug' | 'idea' | 'etc';

export interface FeedbackPayload {
  category: FeedbackCategory;
  message: string;
  /** 앱 버전·빌드·플랫폼은 서버가 '어느 빌드에서 왔는지'만 알게 함께 보낸다. */
  app_version?: string | null;
  build?: string | null;
  platform?: string | null;
}

export interface FeedbackResponse {
  ok: boolean;
  id: string;
  created_at: string;
}
