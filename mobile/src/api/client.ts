import type {
  AccountLinkInput,
  VenuePhotoAttribution,
  VenuePhotos,
  OpeningHours,
  AccountLinkResponse,
  AddPartyPlacePayload,
  AdFreeVerifyResponse,
  AppAccountTokenResponse,
  AiQuotaResponse,
  RewardedQuotaResponse,
  AuthResponse,
  PublicAuthConfig,
  BatchCreateResponse,
  BatchPlaceItem,
  CaptureExtractResponse,
  CaptureImageInput,
  Category,
  MapFolder,
  MapFolderItem,
  MapSymbolPlace,
  MapSymbolResult,
  MapSymbolTap,
  SharedFolder,
  FolderShare,
  FolderImportResponse,
  FolderJoinResponse,
  MultiExtractResponse,
  FeedbackPayload,
  FirstOpenAttributionResponse,
  FeedbackResponse,
  FolderCreatePayload,
  FolderUpdatePayload,
  CloneCollectionResponse,
  CourseRecommendInput,
  CourseRecommendResponse,
  CreateCollectionPayload,
  CreatePartyPayload,
  DeleteAccountResponse,
  DeleteCollectionResponse,
  DeletePinCommentResponse,
  ExtractResponse,
  HealthResponse,
  ListPlacesQuery,
  ListPlacesResponse,
  MeResponse,
  MetaResponse,
  NearbyPlacesQuery,
  NearbyPlacesResponse,
  NearbyEventsResponse,
  OpeningHoursResponse,
  OutboundEventResponse,
  OutboundEventType,
  PartyDetail,
  PartyJoinResponse,
  PartyListResponse,
  PartyPlaceResponse,
  PartyUpdateResponse,
  PartyVoteResponse,
  PinCommentReportResponse,
  PinCommentResponse,
  PinLikeResponse,
  Place,
  PlaceShare,
  PlaceShareOptions,
  RecordsResponse,
  DiscoverFeedResponse,
  ThemeDetailResponse,
  ThemesResponse,
  TasteResponse,
  FriendsResponse,
  FriendsFeedResponse,
  PlaceAnalysisResponse,
  PlaceAnalysisListResponse,
  PlaceAnalysisSaveResponse,
  StartPlaceAnalysisInput,
  PlacePatch,
  PlacePayload,
  PlacePhotosResponse,
  PlacePhotoUpload,
  PlaceSearchResponse,
  RankingsQuery,
  ReferralApplyResponse,
  ReferralSummary,
  RankingsResponse,
  ListCollectionsResponse,
  RankingSaveResponse,
  RecommendationsResponse,
  RoutePlan,
  RoutePlanInput,
  SharedCollection,
  SocialLoginInput,
  UpdatePartyPayload,
  VenueMenu,
  VenueBundle,
  VenueBundlesResponse,
} from './types';
import { track, trackOnce } from '../services/analytics';
import { ERROR_COPY, friendlyErrorFor } from '../utils/userCopy';
import { normalizeSearchText } from '../utils/placeSearch';

/**
 * 분석(PostHog)용 짧은 실패 사유.
 * 오류 메시지 전문·링크·검색어는 **절대 싣지 않는다** — 상태 코드만 짧게 남긴다.
 */
function failureReason(error: unknown): string {
  const status = (error as { status?: unknown } | null)?.status;
  if (typeof status === 'number' && status > 0) return `http_${status}`;
  return 'network';
}

/** fetch 를 그대로 쓰지 않고 최소한의 모양만 의존한다(테스트에서 가짜 구현 주입). */
export interface HttpResponseLike {
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null } | null;
  text(): Promise<string>;
}

export interface RequestInitLike {
  method: string;
  headers: Record<string, string>;
  body?: string;
  signal?: AbortSignal;
}

export type FetchLike = (url: string, init: RequestInitLike) => Promise<HttpResponseLike>;

export interface ApiClientOptions {
  baseUrl: string;
  /** 기본 15초. 추출은 인스타 메타 조회 때문에 조금 길게 잡는다. */
  timeoutMs?: number;
  fetchImpl?: FetchLike;
  /** 기기에 저장해 둔 토큰을 돌려주는 함수(키체인·SecureStore). `setAccessToken`보다 우선순위가 낮다. */
  tokenProvider?: () => string | null | undefined;
  /** 401 이 왔을 때(토큰 만료·계정 삭제) 로그인 화면으로 돌리기 위한 훅. */
  onUnauthorized?: UnauthorizedHandler;
}

/** 401 응답을 받았을 때 부른다. 앱은 세션을 지우고 로그인 화면으로 전환한다. */
export type UnauthorizedHandler = (error: ApiError) => void;

export interface AuthOptions {
  /** Sign in with Apple/Google이 처음 로그인 때만 주는 이름(선택). */
  displayName?: string | null;
  email?: string | null;
  /** Sign in with Apple 의 authorizationCode. 서버가 refresh_token 으로 바꿔 계정 삭제 때 회수한다. */
  authorizationCode?: string | null;
  signal?: AbortSignal;
}

export interface RequestOptions {
  signal?: AbortSignal;
}

/** 지도 보이는 영역(경도·위도). `bbox=서,남,동,북` 으로 보낸다. */
export interface MapBounds {
  west: number;
  south: number;
  east: number;
  north: number;
}

export interface ExtractInput {
  url?: string | null;
  text?: string | null;
  save?: boolean;
}

/** 캡처 일괄 담기: 이미지 1~10장(서버가 형식·2MB를 다시 확인한다). */
export interface CaptureExtractInput {
  captures: CaptureImageInput[];
}

// Render 무료 플랜은 잠든 서버를 깨우는 첫 요청이 17초 안팎 걸린다(실서버 실측 17.4초).
// 15초였을 때는 콜드 스타트 직후 앱이 늘 실패해 25초로 올린다.
const DEFAULT_TIMEOUT_MS = 25_000;
// 캡처는 10장까지 보낼 수 있고 서버가 장당 비전 읽기(최대 8초)를 한다. 25초로는
// 4장부터 이미 늦어 실패 화면이 떴다(5차 점검 F2). 이 요청만 넉넉히 기다린다.
const CAPTURE_TIMEOUT_MS = 60_000;
/** 연결이 끊긴 것인지 확인하기까지, 첫 실패 뒤 다시 보내기 전에 쉬는 시간(ms). */
const NETWORK_RETRY_DELAY_MS = 350;
/** 첫 실패가 이보다 빨리 났으면 '잠깐 흔들림'으로 보고 한 번 더 보낸다(느린 실패는 오프라인으로 본다). */
const NETWORK_RETRY_WINDOW_MS = 2_500;

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryAfterSec: number | null;
  readonly fields: unknown[] | null;
  /** 서버 오류 본문의 나머지 값(예: `ai_daily_limit_reached`의 `remaining`·`resets_at`·`quota`). */
  readonly details: Record<string, unknown> | null;

  constructor(
    message: string,
    options: {
      status?: number;
      code?: string;
      retryAfterSec?: number | null;
      fields?: unknown[] | null;
      details?: Record<string, unknown> | null;
      cause?: unknown;
    } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'ApiError';
    this.status = options.status ?? 0;
    this.code = options.code ?? 'unknown';
    this.retryAfterSec = options.retryAfterSec ?? null;
    this.fields = options.fields ?? null;
    this.details = options.details ?? null;
  }

  get isNetworkError(): boolean {
    return this.code === 'network_error' || this.code === 'transient_network' || this.code === 'timeout';
  }

  get isRateLimited(): boolean {
    return this.status === 429 || this.code === 'rate_limited';
  }

  /** 토큰이 없거나 만료·위조된 경우. 화면에서는 로그인 화면으로 돌리면 된다. */
  get isUnauthorized(): boolean {
    return this.status === 401 || this.code === 'unauthorized' || this.code === 'token_expired';
  }
}

/**
 * 우리가 쓴 안내 문장인가(그대로 보여 줄 수 있는가).
 *
 * 2026-12-17 AI 테스터 제보: iOS 키체인 오류
 * (`Calling the 'setValueWithKeyAsync' function has failed …`) 같은 **네이티브 원문**이
 * 화면 빨간 오류 박스에 그대로 떴다. 사용자에게 기술 원문은 정보가 아니라 소음이다.
 * 그래서 한글이 들어 있고, 스택·함수 호출·파일 경로 같은 기술 흔적이 없는 짧은 문장만
 * 그대로 쓰고 나머지는 사람 말로 감싼다.
 */
