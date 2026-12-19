import { ApiError, toUserMessage, type ApiClient } from '../api/client';
import type { ExtractResponse, Place, PlaceAnalysisJob, PlacePayload } from '../api/types';
import { normalizeShareUrl, parseSharedIntent, type SharedPayload } from '../utils/shareInput';
import { randomAuthState } from './oauthRedirect';

export interface AnalysisStore { read(): Promise<string | null>; write(value: string): Promise<void> }
export type ReviewStatus = 'queued' | 'extracting' | 'ready' | 'needs_caption' | 'error' | 'canceled' | 'saved';
export interface AnalysisReview {
  id: string;
  key: string;
  remoteId: string | null;
  payload: SharedPayload;
  status: ReviewStatus;
  result: ExtractResponse | null;
  message: string | null;
  /** 서버가 준 오류 코드(예: `ai_daily_limit_reached`). 없으면 null. */
  errorCode?: string | null;
  createdAt: number;
  updatedAt: number;
  attempts: number;
  canceledLocally: boolean;
  savedPlaceId: string | null;
  savedPlace: Place | null;
  /** 공유 시트에서 고른 폴더(있으면 접수 화면이 미리 선택한다). */
  folderId: string | null;
  notificationKey: string | null;
  readResultKey?: string | null;
  serverPush?: boolean;
}

type AnalysisApi = Pick<ApiClient, 'startPlaceAnalysis' | 'listPlaceAnalyses' | 'getPlaceAnalysis' | 'retryPlaceAnalysis' | 'cancelPlaceAnalysis' | 'savePlaceAnalysis' | 'createPlace' | 'getPlace'>;
interface QueueOptions {
  now?: () => number;
  makeId?: () => string;
  isAuthorized?: () => boolean;
  onResult?: (job: AnalysisReview) => Promise<void>;
}

/** 동일 링크의 공유 문구·추적 파라미터 차이는 새 분석으로 세지 않는다. */
export function analysisPayloadKey(payload: Pick<SharedPayload, 'url' | 'caption'>): string {
  return payload.url ? `url:${normalizeShareUrl(payload.url)}` : `text:${payload.caption.replace(/\s+/g, ' ').trim().toLowerCase()}`;
}

