import type {
  Category,
  ExtractResponse,
  HealthResponse,
  ListPlacesQuery,
  ListPlacesResponse,
  MetaResponse,
  Place,
  PlacePatch,
  PlacePayload,
  PlaceSearchResponse,
  RecommendationsResponse,
} from './types';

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
}

export interface RequestOptions {
  signal?: AbortSignal;
}

export interface ExtractInput {
  url?: string | null;
  text?: string | null;
  save?: boolean;
}

const DEFAULT_TIMEOUT_MS = 15_000;

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryAfterSec: number | null;
  readonly fields: unknown[] | null;

  constructor(
    message: string,
    options: { status?: number; code?: string; retryAfterSec?: number | null; fields?: unknown[] | null; cause?: unknown } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'ApiError';
    this.status = options.status ?? 0;
    this.code = options.code ?? 'unknown';
    this.retryAfterSec = options.retryAfterSec ?? null;
    this.fields = options.fields ?? null;
  }

  get isNetworkError(): boolean {
    return this.code === 'network_error' || this.code === 'timeout';
  }

  get isRateLimited(): boolean {
    return this.status === 429 || this.code === 'rate_limited';
  }
}

/** 화면에 그대로 보여 줄 수 있는 한 문장으로 바꾼다. */
export function toUserMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.isRateLimited && error.retryAfterSec) {
      return `${error.message} (${error.retryAfterSec}초 뒤 다시 시도)`;
    }
    return error.message;
  }
  if (error instanceof Error && error.message) return error.message;
  return '알 수 없는 오류가 발생했어요. 잠시 뒤 다시 시도해 주세요.';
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
  error?: { code?: string; message?: string; fields?: unknown[] };
}

export interface ApiClient {
  readonly baseUrl: string;
  health(options?: RequestOptions): Promise<HealthResponse>;
  meta(options?: RequestOptions): Promise<MetaResponse>;
  listPlaces(query?: ListPlacesQuery, options?: RequestOptions): Promise<ListPlacesResponse>;
  createPlace(payload: PlacePayload, options?: RequestOptions): Promise<Place>;
  getPlace(id: string, options?: RequestOptions): Promise<Place>;
  updatePlace(id: string, patch: PlacePatch, options?: RequestOptions): Promise<Place>;
  deletePlace(id: string, options?: RequestOptions): Promise<{ deleted: boolean; id: string }>;
  extractPlace(input: ExtractInput, options?: RequestOptions): Promise<ExtractResponse>;
  searchPlaces(q: string, limit?: number, options?: RequestOptions): Promise<PlaceSearchResponse>;
  recommendations(mood?: string | null, limit?: number, options?: RequestOptions): Promise<RecommendationsResponse>;
}

export function createApiClient(options: ApiClientOptions): ApiClient {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const doFetch: FetchLike =
    options.fetchImpl ?? ((url, init) => (globalThis as unknown as { fetch: FetchLike }).fetch(url, init));

  async function request<T>(
    path: string,
    init: { method?: string; body?: unknown; signal?: AbortSignal; headers?: Record<string, string> } = {},
  ): Promise<T> {
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    const external = init.signal;
    const forwardAbort = () => controller.abort();
    if (external) {
      if (external.aborted) controller.abort();
      else external.addEventListener('abort', forwardAbort);
    }

    const headers: Record<string, string> = { Accept: 'application/json', ...(init.headers ?? {}) };
    const body = init.body === undefined ? undefined : JSON.stringify(init.body);
    if (body !== undefined) headers['Content-Type'] = 'application/json';

    let response: HttpResponseLike;
    try {
      response = await doFetch(`${baseUrl}${path}`, { method: init.method ?? 'GET', headers, body, signal: controller.signal });
    } catch (cause) {
      if (timedOut) {
        throw new ApiError(`서버 응답이 ${Math.round(timeoutMs / 1000)}초 안에 오지 않았어요. 잠시 뒤 다시 시도해 주세요.`, {
          code: 'timeout',
          cause,
        });
      }
      if (external?.aborted) throw new ApiError('요청을 취소했어요.', { code: 'aborted', cause });
      throw new ApiError('네트워크에 연결하지 못했어요. 입력한 내용은 그대로 두었어요.', { code: 'network_error', cause });
    } finally {
      clearTimeout(timer);
      external?.removeEventListener('abort', forwardAbort);
    }

    const raw = await response.text().catch(() => '');
    let data: unknown = null;
    if (raw.trim()) {
      try {
        data = JSON.parse(raw) as unknown;
      } catch (cause) {
        throw new ApiError('서버 응답을 읽지 못했어요. 잠시 뒤 다시 시도해 주세요.', {
          status: response.status,
          code: 'invalid_response',
          cause,
        });
      }
    }

    if (!response.ok) {
      const errorBody = (data ?? {}) as ErrorBody;
      const code = errorBody.error?.code ?? `http_${response.status}`;
      const message = errorBody.error?.message ?? '요청을 처리하지 못했어요. 잠시 뒤 다시 시도해 주세요.';
      const retryAfterHeader = response.headers?.get('Retry-After') ?? null;
      const retryAfter = retryAfterHeader ? Number(retryAfterHeader) : null;
      throw new ApiError(message, {
        status: response.status,
        code,
        retryAfterSec: retryAfter !== null && Number.isFinite(retryAfter) ? retryAfter : null,
        fields: errorBody.error?.fields ?? null,
      });
    }

    return data as T;
  }

  return {
    baseUrl,
    health: (opts) => request<HealthResponse>('/api/health', { signal: opts?.signal }),
    meta: (opts) => request<MetaResponse>('/api/meta', { signal: opts?.signal }),
    listPlaces: (query = {}, opts) =>
      request<ListPlacesResponse>(
        `/api/places${buildQuery({
          tag: query.tag,
          status: query.status,
          category: query.category,
          q: query.q,
          sort: query.sort,
          limit: query.limit,
        })}`,
        { signal: opts?.signal },
      ),
    createPlace: (payload, opts) =>
      request<Place>('/api/places', { method: 'POST', body: payload, signal: opts?.signal }),
    getPlace: (id, opts) => request<Place>(`/api/places/${encodeURIComponent(id)}`, { signal: opts?.signal }),
    updatePlace: (id, patch, opts) =>
      request<Place>(`/api/places/${encodeURIComponent(id)}`, { method: 'PATCH', body: patch, signal: opts?.signal }),
    deletePlace: (id, opts) =>
      request<{ deleted: boolean; id: string }>(`/api/places/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        signal: opts?.signal,
      }),
    extractPlace: (input, opts) =>
      request<ExtractResponse>('/api/places/extract', {
        method: 'POST',
        body: { url: input.url ?? null, text: input.text ?? null, save: input.save ?? false },
        signal: opts?.signal,
      }),
    searchPlaces: (q, limit = 5, opts) =>
      request<PlaceSearchResponse>(`/api/places/search${buildQuery({ q, limit })}`, { signal: opts?.signal }),
    recommendations: (mood = null, limit = 3, opts) =>
      request<RecommendationsResponse>(`/api/recommendations${buildQuery({ mood, limit })}`, { signal: opts?.signal }),
  };
}

export type { Category };