export function isUserFacingMessage(message: string): boolean {
  const text = (message || '').trim();
  if (!text || text.length > 140) return false;
  if (!/[가-힣]/.test(text)) return false;
  if (/[\r\n\t]/.test(text)) return false;
  if (/(?:Error|Exception|undefined|null|at .+:\d|Keychain|TurboModule|NativeModule|setValue|getValue)/i.test(text)) {
    return false;
  }
  // `foo(` 처럼 코드 호출 모양이 섞이면 기술 문장으로 본다.
  if (/[A-Za-z_][A-Za-z0-9_]*\(/.test(text)) return false;
  if (/\.(?:tsx?|jsx?|m|mm|swift|java|kt):\d/.test(text)) return false;
  return true;
}

/** 기술 원문을 감싼 기본 안내(사용자가 다음에 할 일만 말한다). */
export const GENERIC_ERROR_MESSAGE = '잠시 후 다시 시도해 주세요. 계속되면 앱을 다시 열어 주세요.';

/** 화면에 그대로 보여 줄 수 있는 한 문장으로 바꾼다. */
export function toUserMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.isRateLimited && error.retryAfterSec) {
      return `${error.message} (${error.retryAfterSec}초 뒤 다시 시도)`;
    }
    // 연결·시간초과·서버 오류는 코드의 기술 문장 대신 사람 말을 쓴다.
    return friendlyErrorFor(error.code, error.status) ?? error.message;
  }
  if (error instanceof Error && isUserFacingMessage(error.message)) return error.message;
  if (typeof error === 'string' && isUserFacingMessage(error)) return error.trim();
  return GENERIC_ERROR_MESSAGE;
}

function buildQuery(params: Record<string, unknown>): string {
  const pairs: string[] = [];
  for (const [key, value] of Object.entries(params)) {
    if (value === null || value === undefined || value === '') continue;
    pairs.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
  }
  return pairs.length ? `?${pairs.join('&')}` : '';
}

interface ErrorBody {
  error?: { code?: string; message?: string; fields?: unknown[] } & Record<string, unknown>;
}