export function buildAnalysisReviewLink(id: string): string { return `pinmap://analysis/${encodeURIComponent(id)}`; }
export function parseAnalysisReviewLink(url: string | null | undefined): string | null {
  const match = /^pinmap:\/{2,3}analysis\/([^/?#]+)(?:[?#].*)?$/i.exec((url ?? '').trim());
  if (!match?.[1]) return null;
  try { const id = decodeURIComponent(match[1]); return /^[a-zA-Z0-9_-]{1,128}$/.test(id) ? id : null; } catch { return null; }
}
/** 서버가 중복(이미 담은 장소·이미 담은 링크) 안내에 붙인 `?check=1` 딥링크인지. */
export function parseAnalysisReviewCheck(url: string | null | undefined): boolean {
  return parseAnalysisReviewLink(url) !== null && /[?&]check=1(?:&|#|$)/i.test((url ?? '').trim());
}

function readableError(error: unknown): string {
  if (error instanceof ApiError && [404, 405, 501, 503].includes(error.status ?? 0)) {
    return 'AI 분석 연결을 확인해 주세요. 받은 링크와 글은 그대로 두었어요.';
  }
  return toUserMessage(error);
}

function resultStatus(remote: PlaceAnalysisJob): ReviewStatus {
  if (remote.saved_place_id) return 'saved';
  if (remote.status === 'queued') return 'queued';
  if (remote.status === 'running') return 'extracting';
  if (remote.status === 'failed') return 'error';
  if (remote.status === 'canceled') return 'canceled';
  return remote.result?.seek_text ? 'needs_caption' : 'ready';
}

function reviewResultKey(job: AnalysisReview): string | null {
  return ['ready', 'needs_caption', 'error'].includes(job.status)
    ? `${job.remoteId ?? job.id}:${job.attempts}:${job.status}` : null;
}

export function hasUnreadAnalysisResult(job: AnalysisReview): boolean {
  const key = reviewResultKey(job);
  return key !== null && key !== job.readResultKey;
}

/** 계정·서버별 인스턴스. 접수 기록을 먼저 저장하고, 분석과 확인 저장을 분리한다. */
export class AnalysisQueue {
  private jobs: AnalysisReview[] = [];
  private initialized: Promise<void> | null = null;
  private actions: Promise<void> = Promise.resolve();
  private readonly listeners = new Set<() => void>();
  private readonly submitting = new Map<string, Promise<AnalysisReview>>();
  private readonly saving = new Map<string, Promise<Place>>();
  private readonly retrying = new Map<string, Promise<AnalysisReview>>();
  private refreshing: Promise<void> | null = null;
  private readonly now: () => number;
  private readonly makeId: () => string;

  constructor(private readonly api: AnalysisApi, private readonly store: AnalysisStore, private readonly options: QueueOptions = {}) {
    this.now = options.now ?? Date.now;
    this.makeId = options.makeId ?? randomAuthState;
  }

  private authorized(): boolean { return this.options.isAuthorized?.() !== false; }
  private exclusive<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.actions.then(operation);
    this.actions = result.then(() => undefined, () => undefined);
    return result;
  }
  private async commit(): Promise<void> {
    await this.store.write(JSON.stringify({ version: 1, jobs: this.jobs }));
    for (const listener of this.listeners) { try { listener(); } catch { /* 표시 오류로 접수 기록을 지우지 않는다. */ } }
  }
  private replace(id: string, patch: Partial<AnalysisReview>): AnalysisReview {
    const index = this.jobs.findIndex((job) => job.id === id);
    if (index < 0) throw new Error('분석 기록을 찾지 못했어요. 원래 링크를 다시 공유해 주세요.');
    const next = { ...this.jobs[index]!, updatedAt: this.now(), ...patch };
    this.jobs[index] = next;
    return next;
  }
  snapshot(): AnalysisReview[] { return [...this.jobs].sort((a, b) => b.createdAt - a.createdAt); }
  find(id: string): AnalysisReview | null { return this.jobs.find((job) => job.id === id || job.remoteId === id) ?? null; }
  subscribe(listener: () => void): () => void { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }

  async init(): Promise<void> {
    if (!this.initialized) {
      this.initialized = (async () => {
        const raw = await this.store.read();
        if (!raw) return;
        let parsed: { version?: number; jobs?: AnalysisReview[] };
        try { parsed = JSON.parse(raw) as typeof parsed; } catch { throw new Error('분석 기록을 읽지 못했어요. 기록을 지우지 않고 다시 확인할게요.'); }
        if (parsed.version !== 1 || !Array.isArray(parsed.jobs)) throw new Error('분석 기록 형식을 확인하지 못했어요. 기록은 지우지 않았어요.');
        this.jobs = parsed.jobs.filter((job) => job && typeof job.id === 'string' && typeof job.key === 'string' && job.payload && typeof job.payload.caption === 'string');
      })().catch((error: unknown) => { this.initialized = null; throw error; });
    }
    await this.initialized;
  }

  async submit(payload: SharedPayload, onReceipt?: (job: AnalysisReview) => void): Promise<AnalysisReview> {
    await this.init();
    const receipt = await this.exclusive(async () => {
      const key = analysisPayloadKey(payload);
      const existing = this.jobs.find((job) => job.key === key);
      if (existing) return existing;
      const stamp = this.now();
      const job: AnalysisReview = {
        id: this.makeId(), key, remoteId: null, payload, status: payload.source === 'empty' ? 'needs_caption' : 'queued',
        result: null, message: payload.source === 'empty' ? '공유한 내용에서 링크나 글을 찾지 못했어요. 캡션 입력이나 직접 검색을 이용해 주세요.' : null,
        createdAt: stamp, updatedAt: stamp, attempts: 0, canceledLocally: false, savedPlaceId: null, savedPlace: null, folderId: null, notificationKey: null,
      };
      this.jobs.unshift(job);
      try { await this.commit(); } catch (error) {
        this.jobs = this.jobs.filter((item) => item.id !== job.id);
        throw error; // 저장하지 못한 메모리 접수를 재사용하지 않는다.
      }
      return job;
    });
    onReceipt?.(receipt);
    if (receipt.remoteId || receipt.status !== 'queued' || !this.authorized()) return receipt;
    return this.send(receipt.id);
  }

  private send(id: string): Promise<AnalysisReview> {
    const prior = this.submitting.get(id);
    if (prior) return prior;
    const operation = (async () => {
      const current = this.find(id)!;
      if (!this.authorized()) return current;
      try {
        const response = await this.api.startPlaceAnalysis({ url: current.payload.url, text: current.payload.caption || null, idempotency_key: current.id });
        const live = this.find(id)!;
        let remote = response.job;
        if (live.canceledLocally && this.authorized()) remote = (await this.api.cancelPlaceAnalysis(remote.id)).job;
        const next = await this.exclusive(async () => { const value = this.merge(remote, id); await this.commit(); return value; });
        await this.announce(next.id);
        return this.find(id)!;
      } catch (error) {
        return this.exclusive(async () => {
          const live = this.find(id)!;
          const next = this.replace(id, {
            status: live.canceledLocally ? 'canceled' : 'error',
            message: readableError(error),
            errorCode: error instanceof ApiError ? error.code : null,
          });
          await this.commit();
          return next;
        });
      }
    })();
    this.submitting.set(id, operation);
    void operation.finally(() => this.submitting.delete(id)).catch(() => undefined);
    return operation;
  }

  private merge(remote: PlaceAnalysisJob, preferredId?: string): AnalysisReview {
    const existing = (preferredId ? this.find(preferredId) : null)
      ?? this.jobs.find((job) => job.remoteId === remote.id || job.id === remote.idempotency_key);
    const payload = existing?.payload ?? parseSharedIntent({ webUrl: remote.url, text: remote.text });
    const result = existing?.result && JSON.stringify(existing.result) === JSON.stringify(remote.result) ? existing.result : remote.result;
    const canceled = existing?.canceledLocally ?? false;
    const status = remote.saved_place_id ? 'saved' : canceled ? 'canceled' : resultStatus(remote);
    const value: AnalysisReview = {
      id: existing?.id ?? remote.id, key: existing?.key ?? analysisPayloadKey(payload), remoteId: remote.id, payload,
      status, result, message: remote.error?.message ?? null, errorCode: remote.error?.code ?? existing?.errorCode ?? null,
      createdAt: existing?.createdAt ?? (Date.parse(remote.created_at) || this.now()), updatedAt: Date.parse(remote.updated_at) || this.now(),
      attempts: remote.attempts, canceledLocally: canceled, savedPlaceId: remote.saved_place_id ?? null,
      savedPlace: remote.saved_place_id ? result?.saved ?? (existing?.savedPlace?.id === remote.saved_place_id ? existing.savedPlace : null) : null,
      folderId: remote.folder_id ?? existing?.folderId ?? null,
      notificationKey: existing?.notificationKey ?? null,
      readResultKey: existing?.readResultKey ?? null,
      serverPush: remote.idempotency_key.startsWith('iospush_'),
    };
    const index = this.jobs.findIndex((job) => job.id === value.id);
    if (index < 0) this.jobs.unshift(value); else this.jobs[index] = value;
    return value;
  }

  private async announce(id: string): Promise<void> {
    const notified = await this.exclusive(async () => {
      const job = this.find(id);
      if (!job || !job.remoteId || job.canceledLocally || job.serverPush) return null;
      if (job.status === 'saved' ? !job.result?.auto_save : !['ready', 'needs_caption', 'error'].includes(job.status)) return null;
      const key = `${job.remoteId}:${job.attempts}:${job.status}`;
      if (job.notificationKey === key) return null;
      const next = this.replace(job.id, { notificationKey: key, updatedAt: job.updatedAt });
      await this.commit(); // 알림보다 먼저 기록해 재실행/동시 응답에서 중복을 막는다.
      return next;
    });
    if (!notified) return;
    try {
      if (!this.authorized()) throw new Error('알림 전달 전에 세션이 바뀌었어요.');
      await this.options.onResult?.(notified);
    } catch {
      // 동시에 한 번만 예약하되, 전달 실패는 영구적인 알림 누락으로 굳히지 않는다.
      await this.exclusive(async () => {
        const current = this.find(id);
        if (!current || current.notificationKey !== notified.notificationKey) return;
        this.replace(id, { notificationKey: null, updatedAt: current.updatedAt });
        await this.commit();
      }).catch(() => undefined);
    }
  }

  refresh(): Promise<void> {
    if (this.refreshing) return this.refreshing;
    const operation = (async () => {
      await this.init();
      if (!this.authorized()) return;
      const atStart = new Map(this.jobs.map((job) => [job.id, job]));
      const response = await this.api.listPlaceAnalyses();
      const ids = await this.exclusive(async () => {
        const merged = response.items.map((remote) => {
          const current = this.jobs.find((job) => job.remoteId === remote.id || job.id === remote.idempotency_key);
          // 조회를 시작한 뒤 저장·취소·재시도한 값은 오래된 조회 응답으로 덮지 않는다.
          if (current && atStart.get(current.id) !== current) return current.id;
          return this.merge(remote).id;
        });
        await this.commit();
        return merged;
      });
      for (const id of ids) await this.announce(id);
    })();
    this.refreshing = operation;
    void operation.finally(() => { this.refreshing = null; }).catch(() => undefined);
    return operation;
  }

  async resumePending(): Promise<void> {
    await this.init();
    if (!this.authorized()) return;
    await Promise.all(this.jobs.filter((job) => !job.remoteId && job.status === 'queued').map((job) => this.send(job.id)));
  }

  async open(id: string, remoteId?: string): Promise<AnalysisReview | null> {
    await this.init();
    let job = this.find(id) ?? (remoteId ? this.find(remoteId) : null);
    if (!job && this.authorized()) {
      const response = await this.api.getPlaceAnalysis(remoteId ?? id);
      job = await this.exclusive(async () => { const value = this.merge(response.job); await this.commit(); return value; });
    }
    if (job?.savedPlaceId && this.authorized()) {
      const opened = job;
      try {
        const place = await this.api.getPlace(job.savedPlaceId);
        job = await this.exclusive(async () => {
          const current = this.find(opened.id);
          if (!current || current.savedPlaceId !== place.id) return current;
          const next = this.replace(opened.id, { savedPlace: place }); await this.commit(); return next;
        });
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) {
          job = await this.forgetSaved(opened.id, opened.savedPlaceId);
        } else if (opened.savedPlace && error instanceof ApiError && (error.status === 0 || error.status >= 500)) {
          job = this.find(opened.id);
        } else {
          throw error;
        }
      }
    }
    return job;
  }

  async markResultRead(review: AnalysisReview): Promise<void> {
    const key = reviewResultKey(review);
    if (!key) return;
    await this.exclusive(async () => {
      const current = this.find(review.id);
      if (!this.authorized() || !current || current.readResultKey === key || reviewResultKey(current) !== key) return;
      const index = this.jobs.indexOf(current);
      this.jobs[index] = { ...current, readResultKey: key };
      try { await this.commit(); }
      catch (error) { this.jobs[index] = current; throw error; }
    });
  }

  retry(id: string, caption?: string): Promise<AnalysisReview> {
    const prior = this.retrying.get(id);
    if (prior) return prior;
    const operation = this.retryOnce(id, caption);
    this.retrying.set(id, operation);
    void operation.finally(() => this.retrying.delete(id)).catch(() => undefined);
    return operation;
  }

  private async retryOnce(id: string, caption?: string): Promise<AnalysisReview> {
    await this.init();
    const current = this.find(id);
    if (!current) throw new Error('다시 시도할 분석 기록이 없어요.');
    if (this.submitting.has(current.id)) return this.submitting.get(current.id)!;
    if (['queued', 'extracting'].includes(current.status) && current.remoteId) return current;
    const payload = caption === undefined ? current.payload : { ...current.payload, caption: caption.trim(), hasCaption: Boolean(caption.trim()) };
    const pending = await this.exclusive(async () => {
      const job = this.replace(current.id, { payload, key: analysisPayloadKey(payload), canceledLocally: false, status: 'queued', message: null, result: null, readResultKey: null });
      await this.commit();
      return job;
    });
    if (!this.authorized()) return this.find(current.id)!;
    if (!current.remoteId) return this.send(current.id);
    try {
      const response = await this.api.retryPlaceAnalysis(current.remoteId, caption ?? payload.caption);
      const next = await this.exclusive(async () => {
        const reused = response.job.id !== current.remoteId;
        const source = this.find(current.id);
        if (reused && source?.payload === pending.payload) {
          this.replace(current.id, source === pending ? current : { payload: current.payload, key: current.key });
        }
        const value = this.merge(response.job, reused ? undefined : current.id);
        await this.commit();
        return value;
      });
      await this.announce(next.id);
      return this.find(next.id)!;
    } catch (error) {
      return this.exclusive(async () => { const next = this.replace(current.id, { status: 'error', message: readableError(error) }); await this.commit(); return next; });
    }
  }

  async cancel(id: string): Promise<AnalysisReview | null> {
    await this.init();
    const current = this.find(id);
    if (!current || current.savedPlaceId) return current;
    await this.exclusive(async () => { this.replace(current.id, { canceledLocally: true, status: 'canceled', message: '장소 찾기를 멈췄어요. 받은 링크와 글은 그대로 두었어요.' }); await this.commit(); });
    if (current.remoteId && this.authorized()) {
      try {
        const response = await this.api.cancelPlaceAnalysis(current.remoteId);
        await this.exclusive(async () => { this.merge(response.job, current.id); await this.commit(); });
      } catch { /* 입력과 취소 표시를 유지한다. 서버 상태는 재연결 때 다시 확인한다. */ }
    }
    return this.find(current.id);
  }

  save(id: string, payload: PlacePayload): Promise<Place> {
    const pending = this.saving.get(id);
    if (pending) return pending;
    const operation = (async () => {
      await this.init();
      const sending = this.submitting.get(id);
      if (sending) await sending;
      const job = this.find(id);
      if (!job) throw new Error('저장할 분석 기록을 찾지 못했어요.');
      if (!this.authorized()) throw new Error('로그인 상태를 확인한 뒤 다시 저장해 주세요.');
      if (job.savedPlace) return job.savedPlace;
      const place = job.remoteId ? (await this.api.savePlaceAnalysis(job.remoteId, payload)).place : await this.api.createPlace(payload);
      await this.markSaved(id, place);
      return place;
    })();
    this.saving.set(id, operation);
    void operation.finally(() => this.saving.delete(id)).catch(() => undefined);
    return operation;
  }

  async markSaved(id: string, place: Place): Promise<void> {
    await this.init();
    await this.exclusive(async () => {
      this.replace(id, { status: 'saved', savedPlaceId: place.id, savedPlace: place });
      await this.commit();
    });
  }

  async forgetSaved(id: string, expectedPlaceId?: string | null): Promise<AnalysisReview> {
    await this.init();
    return this.exclusive(async () => {
      const job = this.find(id)!;
      if (expectedPlaceId !== undefined && job.savedPlaceId !== expectedPlaceId) return job;
      const status: ReviewStatus = job.result ? (job.result.seek_text ? 'needs_caption' : 'ready') : 'error';
      const result = job.result ? { ...job.result, saved: null, auto_save: undefined } : null;
      const notificationKey = job.remoteId ? `${job.remoteId}:${job.attempts}:${status}` : job.notificationKey;
      const next = this.replace(id, { status, result, notificationKey, savedPlaceId: null, savedPlace: null });
      await this.commit();
      return next;
    });
  }
}

/** 로그인 복원 전 공유도 먼저 기록한다. 앱·네이티브 수신 상태는 기록 성공 뒤에만 초기화한다. */
type PendingAnalysisShare = SharedPayload & { quietly?: boolean };
export class PendingAnalysisShares {
  private actions: Promise<void> = Promise.resolve();
  constructor(private readonly store: AnalysisStore) {}
  private exclusive<T>(operation: () => Promise<T>): Promise<T> { const result = this.actions.then(operation); this.actions = result.then(() => undefined, () => undefined); return result; }
  private async read(): Promise<PendingAnalysisShare[]> {
    const raw = await this.store.read();
    if (!raw) return [];
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) throw new Error('공유 대기 기록을 확인하지 못했어요. 받은 내용은 지우지 않았어요.');
    return value.filter((item): item is PendingAnalysisShare => Boolean(item && typeof item === 'object' && typeof (item as SharedPayload).caption === 'string'));
  }
  list(): Promise<PendingAnalysisShare[]> { return this.exclusive(() => this.read()); }
  put(payload: PendingAnalysisShare): Promise<void> {
    return this.exclusive(async () => {
      const items = await this.read();
      const key = analysisPayloadKey(payload);
      const index = items.findIndex((item) => analysisPayloadKey(item) === key);
      if (index < 0) items.push(payload);
      else if (!payload.quietly && items[index]?.quietly) items[index] = payload;
      await this.store.write(JSON.stringify(items));
    });
  }
  remove(key: string): Promise<void> { return this.exclusive(async () => { const items = await this.read(); await this.store.write(JSON.stringify(items.filter((item) => analysisPayloadKey(item) !== key))); }); }
}