export interface ApiClient {
  getPublicAuthConfig(options?: RequestOptions): Promise<PublicAuthConfig>;
  readonly baseUrl: string;
  /** 이후 모든 요청에 `Authorization: Bearer <token>`을 붙인다. `null`이면 제거. */
  setAccessToken(token: string | null): void;
  getAccessToken(): string | null;
  /** 401 처리 훅 등록(issue #4). `null` 이면 해제. */
  setUnauthorizedHandler(handler: UnauthorizedHandler | null): void;
  health(options?: RequestOptions): Promise<HealthResponse>;
  meta(options?: RequestOptions): Promise<MetaResponse>;
  listPlaces(query?: ListPlacesQuery, options?: RequestOptions): Promise<ListPlacesResponse>;
  /** 지도 보이는 영역 안의 내 저장 장소 개수·동네(이 지역 재검색 배지, #6). */
  countPlacesInBounds(
    bounds: MapBounds,
    options?: RequestOptions & { filters?: Pick<ListPlacesQuery, 'status' | 'tag' | 'category' | 'sub_category' | 'region' | 'price_filter'> },
  ): Promise<{ matched: number; region_label: string | null }>;
  /** 여러 장소의 영업시간을 한 번에("지금 영업 중" 필터, #44). 키가 없으면 `available: false`. */
  placeOpeningHours(
    placeIds: string[],
    options?: RequestOptions,
  ): Promise<{ available: boolean; items: Record<string, OpeningHours | null> }>;
  /** 여러 장소를 한 번에 지운다(#11 다중 선택). */
  batchDeletePlaces(
    placeIds: string[],
    options?: RequestOptions,
  ): Promise<{ deleted: string[]; missing: string[]; count: number }>;
  /**
   * 내 저장 장소 중 현재 위치 반경 안의 곳을 가까운 순으로(issue #12).
   * 좌표는 조회에만 쓰고 서버에 저장되지 않는다.
   */
  getNearbyPlaces(
    lat: number,
    lng: number,
    radiusM?: number,
    options?: RequestOptions & { status?: NearbyPlacesQuery['status']; limit?: number },
  ): Promise<NearbyPlacesResponse>;
  createPlace(payload: PlacePayload, options?: RequestOptions & { reuseExisting?: boolean; allowDuplicate?: boolean; skipGeocode?: boolean }): Promise<Place>;
  getPlace(id: string, options?: RequestOptions): Promise<Place>;
  getVenuePhoto(id: string, options?: RequestOptions): Promise<{ photo_path: string | null; attribution?: VenuePhotoAttribution | null }>;
  /** 상세 사진 갤러리(최대 6장). 네이버 → 구글, 없으면 null. */
  getVenuePhotos(id: string, options?: RequestOptions): Promise<{ venue_photos: VenuePhotos | null }>;
  getVenueMenu(id: string, options?: RequestOptions): Promise<{ venue_menu: VenueMenu | null }>;
  /** 오늘 영업 중/휴무·주간 영업시간. 정보가 없으면 `opening_hours: null`. */
  getOpeningHours(id: string, options?: RequestOptions): Promise<OpeningHoursResponse>;
  /** 사진·메뉴·영업시간을 **한 요청**으로(2026-12-13 초스피드). `ready`가 false면 서버가 아직 채우는 중. */
  getVenueBundle(id: string, options?: RequestOptions): Promise<VenueBundle>;
  /** 지도에 보이는 핀 여러 곳의 가게 자료를 한 요청으로 미리 받아 둔다(최대 40곳, 서버가 6곳까지 채움). */
  prewarmVenues(placeIds: string[], options?: RequestOptions): Promise<VenueBundlesResponse>;
  refreshPlaceSourcePhoto(id: string, options?: RequestOptions): Promise<{ source_photo_url: string | null }>;
  updatePlace(id: string, patch: PlacePatch, options?: RequestOptions): Promise<Place>;
  deletePlace(id: string, options?: RequestOptions): Promise<{ deleted: boolean; id: string }>;
  /** 장소 1곳 공유 링크를 만든다(#20). 같은 범위로 다시 부르면 같은 링크. */
  sharePlace(id: string, options?: RequestOptions & PlaceShareOptions): Promise<PlaceShare>;
  /** 공유된 장소 하나를 연다(로그인 없이). */
  getSharedPlace(slug: string, options?: RequestOptions): Promise<PlaceShare>;
  /** 공유 폐기(소유자만). */
  deleteSharedPlace(slug: string, options?: RequestOptions): Promise<{ deleted: boolean; slug: string }>;
  /** 나의 기록(#19): 저장·방문·또 갈래요와 동네/카테고리/월별 분포. */
  records(options?: RequestOptions): Promise<RecordsResponse>;
  /** 계절·큐레이션 테마 목록(#29). 이번 달 테마가 앞에 온다. */
  themes(month?: number | null, options?: RequestOptions): Promise<ThemesResponse>;
  /** 테마 하나에 맞는 장소. 내 저장 장소 + 공개 장소. */
  themePlaces(themeId: string, limit?: number, options?: RequestOptions): Promise<ThemeDetailResponse>;
  /** '또 갈래요' 취향 재추천(#57). */
  tasteRecommendations(limit?: number, options?: RequestOptions): Promise<TasteResponse>;
  /** 둘러보기 피드(#48·#50): 테마·핫플·새 곳·내 주변·또 갈래요·친구 지도. */
  discover(
    query?: { lat?: number | null; lng?: number | null; limit?: number },
    options?: RequestOptions,
  ): Promise<DiscoverFeedResponse>;
  /** 따라가는 사람들(#25). */
  friends(options?: RequestOptions): Promise<FriendsResponse>;
  /** 친구들이 공개한 공유 지도. */
  friendsFeed(limit?: number, options?: RequestOptions): Promise<FriendsFeedResponse>;
  /** 공유 지도를 만든 사람을 따라간다. */
  followCollection(slug: string, options?: RequestOptions): Promise<{ following: boolean; name: string | null; message?: string }>;
  /** 따라가기를 그만둔다. */
  unfollowCollection(slug: string, options?: RequestOptions): Promise<{ following: boolean; removed: boolean }>;
  /** 파티 약속을 캘린더에 추가하는 주소(.ics, #24). 브라우저로 열면 캘린더 앱이 뜬다. */
  partyCalendarUrl(code: string): string;
  /** 앱 '의견 보내기' — 한 줄 피드백을 서버에 쌓는다(로그인 전에도 보낼 수 있다). */
  sendFeedback(payload: FeedbackPayload, options?: RequestOptions): Promise<FeedbackResponse>;
  extractPlace(input: ExtractInput, options?: RequestOptions): Promise<ExtractResponse>;
  startPlaceAnalysis(input: StartPlaceAnalysisInput, options?: RequestOptions): Promise<PlaceAnalysisResponse>;
  listPlaceAnalyses(options?: RequestOptions): Promise<PlaceAnalysisListResponse>;
  registerIosShare(pushToken: string | null, options?: RequestOptions): Promise<{ credential: string }>;
  getPlaceAnalysis(id: string, options?: RequestOptions): Promise<PlaceAnalysisResponse>;
  retryPlaceAnalysis(id: string, text?: string | null, options?: RequestOptions): Promise<PlaceAnalysisResponse>;
  cancelPlaceAnalysis(id: string, options?: RequestOptions): Promise<PlaceAnalysisResponse>;
  savePlaceAnalysis(id: string, payload: PlacePayload, options?: RequestOptions): Promise<PlaceAnalysisSaveResponse>;
  /** 캡처(스크린샷) 1~10장에서 장소 후보를 뽑는다(OCR 없는 환경은 빈 카드 + 안내). */
  extractCaptures(input: CaptureExtractInput, options?: RequestOptions): Promise<CaptureExtractResponse>;
  /** 후보 여러 곳을 한 번에 저장한다(항목별 실패를 따로 알린다). */
  createPlacesBatch(
    items: BatchPlaceItem[],
    options?: RequestOptions & { skipExisting?: boolean },
  ): Promise<BatchCreateResponse>;
  searchPlaces(
    q: string,
    limit?: number,
    options?: RequestOptions & { origin?: { lat: number; lng: number } | null },
  ): Promise<PlaceSearchResponse>;
  getMapSymbol(tap: MapSymbolTap, options?: RequestOptions & { includePhoto?: boolean; includeMenu?: boolean }): Promise<MapSymbolResult>;
  saveMapSymbol(tap: MapSymbolTap, place: Pick<MapSymbolPlace, 'name' | 'address'>): Promise<{ place: Place; created: boolean }>;
  nearbyEvents(lat: number, lng: number, options?: RequestOptions): Promise<NearbyEventsResponse>;
  recommendations(mood?: string | null, limit?: number, options?: RequestOptions): Promise<RecommendationsResponse>;
  rankings(query?: RankingsQuery, options?: RequestOptions): Promise<RankingsResponse>;
  listFolders(): Promise<{ items: MapFolder<MapFolderItem>[]; total: number }>;
  getFolder(id: string): Promise<MapFolder>;
  createFolder(payload: FolderCreatePayload): Promise<MapFolder>;
  updateFolder(id: string, payload: FolderUpdatePayload): Promise<MapFolder>;
  deleteFolder(id: string): Promise<{ deleted: boolean; id: string }>;
  addFolderPlaces(id: string, places: string[] | { place_id: string } | { place_ids: string[] }): Promise<MapFolder>;
  removeFolderPlace(id: string, placeId: string): Promise<MapFolder>;
  shareFolder(id: string): Promise<FolderShare>;
  unshareFolder(id: string): Promise<MapFolder>;
  getSharedFolder(code: string, viewerKey?: string | null): Promise<SharedFolder>;
  importSharedFolder(code: string): Promise<FolderImportResponse>;
  /** 초대 코드로 같은 폴더에 함께 담는다(공동 편집 참여). */
  joinSharedFolder(code: string): Promise<FolderJoinResponse>;
  /** 공동 편집에서 나간다(폴더·장소는 그대로 남는다). */
  leaveSharedFolder(code: string): Promise<{ left: boolean; removed: boolean }>;
  /** 공유가 꺼져 코드가 없어도 폴더 id 로 나간다(2차 점검 F8). */
  leaveFolder(id: string): Promise<{ left: boolean; folder_id: string }>;
  /** 한 게시물에서 여러 장소 후보를 찾는다(체크해 한 번에 담기). */
  extractMany(payload: { url?: string | null; text?: string | null; limit?: number }): Promise<MultiExtractResponse>;
  /** 랭킹 항목을 내 지도에 1탭으로 담는다(멱등: 이미 있으면 `created=false`). */
  saveFromRanking(key: string, options?: RequestOptions): Promise<RankingSaveResponse>;
  /** 내 지도·코스를 공유 링크로 만든다. */
  createCollection(payload: CreateCollectionPayload, options?: RequestOptions): Promise<SharedCollection>;
  /** 내가 만든 공유 링크 목록(최신 순). */
  listCollections(options?: RequestOptions): Promise<ListCollectionsResponse>;
  /** 공유된 지도를 열람한다(로그인 없이도 가능). `viewerKey`는 비로그인 열람자의 기기 키다. */
  getCollection(slug: string, options?: RequestOptions & { viewerKey?: string | null }): Promise<SharedCollection>;
  /** 공유 핀에 하트를 누른다(본문이 없으면 토글). */
  likeSharedPlace(
    slug: string,
    placeId: string,
    input?: { liked?: boolean | null; viewerKey?: string | null },
    options?: RequestOptions,
  ): Promise<PinLikeResponse>;
  /** 공유 핀에 한줄 코멘트를 남긴다. */
  commentSharedPlace(
    slug: string,
    placeId: string,
    input: { body: string; authorName?: string | null; viewerKey?: string | null },
    options?: RequestOptions,
  ): Promise<PinCommentResponse>;
  /** 내가 쓴 코멘트(또는 내가 만든 공유 지도의 코멘트)를 지운다. */
  deleteSharedComment(slug: string, commentId: string, options?: RequestOptions): Promise<DeletePinCommentResponse>;
  /** 남의 코멘트 신고. 같은 사람은 여러 번 눌러도 한 번만 세고, 3회면 자동으로 가린다. */
  reportSharedComment(slug: string, commentId: string, input?: { viewerKey?: string | null }, options?: RequestOptions): Promise<PinCommentReportResponse>;
  /** 장소에 음식·분위기 사진을 붙인다(장소당 5장). */
  addPlacePhoto(placeId: string, payload: PlacePhotoUpload, options?: RequestOptions): Promise<PlacePhotosResponse>;
  deletePlacePhoto(placeId: string, photoId: string, options?: RequestOptions): Promise<PlacePhotosResponse>;
  /** 저장한 장소 2곳 이상으로 최적 방문 순서·거리·시간을 계산한다. */
  planRoute(input: RoutePlanInput, options?: RequestOptions): Promise<RoutePlan>;
  /** 자연어 한 줄로 코스 2~3개를 추천받는다(트리플·마이로식). */
  recommendCourses(input: CourseRecommendInput, options?: RequestOptions): Promise<CourseRecommendResponse>;
  /** 공유 폐기(소유자만). */
  deleteCollection(slug: string, options?: RequestOptions): Promise<DeleteCollectionResponse>;
  /** 공유된 코스를 내 지도에 통째로 담는다(중복은 건너뛴다). */
  cloneCollection(slug: string, options?: RequestOptions): Promise<CloneCollectionResponse>;
  loginGuest(
    displayName?: string | null,
    options?: RequestOptions & { inviteCode?: string | null; partyCode?: string | null },
  ): Promise<AuthResponse>;
  loginApple(identityToken: string, options?: AuthOptions): Promise<AuthResponse>;
  loginGoogle(idToken: string, options?: AuthOptions): Promise<AuthResponse>;
  /** 카카오 로그인: 인가 코드(+redirect_uri)를 서버가 카카오 API 로 교환·검증한다. */
  loginKakao(input: SocialLoginInput, options?: RequestOptions): Promise<AuthResponse>;
  /** 네이버 로그인: 인가 코드(+state·redirect_uri)를 서버가 네이버 API 로 교환·검증한다. */
  loginNaver(input: SocialLoginInput, options?: RequestOptions): Promise<AuthResponse>;
  getMe(options?: RequestOptions): Promise<MeResponse>;
  updateNickname(nickname: string, options?: RequestOptions): Promise<{ nickname: string }>;
  deleteAccount(options?: RequestOptions): Promise<DeleteAccountResponse>;
  /** 게스트로 저장한 장소·폴더·사진·메모·코멘트·파티를 새 로그인 계정으로 옮긴다. */
  linkAccount(input: AccountLinkInput, options?: RequestOptions): Promise<AccountLinkResponse>;
  /** 파티(모임) 공동 지도: 내 파티 목록·만들기·초대 코드로 열기·합류. */
  /** 내 파티 목록. `theme`을 주면 서버에서 그 테마만 거른다(클라이언트 필터도 함께 쓴다). */
  listParties(options?: RequestOptions & { theme?: string | null }): Promise<PartyListResponse>;
  createParty(payload: CreatePartyPayload, options?: RequestOptions): Promise<PartyDetail>;
  /** 파티 이름·만나는 날·메모·테마를 고친다(만든 사람만). */
  updateParty(code: string, payload: UpdatePartyPayload, options?: RequestOptions): Promise<PartyUpdateResponse>;
  /** 초대 코드로 파티를 연다(로그인 전 미리보기 가능). */
  getParty(code: string, options?: RequestOptions & { viewerKey?: string | null }): Promise<PartyDetail>;
  joinParty(code: string, input?: { displayName?: string | null }, options?: RequestOptions): Promise<PartyJoinResponse>;
  /** 내 저장 장소(또는 새 장소)를 파티 후보로 올린다. */
  addPartyPlace(
    code: string,
    payload: AddPartyPlacePayload,
    options?: RequestOptions,
  ): Promise<PartyPlaceResponse>;
  /** `여기 가고 싶어 ❤️` 투표 토글. `liked`가 없으면 토글. */
  votePartyPlace(
    code: string,
    itemId: string,
    input?: { liked?: boolean | null },
    options?: RequestOptions,
  ): Promise<PartyVoteResponse>;
  /** 파티에서 나간다(초대 코드로 잘못 들어온 사람도 나갈 수 있게). */
  leaveParty(code: string, options?: RequestOptions): Promise<{ left: boolean; party_id: string }>;
  /** 파티를 지운다(만든 사람만). 후보·투표·멤버도 함께 지운다. */
  deleteParty(code: string, options?: RequestOptions): Promise<{ deleted: boolean; id: string }>;
  /** 파티 후보를 뺀다(올린 사람 또는 파티 만든 사람). */
  removePartyPlace(code: string, itemId: string, options?: RequestOptions): Promise<{ deleted: boolean; id: string }>;
  /** 멤버를 내보낸다(파티 만든 사람만). `member_id`는 파티 안에서만 통하는 불투명 id. */
  kickPartyMember(
    code: string,
    memberId: string,
    options?: RequestOptions,
  ): Promise<{ kicked: boolean; member_id: string }>;
  /** 득표 상위 장소로 동선을 짠다(파티원만). */
  planPartyRoute(
    code: string,
    options?: RequestOptions & { limit?: number; mode?: 'walk' | 'car' },
  ): Promise<RoutePlan>;
  /** 내 추천코드·초대한 친구 수·7일 패스 상태. */
  referralMe(options?: RequestOptions): Promise<ReferralSummary>;
  /** 친구의 추천코드를 적용한다(1회). */
  applyReferral(code: string, options?: RequestOptions): Promise<ReferralApplyResponse>;
  /**
   * 길찾기·제휴 링크 클릭을 익명으로 센다(issue #13).
   * 누가 눌렀는지는 서버에 저장되지 않고, 실패해도 링크 이동은 그대로 둔다.
   */
  trackOutbound(placeId: string, type: OutboundEventType, options?: RequestOptions): Promise<OutboundEventResponse>;
  /** 광고 제거 1회 결제 영수증을 서버에 검증받고 계정에 적용한다(issue #13). */
  verifyAdFreePurchase(
    input: {
      provider: 'apple' | 'google' | 'test';
      receipt: string;
      productId?: string | null;
      /** 사용자가 직접 '구매 복원'을 누른 요청인가(계정 식별값 없는 예전 Play 결제에 필요). */
      restore?: boolean;
    },
    options?: RequestOptions,
  ): Promise<AdFreeVerifyResponse>;
  /** 광고 제거 결제를 이 계정에 묶는 StoreKit appAccountToken(서버가 계정마다 발급). */
  getBillingAccountToken(options?: RequestOptions): Promise<AppAccountTokenResponse>;
  /** 오늘의 AI 분석 한도(무료 15회 + 광고 보상, 하루 30회 상한). */
  getAiQuota(options?: RequestOptions): Promise<AiQuotaResponse>;
  /** 보상형 광고를 본 뒤 오늘 AI 분석 +5회를 받는다. */
  claimRewardedQuota(options?: RequestOptions): Promise<RewardedQuotaResponse>;
  /**
   * 앱 첫 실행 어트리뷰션(D, 2026-12-18). 공유 링크의 `ref`를 한 번 보낸다.
   * 서버에는 (ref, 플랫폼, 날짜)별 횟수만 쌓이고 계정·기기 id는 저장되지 않는다.
   */
  reportFirstOpen(
    input: { ref: string; platform: 'ios' | 'android' | 'web' },
    options?: RequestOptions,
  ): Promise<FirstOpenAttributionResponse>;
}

export function createApiClient(options: ApiClientOptions): ApiClient {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const doFetch: FetchLike =
    options.fetchImpl ?? ((url, init) => (globalThis as unknown as { fetch: FetchLike }).fetch(url, init));
  let accessToken: string | null = null;
  let onUnauthorized: UnauthorizedHandler | null = options.onUnauthorized ?? null;

  function currentToken(): string | null {
    return accessToken ?? options.tokenProvider?.() ?? null;
  }

  const folderPath = (id: string) => `/api/folders/${encodeURIComponent(id)}`;
  const sharedFolderPath = (code: string) => `/api/shared-folders/${encodeURIComponent(code)}`;

  async function request<T>(
    path: string,
    init: {
      method?: string;
      body?: unknown;
      signal?: AbortSignal;
      headers?: Record<string, string>;
      /** 이 요청만 기다릴 시간(ms). 캡처처럼 오래 걸리는 요청이 쓴다. */
      timeoutMs?: number;
    } = {},
  ): Promise<T> {
    const method = init.method ?? 'GET';
    const url = `${baseUrl}${path}`;
    const external = init.signal;
    const requestTimeout = init.timeoutMs ?? timeoutMs;

    const headers: Record<string, string> = { Accept: 'application/json', ...(init.headers ?? {}) };
    const token = currentToken();
    if (token && !headers.Authorization) headers.Authorization = `Bearer ${token}`;
    const body = init.body === undefined ? undefined : JSON.stringify(init.body);
    if (body !== undefined) headers['Content-Type'] = 'application/json';

    /** 요청 한 번. 연결 단계에서 실패하면 network_error·timeout·aborted 로 바꿔 던진다. */
    async function attempt(target: string, override?: { method: string; body?: string }): Promise<HttpResponseLike> {
      const controller = new AbortController();
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, requestTimeout);
      const forwardAbort = () => controller.abort();
      if (external) {
        if (external.aborted) controller.abort();
        else external.addEventListener('abort', forwardAbort);
      }
      try {
        return await doFetch(target, {
          method: override?.method ?? method,
          headers,
          body: override ? override.body : body,
          signal: controller.signal,
        });
      } catch (cause) {
        if (timedOut) {
          // 시간은 숫자로 말하지 않는다. 사용자는 기다린 사실과 다음 행동만 알면 된다.
          throw new ApiError(ERROR_COPY.timeout, { code: 'timeout', cause });
        }
        if (external?.aborted) throw new ApiError('요청을 취소했어요.', { code: 'aborted', cause });
        throw new ApiError(`인터넷 연결이 잠깐 끊겼어요. 입력한 내용은 그대로 두었어요. 연결을 확인하고 다시 시도해 주세요.`, {
          code: 'network_error',
          cause,
        });
      } finally {
        clearTimeout(timer);
        external?.removeEventListener('abort', forwardAbort);
      }
    }

    /**
     * 연결이 살아 있는지만 짧게 확인한다(상태 코드는 보지 않는다 — 응답이 오면 길은 뚫린 것).
     *
     * 같은 서버에 물으므로 '서버가 죽음'과 '기기가 오프라인'은 둘 다 실패로 나온다. 그래서
     * 이 확인은 **실패를 오프라인으로 몰지 않기 위한** 용도로만 쓴다: 응답이 오면 사용자 잘못이 아니다.
     */
    async function reachable(): Promise<boolean> {
      try {
        await attempt(`${baseUrl}/api/health`, { method: 'GET' });
        return true;
      } catch {
        return false;
      }
    }

    /**
     * 연결 단계 실패를 사용자 문장으로 바꾼다 (2026-12-18 AI 테스터 소라).
     *
     * 소라는 온라인인데 폴더 이름 저장이 "인터넷 연결이 잠깐 끊겼어요"로 실패했고, 같은 버튼을
     * 다시 누르면 저장됐다. 한 번의 잠깐 실패를 사용자 잘못(오프라인)으로 돌린 셈이다.
     *  - 서버에 닿지 않았고 확인 요청마저 실패하면 → 지금 문구 그대로(연결 확인 안내).
     *  - 확인 요청이 응답하면 → '인터넷이 끊겼다'가 아니라 '연결이 잠깐 흔들렸다'로 말한다.
     */
    async function networkFailure(error: unknown): Promise<unknown> {
      if (!(error instanceof ApiError) || error.code !== 'network_error') return error;
      if (path === '/api/health') return error;
      if (await reachable()) {
        return new ApiError(ERROR_COPY.transient, { code: 'transient_network', cause: error });
      }
      return error;
    }

    let response: HttpResponseLike;
    const startedAt = Date.now();
    try {
      response = await attempt(url);
    } catch (first) {
      // 본문을 다시 보내도 같은 결과인 요청만 한 번 더 시도한다(POST 는 두 번 저장될 수 있다).
      const safeToRetry = method === 'GET' || method === 'HEAD' || method === 'PUT' || method === 'PATCH' || method === 'DELETE';
      const failedFast = Date.now() - startedAt < NETWORK_RETRY_WINDOW_MS;
      if (!(safeToRetry && failedFast && first instanceof ApiError && first.code === 'network_error')) {
        throw await networkFailure(first);
      }
      await new Promise((resolve) => setTimeout(resolve, NETWORK_RETRY_DELAY_MS));
      try {
        response = await attempt(url);
      } catch (second) {
        throw await networkFailure(second);
      }
    }

    const raw = await response.text().catch(() => '');
    let data: unknown = null;
    if (raw.trim()) {
      try {
        data = JSON.parse(raw) as unknown;
      } catch (cause) {
        throw new ApiError(ERROR_COPY.server, {
          status: response.status,
          code: 'invalid_response',
          cause,
        });
      }
    }

    if (!response.ok) {
      const errorBody = (data ?? {}) as ErrorBody;
      const code = errorBody.error?.code ?? `http_${response.status}`;
      const message = errorBody.error?.message ?? ERROR_COPY.server;
      const retryAfterHeader = response.headers?.get('Retry-After') ?? null;
      const retryAfter = retryAfterHeader ? Number(retryAfterHeader) : null;
      const error = new ApiError(message, {
        status: response.status,
        code,
        retryAfterSec: retryAfter !== null && Number.isFinite(retryAfter) ? retryAfter : null,
        fields: errorBody.error?.fields ?? null,
        details: errorBody.error ?? null,
      });
      // 인증 없이 시작한 요청이나 이전 세대의 응답이 새 로그인을 지우면 안 된다.
      if (error.isUnauthorized && onUnauthorized && token && token === currentToken() && !external?.aborted) {
        // 훅에서 난 오류가 원래 응답 오류를 가리지 않게 한다.
        try {
          onUnauthorized(error);
        } catch {
          // 무시: 화면 전환 실패는 응답 오류와 별개다.
        }
      }
      throw error;
    }

    return data as T;
  }

  return {
    baseUrl,
    setAccessToken: (token) => {
      accessToken = token && token.trim() ? token.trim() : null;
    },
    getAccessToken: () => currentToken(),
    setUnauthorizedHandler: (handler) => {
      onUnauthorized = handler;
    },
    health: (opts) => request<HealthResponse>('/api/health', { signal: opts?.signal }),
    meta: (opts) => request<MetaResponse>('/api/meta', { signal: opts?.signal }),
    startPlaceAnalysis: (input, opts) => {
      // 온보딩 이후 퍼널의 첫 칸: 링크를 넣고 분석을 시작했다.
      track('extract_started', { mode: 'analysis' });
      return request<PlaceAnalysisResponse>('/api/place-analysis-jobs', { method: 'POST', body: input, signal: opts?.signal });
    },
    listPlaceAnalyses: (opts) =>
      // 목록 폴링도 성공·실패를 한 번만 센다(상세 폴링과 같은 열쇠를 쓴다).
      request<PlaceAnalysisListResponse>('/api/place-analysis-jobs', { signal: opts?.signal }).then((response) => {
        for (const job of response.items ?? []) {
          if (job.status === 'succeeded') trackOnce(`extract-ok:${job.id}`, 'extract_succeeded', { mode: 'analysis' });
          if (job.status === 'failed') {
            trackOnce(`extract-failed:${job.id}`, 'extract_failed', {
              mode: 'analysis',
              reason: job.error?.code ? String(job.error.code).slice(0, 40) : 'failed',
            });
          }
        }
        return response;
      }),
    registerIosShare: (pushToken, opts) => request<{ credential: string }>('/api/place-analysis-jobs/ios-share/registration', {
      method: 'POST', body: { push_token: pushToken }, signal: opts?.signal,
    }),
    getPlaceAnalysis: (id, opts) =>
      // 폴링 응답이 여러 번 와도 성공·실패는 작업(job)마다 한 번만 센다.
      request<PlaceAnalysisResponse>(`/api/place-analysis-jobs/${encodeURIComponent(id)}`, { signal: opts?.signal }).then(
        (response) => {
          const job = response.job;
          if (job.status === 'succeeded') trackOnce(`extract-ok:${job.id}`, 'extract_succeeded', { mode: 'analysis' });
          if (job.status === 'failed') {
            trackOnce(`extract-failed:${job.id}`, 'extract_failed', {
              mode: 'analysis',
              reason: job.error?.code ? String(job.error.code).slice(0, 40) : 'failed',
            });
          }
          return response;
        },
      ),
    retryPlaceAnalysis: (id, text, opts) => request<PlaceAnalysisResponse>(`/api/place-analysis-jobs/${encodeURIComponent(id)}/retry`, { method: 'POST', body: text === undefined ? {} : { text }, signal: opts?.signal }),
    cancelPlaceAnalysis: (id, opts) => request<PlaceAnalysisResponse>(`/api/place-analysis-jobs/${encodeURIComponent(id)}/cancel`, { method: 'POST', signal: opts?.signal }),
    savePlaceAnalysis: (id, payload, opts) =>
      request<PlaceAnalysisSaveResponse>(`/api/place-analysis-jobs/${encodeURIComponent(id)}/save`, {
        method: 'POST',
        body: payload,
        signal: opts?.signal,
      }).then((response) => {
        track('place_saved', { source: 'analysis' });
        return response;
      }),
    listPlaces: (query = {}, opts) =>
      request<ListPlacesResponse>(
        `/api/places${buildQuery({
          tag: query.tag,
          status: query.status,
          category: query.category,
          sub_category: query.sub_category,
          region: query.region,
          // 한글이 자모 분리(NFD)로 와도 완성형(NFC)으로 보낸다(내 지도 검색·검색 결과와 같은 규칙).
          q: query.q ? normalizeSearchText(query.q) : query.q,
          sort: query.sort,
          lat: query.sort === 'near' ? query.lat : null,
          lng: query.sort === 'near' ? query.lng : null,
          bbox: query.bbox,
          // 메뉴 가격 칩(#55): 저장 200곳을 넘어도 서버가 전체에서 걸러 준다(7차 점검 ③).
          max_price: query.max_price,
          price_filter: query.price_filter,
          menu_only: query.menu_only ? 'true' : undefined,
          count_only: query.count_only ? 'true' : undefined,
          limit: query.limit,
          offset: query.offset,
        })}`,
        { signal: opts?.signal },
      ),
    countPlacesInBounds: (bounds, opts) =>
      request<ListPlacesResponse>(
        `/api/places${buildQuery({
          bbox: `${bounds.west},${bounds.south},${bounds.east},${bounds.north}`,
          status: opts?.filters?.status,
          tag: opts?.filters?.tag,
          category: opts?.filters?.category,
          sub_category: opts?.filters?.sub_category,
          region: opts?.filters?.region,
          price_filter: opts?.filters?.price_filter,
          count_only: 'true',
          limit: 1,
        })}`,
        { signal: opts?.signal },
      ).then((data) => ({ matched: data.matched ?? data.total ?? 0, region_label: data.region_label ?? null })),
    placeOpeningHours: (placeIds, opts) =>
      request<{ available: boolean; items: Record<string, OpeningHours | null> }>(
        '/api/places/hours',
        { method: 'POST', body: { place_ids: placeIds }, signal: opts?.signal },
      ),
    batchDeletePlaces: (placeIds, opts) =>
      request<{ deleted: string[]; missing: string[]; count: number }>(
        '/api/places/batch-delete',
        { method: 'POST', body: { place_ids: placeIds }, signal: opts?.signal },
      ),
    getNearbyPlaces: (lat, lng, radiusM = 500, opts) =>
      request<NearbyPlacesResponse>(
        `/api/places/nearby${buildQuery({
          lat,
          lng,
          radius_m: radiusM,
          status: opts?.status ?? 'before',
          limit: opts?.limit ?? 10,
        })}`,
        { signal: opts?.signal },
      ),
    createPlace: (payload, opts) =>
      request<Place>(
        `/api/places${buildQuery({
          reuse_existing: opts?.reuseExisting ? 'true' : undefined,
          allow_duplicate: opts?.allowDuplicate ? 'true' : undefined,
          skip_geocode: opts?.skipGeocode ? 'true' : undefined,
        })}`,
        { method: 'POST', body: payload, signal: opts?.signal },
      ).then((place) => {
        track('place_saved', { source: 'direct' });
        return place;
      }),
    getPlace: (id, opts) => request<Place>(`/api/places/${encodeURIComponent(id)}`, { signal: opts?.signal }),
    getVenuePhoto: (id, opts) => request<{ photo_path: string | null; attribution?: VenuePhotoAttribution | null }>(
      `/api/places/${encodeURIComponent(id)}/venue-photo`, { signal: opts?.signal },
    ),
    getVenuePhotos: (id, opts) => request<{ venue_photos: VenuePhotos | null }>(
      `/api/places/${encodeURIComponent(id)}/venue-photos`, { signal: opts?.signal },
    ),
    getVenueMenu: (id, opts) => request<{ venue_menu: VenueMenu | null }>(
      `/api/places/${encodeURIComponent(id)}/venue-menu`, { signal: opts?.signal },
    ),
    getOpeningHours: (id, opts) => request<OpeningHoursResponse>(
      `/api/places/${encodeURIComponent(id)}/opening-hours`, { signal: opts?.signal },
    ),
    getVenueBundle: (id, opts) => request<VenueBundle>(
      `/api/places/${encodeURIComponent(id)}/venue-bundle`, { signal: opts?.signal },
    ),
    prewarmVenues: (placeIds, opts) => request<VenueBundlesResponse>('/api/places/venue-bundles', {
      method: 'POST',
      body: { place_ids: placeIds.slice(0, 40) },
      signal: opts?.signal,
    }),
    refreshPlaceSourcePhoto: (id, opts) => request<{ source_photo_url: string | null }>(
      `/api/places/${encodeURIComponent(id)}/source-photo`, { method: 'POST', signal: opts?.signal },
    ),
    updatePlace: (id, patch, opts) =>
      request<Place>(`/api/places/${encodeURIComponent(id)}`, { method: 'PATCH', body: patch, signal: opts?.signal }),
    deletePlace: (id, opts) =>
      request<{ deleted: boolean; id: string }>(`/api/places/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        signal: opts?.signal,
      }),
    sharePlace: (id, opts) => request<PlaceShare>(`/api/places/${encodeURIComponent(id)}/share`, {
      method: 'POST',
      body: { include_notes: opts?.include_notes ?? false, include_visits: opts?.include_visits ?? false },
      signal: opts?.signal,
    }).then((share) => {
      // '같이 가자' 1탭 공유: 링크를 받아 공유 창을 열었다(링크·가게 이름은 싣지 않는다).
      track('together_shared');
      return share;
    }),
    getSharedPlace: (slug, opts) => request<PlaceShare>(`/api/shared-places/${encodeURIComponent(slug)}`, { signal: opts?.signal }),
    deleteSharedPlace: (slug, opts) => request<{ deleted: boolean; slug: string }>(
      `/api/shared-places/${encodeURIComponent(slug)}`, { method: 'DELETE', signal: opts?.signal },
    ),
    records: (opts) => request<RecordsResponse>('/api/records', { signal: opts?.signal }),
    themes: (month = null, opts) => request<ThemesResponse>(`/api/themes${buildQuery({ month })}`, { signal: opts?.signal }),
    themePlaces: (themeId, limit = 12, opts) => request<ThemeDetailResponse>(
      `/api/themes/${encodeURIComponent(themeId)}${buildQuery({ limit })}`, { signal: opts?.signal },
    ),
    tasteRecommendations: (limit = 6, opts) => request<TasteResponse>(
      `/api/recommendations/taste${buildQuery({ limit })}`, { signal: opts?.signal },
    ),
    discover: (query = {}, opts) => request<DiscoverFeedResponse>(
      `/api/discover${buildQuery({ lat: query.lat, lng: query.lng, limit: query.limit })}`, { signal: opts?.signal },
    ),
    friends: (opts) => request<FriendsResponse>('/api/friends', { signal: opts?.signal }),
    friendsFeed: (limit = 10, opts) => request<FriendsFeedResponse>(
      `/api/friends/feed${buildQuery({ limit })}`, { signal: opts?.signal },
    ),
    followCollection: (slug, opts) => request<{ following: boolean; name: string | null; message?: string }>(
      `/api/collections/${encodeURIComponent(slug)}/follow`, { method: 'POST', signal: opts?.signal },
    ),
    unfollowCollection: (slug, opts) => request<{ following: boolean; removed: boolean }>(
      `/api/collections/${encodeURIComponent(slug)}/follow`, { method: 'DELETE', signal: opts?.signal },
    ),
    partyCalendarUrl: (code) => `${baseUrl}/api/parties/${encodeURIComponent(code)}/calendar.ics`,
    sendFeedback: (payload, opts) =>
      request<FeedbackResponse>('/api/feedback', {
        method: 'POST',
        body: {
          category: payload.category,
          message: payload.message,
          app_version: payload.app_version ?? null,
          build: payload.build ?? null,
          platform: payload.platform ?? null,
        },
        signal: opts?.signal,
      }),
    nearbyEvents: (lat, lng, opts) =>
      request<NearbyEventsResponse>('/api/discover/nearby-events', {
        method: 'POST', body: { lat, lng }, signal: opts?.signal,
      }),
    extractPlace: (input, opts) => {
      track('extract_started', { mode: 'link' });
      return request<ExtractResponse>('/api/places/extract', {
        method: 'POST',
        body: { url: input.url ?? null, text: input.text ?? null, save: input.save ?? false },
        signal: opts?.signal,
      }).then(
        (response) => {
          track('extract_succeeded', { mode: 'link' });
          return response;
        },
        (error: unknown) => {
          track('extract_failed', { mode: 'link', reason: failureReason(error) });
          throw error;
        },
      );
    },
    extractCaptures: (input, opts) =>
      request<CaptureExtractResponse>('/api/places/extract-captures', {
        method: 'POST',
        body: {
          captures: input.captures.map((capture) => ({
            data_base64: capture.data_base64,
            mime: capture.mime,
            width: capture.width ?? null,
            height: capture.height ?? null,
            text_hint: capture.text_hint ?? null,
            name_hint: capture.name_hint ?? null,
          })),
        },
        signal: opts?.signal,
        timeoutMs: CAPTURE_TIMEOUT_MS,
      }),
    createPlacesBatch: (items, opts) =>
      request<BatchCreateResponse>('/api/places/batch', {
        method: 'POST',
        body: {
          skip_existing: opts?.skipExisting ?? true,
          items: items.map((item) => ({
            place: item.place,
            photo: item.photo
              ? {
                  data_base64: item.photo.data_base64,
                  mime: item.photo.mime,
                  caption: item.photo.caption ?? null,
                  width: item.photo.width ?? null,
                  height: item.photo.height ?? null,
                }
              : null,
          })),
        },
        signal: opts?.signal,
      }),
    searchPlaces: (q, limit = 5, opts) =>
      request<PlaceSearchResponse>(
        `/api/places/search${buildQuery({ q: normalizeSearchText(q), limit, lat: opts?.origin?.lat, lng: opts?.origin?.lng })}`,
        { signal: opts?.signal },
      ),
    getMapSymbol: ({ caption, latitude, longitude }, opts) =>
      request<MapSymbolResult>(`/api/places/map-symbol${buildQuery({
        q: caption, lat: latitude, lng: longitude, include_photo: opts?.includePhoto ? 'true' : undefined,
        include_menu: opts?.includeMenu ? 'true' : undefined,
      })}`, { signal: opts?.signal }),
    saveMapSymbol: ({ caption, latitude, longitude }, { name, address }) =>
      request<{ place: Place; created: boolean }>('/api/places/map-symbol', {
        method: 'POST', body: { q: caption, lat: latitude, lng: longitude, name, address },
      }),
    recommendations: (mood = null, limit = 3, opts) =>
      request<RecommendationsResponse>(`/api/recommendations${buildQuery({ mood, limit })}`, { signal: opts?.signal }),
    rankings: (query = {}, opts) =>
      request<RankingsResponse>(
        `/api/rankings${buildQuery({
          limit: query.limit,
          period: query.period,
          region: query.region,
          category: query.category,
        })}`,
        { signal: opts?.signal },
      ),
    saveFromRanking: (key, opts) =>
      request<RankingSaveResponse>(`/api/rankings/${encodeURIComponent(key)}/save`, {
        method: 'POST',
        signal: opts?.signal,
      }),
    listFolders: () => request('/api/folders'),
    getFolder: (id) => request(folderPath(id)),
    createFolder: (body) => request('/api/folders', { method: 'POST', body }),
    updateFolder: (id, body) => request(folderPath(id), { method: 'PATCH', body }),
    deleteFolder: (id) => request(folderPath(id), { method: 'DELETE' }),
    addFolderPlaces: (id, places) => request<MapFolder<Place>>(`${folderPath(id)}/places`, {
      method: 'POST', body: Array.isArray(places) ? { place_ids: places } : places,
    }).then((folder) => {
      track('folder_added', { count: Array.isArray(places) ? places.length : 1 });
      return folder;
    }),
    removeFolderPlace: (id, placeId) => request(`${folderPath(id)}/places/${encodeURIComponent(placeId)}`, {
      method: 'DELETE',
    }),
    shareFolder: (id) => request(`${folderPath(id)}/share`, { method: 'POST' }),
    unshareFolder: (id) => request(`${folderPath(id)}/share`, { method: 'DELETE' }),
    getSharedFolder: (code, viewerKey) => request(`${sharedFolderPath(code)}${buildQuery({ viewer_key: viewerKey })}`),
    importSharedFolder: (code) => request(`${sharedFolderPath(code)}/import`, { method: 'POST' }),
    joinSharedFolder: (code) => request(`${sharedFolderPath(code)}/join`, { method: 'POST' }),
    leaveSharedFolder: (code) => request(`${sharedFolderPath(code)}/join`, { method: 'DELETE' }),
    leaveFolder: (id) => request(`${folderPath(id)}/leave`, { method: 'DELETE' }),
    extractMany: (body) => {
      track('extract_started', { mode: 'multi' });
      return request<MultiExtractResponse>('/api/places/extract-many', { method: 'POST', body }).then(
        (response) => {
          track('extract_succeeded', { mode: 'multi', count: Array.isArray(response.items) ? response.items.length : 0 });
          return response;
        },
        (error: unknown) => {
          track('extract_failed', { mode: 'multi', reason: failureReason(error) });
          throw error;
        },
      );
    },
    createCollection: (payload, opts) =>
      request<SharedCollection>('/api/collections', {
        method: 'POST',
        body: {
          title: payload.title,
          description: payload.description ?? null,
          region: payload.region ?? null,
          tag: payload.tag ?? null,
          category: payload.category ?? null,
          place_ids: payload.place_ids ?? [],
          include_notes: payload.include_notes ?? false,
        },
        signal: opts?.signal,
      }),
    listCollections: (opts) => request<ListCollectionsResponse>('/api/collections', { signal: opts?.signal }),
    getCollection: (slug, opts) =>
      request<SharedCollection>(
        `/api/collections/${encodeURIComponent(slug)}${buildQuery({ viewer_key: opts?.viewerKey })}`,
        { signal: opts?.signal },
      ),
    likeSharedPlace: (slug, placeId, input = {}, opts) =>
      request<PinLikeResponse>(
        `/api/collections/${encodeURIComponent(slug)}/places/${encodeURIComponent(placeId)}/like`,
        {
          method: 'POST',
          body: {
            liked: input.liked ?? null,
            viewer_key: input.viewerKey ?? null,
          },
          signal: opts?.signal,
        },
      ),
    commentSharedPlace: (slug, placeId, input, opts) =>
      request<PinCommentResponse>(
        `/api/collections/${encodeURIComponent(slug)}/places/${encodeURIComponent(placeId)}/comments`,
        {
          method: 'POST',
          body: {
            body: input.body,
            author_name: input.authorName ?? null,
            viewer_key: input.viewerKey ?? null,
          },
          signal: opts?.signal,
        },
      ),
    deleteSharedComment: (slug, commentId, opts) =>
      request<DeletePinCommentResponse>(
        `/api/collections/${encodeURIComponent(slug)}/comments/${encodeURIComponent(commentId)}`,
        { method: 'DELETE', signal: opts?.signal },
      ),
    reportSharedComment: (slug, commentId, input = {}, opts) =>
      request<PinCommentReportResponse>(
        `/api/collections/${encodeURIComponent(slug)}/comments/${encodeURIComponent(commentId)}/report`,
        {
          method: 'POST',
          body: { viewer_key: input.viewerKey ?? null },
          signal: opts?.signal,
        },
      ),
    addPlacePhoto: (placeId, payload, opts) =>
      request<PlacePhotosResponse>(`/api/places/${encodeURIComponent(placeId)}/photos`, {
        method: 'POST',
        body: {
          data_base64: payload.data_base64,
          mime: payload.mime,
          caption: payload.caption ?? null,
          width: payload.width ?? null,
          height: payload.height ?? null,
          kind: payload.kind ?? null,
        },
        signal: opts?.signal,
      }),
    deletePlacePhoto: (placeId, photoId, opts) =>
      request<PlacePhotosResponse>(
        `/api/places/${encodeURIComponent(placeId)}/photos/${encodeURIComponent(photoId)}`,
        { method: 'DELETE', signal: opts?.signal },
      ),
    planRoute: (input, opts) =>
      request<RoutePlan>('/api/route', {
        method: 'POST',
        body: {
          place_ids: input.placeIds,
          start: input.start ?? null,
          mode: input.mode ?? 'walk',
          return_to_start: input.returnToStart ?? false,
        },
        signal: opts?.signal,
      }).then((plan) => {
        track('route_created', { stops: Array.isArray(input.placeIds) ? input.placeIds.length : 0 });
        return plan;
      }),
    recommendCourses: (input, opts) =>
      request<CourseRecommendResponse>('/api/courses/recommend', {
        method: 'POST',
        body: {
          prompt: input.prompt,
          theme: input.theme ?? null,
          lat: input.lat ?? null,
          lng: input.lng ?? null,
          mode: input.mode ?? 'walk',
          limit: input.limit ?? 3,
        },
        signal: opts?.signal,
      }),
    deleteCollection: (slug, opts) =>
      request<DeleteCollectionResponse>(`/api/collections/${encodeURIComponent(slug)}`, {
        method: 'DELETE',
        signal: opts?.signal,
      }),
    cloneCollection: (slug, opts) =>
      request<CloneCollectionResponse>(`/api/collections/${encodeURIComponent(slug)}/clone`, {
        method: 'POST',
        signal: opts?.signal,
      }),
    getPublicAuthConfig: (opts) => request<PublicAuthConfig>('/api/auth/config', { signal: opts?.signal }),
    loginGuest: (displayName = null, opts) =>
      request<AuthResponse>('/api/auth/guest', {
        method: 'POST',
        body: {
          display_name: displayName ?? null,
          invite_code: opts?.inviteCode ?? null,
          party_code: opts?.partyCode ?? null,
        },
        signal: opts?.signal,
      }),
    loginApple: (identityToken, opts) =>
      request<AuthResponse>('/api/auth/apple', {
        method: 'POST',
        body: {
          identity_token: identityToken,
          authorization_code: opts?.authorizationCode ?? null,
          display_name: opts?.displayName ?? null,
          email: opts?.email ?? null,
        },
        signal: opts?.signal,
      }),
    loginGoogle: (idToken, opts) =>
      request<AuthResponse>('/api/auth/google', {
        method: 'POST',
        body: {
          id_token: idToken,
          display_name: opts?.displayName ?? null,
          email: opts?.email ?? null,
        },
        signal: opts?.signal,
      }),
    loginKakao: (input, opts) =>
      request<AuthResponse>('/api/auth/kakao', {
        method: 'POST',
        body: {
          code: input.code,
          redirect_uri: input.redirectUri,
          state: input.state ?? null,
          display_name: input.displayName ?? null,
          email: input.email ?? null,
        },
        signal: opts?.signal,
      }),
    loginNaver: (input, opts) =>
      request<AuthResponse>('/api/auth/naver', {
        method: 'POST',
        body: {
          code: input.code,
          redirect_uri: input.redirectUri,
          state: input.state ?? null,
          display_name: input.displayName ?? null,
          email: input.email ?? null,
        },
        signal: opts?.signal,
      }),
    getMe: (opts) => request<MeResponse>('/api/auth/me', { signal: opts?.signal }),
    updateNickname: (nickname, opts) => request<{ nickname: string }>('/api/auth/me/nickname', {
      method: 'PATCH', body: { nickname }, signal: opts?.signal,
    }),
    deleteAccount: (opts) =>
      request<DeleteAccountResponse>('/api/auth/me', { method: 'DELETE', signal: opts?.signal }),
    linkAccount: (input, opts) =>
      request<AccountLinkResponse>('/api/auth/link', {
        method: 'POST',
        body: {
          provider: input.provider,
          identity_token: input.identityToken ?? null,
          id_token: input.idToken ?? null,
          authorization_code: input.authorizationCode ?? null,
          code: input.code ?? null,
          state: input.state ?? null,
          redirect_uri: input.redirectUri ?? null,
          access_token: input.accessToken ?? null,
          display_name: input.displayName ?? null,
          email: input.email ?? null,
          guest_token: input.guestToken ?? null,
        },
        signal: opts?.signal,
      }),
    trackOutbound: (placeId, type, opts) =>
      request<OutboundEventResponse>(`/api/places/${encodeURIComponent(placeId)}/outbound`, {
        method: 'POST',
        body: { type },
        signal: opts?.signal,
      }),
    listParties: (opts) =>
      request<PartyListResponse>(`/api/parties${buildQuery({ theme: opts?.theme })}`, { signal: opts?.signal }),
    createParty: (payload, opts) =>
      request<PartyDetail>('/api/parties', {
        method: 'POST',
        body: {
          title: payload.title ?? null,
          theme: payload.theme ?? null,
          memo: payload.memo ?? null,
          meet_date: payload.meet_date ?? null,
          end_date: payload.end_date ?? null,
        },
        signal: opts?.signal,
      }),
    updateParty: (code, payload, opts) =>
      request<PartyUpdateResponse>(`/api/parties/${encodeURIComponent(code)}`, {
        method: 'PATCH',
        body: {
          title: payload.title,
          theme: payload.theme,
          memo: payload.memo,
          meet_date: payload.meet_date,
          end_date: payload.end_date,
        },
        signal: opts?.signal,
      }),
    getParty: (code, opts) =>
      request<PartyDetail>(
        `/api/parties/${encodeURIComponent(code)}${buildQuery({ viewer_key: opts?.viewerKey })}`,
        { signal: opts?.signal },
      ),
    joinParty: (code, input = {}, opts) =>
      request<PartyJoinResponse>(`/api/parties/${encodeURIComponent(code)}/join`, {
        method: 'POST',
        body: { display_name: input.displayName ?? null },
        signal: opts?.signal,
      }),
    addPartyPlace: (code, payload, opts) =>
      request<PartyPlaceResponse>(`/api/parties/${encodeURIComponent(code)}/places`, {
        method: 'POST',
        body: {
          place_id: payload.place_id ?? null,
          name: payload.name ?? null,
          region: payload.region ?? null,
          address: payload.address ?? null,
          category: payload.category ?? '기타',
          lat: payload.lat ?? null,
          lng: payload.lng ?? null,
          note: payload.note ?? null,
        },
        signal: opts?.signal,
      }),
    votePartyPlace: (code, itemId, input = {}, opts) =>
      request<PartyVoteResponse>(
        `/api/parties/${encodeURIComponent(code)}/places/${encodeURIComponent(itemId)}/vote`,
        { method: 'POST', body: { liked: input.liked ?? null }, signal: opts?.signal },
      ),
    leaveParty: (code, opts) =>
      request<{ left: boolean; party_id: string }>(`/api/parties/${encodeURIComponent(code)}/leave`, {
        method: 'POST',
        signal: opts?.signal,
      }),
    deleteParty: (code, opts) =>
      request<{ deleted: boolean; id: string }>(`/api/parties/${encodeURIComponent(code)}`, {
        method: 'DELETE',
        signal: opts?.signal,
      }),
    removePartyPlace: (code, itemId, opts) =>
      request<{ deleted: boolean; id: string }>(
        `/api/parties/${encodeURIComponent(code)}/items/${encodeURIComponent(itemId)}`,
        { method: 'DELETE', signal: opts?.signal },
      ),
    kickPartyMember: (code, memberId, opts) =>
      request<{ kicked: boolean; member_id: string }>(
        `/api/parties/${encodeURIComponent(code)}/members/${encodeURIComponent(memberId)}`,
        { method: 'DELETE', signal: opts?.signal },
      ),
    planPartyRoute: (code, opts) =>
      request<RoutePlan>(
        `/api/parties/${encodeURIComponent(code)}/route${buildQuery({
          limit: opts?.limit,
          mode: opts?.mode,
        })}`,
        { method: 'POST', signal: opts?.signal },
      ),
    referralMe: (opts) => request<ReferralSummary>('/api/referrals/me', { signal: opts?.signal }),
    applyReferral: (code, opts) =>
      request<ReferralApplyResponse>('/api/referrals/apply', {
        method: 'POST',
        body: { code: code.trim() },
        signal: opts?.signal,
      }),
    verifyAdFreePurchase: (input, opts) =>
      request<AdFreeVerifyResponse>('/api/billing/ad-free/verify', {
        method: 'POST',
        body: {
          provider: input.provider,
          receipt: input.receipt,
          product_id: input.productId ?? null,
          restore: Boolean(input.restore),
        },
        signal: opts?.signal,
      }),
    getAiQuota: (opts) => request<AiQuotaResponse>('/api/billing/quota', { signal: opts?.signal }),
    getBillingAccountToken: (opts) =>
      request<AppAccountTokenResponse>('/api/billing/app-account-token', { signal: opts?.signal }),
    claimRewardedQuota: (opts) =>
      request<RewardedQuotaResponse>('/api/billing/rewarded-quota', { method: 'POST', signal: opts?.signal }),
    reportFirstOpen: (input, opts) => request<FirstOpenAttributionResponse>('/api/attribution/first-open', {
      method: 'POST', body: input, signal: opts?.signal,
    }),
  };
}

export type { Category };
