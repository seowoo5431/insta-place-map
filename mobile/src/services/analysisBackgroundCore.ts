import type { AnalysisReview } from './analysisQueue';

export interface AnalysisBackgroundRuntime {
  setContext(ownerKey: string | null, visibleLocalId: string | null, foreground: boolean): void;
  trackJob(input: { ownerKey: string; localId: string; remoteId: string | null; apiBaseUrl: string; accessToken: string; url: string | null; text: string | null; minAttempts: number }): Promise<boolean>;
  cancelJob(localId: string): void;
  deliverResult(input: { ownerKey: string; localId: string; remoteId: string; attempts: number; status: string; title: string; body: string }): Promise<boolean>;
}
interface BackgroundApi { readonly baseUrl: string; getAccessToken(): string | null }

/** Native Android service is optional in older development clients and on iOS. */
export class AnalysisBackgroundCoordinator {
  readonly available: boolean;
  private enabled = false;
  private readonly canceled = new Set<string>();
  private readonly tracking = new Map<string, { signature: string; promise: Promise<boolean> }>();
  constructor(private readonly runtime: AnalysisBackgroundRuntime | null, private readonly api: BackgroundApi, private readonly ownerKey: string) { this.available = runtime !== null; }
  setContext(enabled: boolean, visibleLocalId: string | null, foreground: boolean): void {
    this.enabled = enabled;
    if (!enabled) this.tracking.clear();
    try { this.runtime?.setContext(enabled ? this.ownerKey : null, enabled ? visibleLocalId : null, foreground && enabled); }
    catch { /* A missing/old development bridge must not lose the persisted receipt. */ }
  }
  private pending(job: AnalysisReview): boolean {
    return !job.canceledLocally && !job.savedPlaceId && job.payload.source !== 'empty' && (job.status === 'queued' || job.status === 'extracting');
  }
  async track(job: AnalysisReview): Promise<boolean> {
    if (!this.enabled || !this.runtime || this.canceled.has(job.id) || !this.pending(job)) return false;
    const token = this.api.getAccessToken();
    if (!token) return false;
    const signature = JSON.stringify([job.remoteId, job.attempts, job.payload.url, job.payload.caption]);
    const prior = this.tracking.get(job.id);
    if (prior?.signature === signature) return prior.promise;
    let request: Promise<boolean>;
    try {
      // Enqueue synchronously before a later explicit cancel can be delivered to native.
      request = this.runtime.trackJob({ ownerKey: this.ownerKey, localId: job.id, remoteId: job.remoteId,
        apiBaseUrl: this.api.baseUrl, accessToken: token, url: job.payload.url, text: job.payload.caption || null,
        minAttempts: Math.max(1, job.attempts + (job.status === 'queued' ? 1 : 0)) });
    } catch { return false; }
    const promise = request.then((accepted) => {
      if (!accepted && this.tracking.get(job.id)?.signature === signature) this.tracking.delete(job.id);
      return accepted && this.enabled;
    }, () => {
      if (this.tracking.get(job.id)?.signature === signature) this.tracking.delete(job.id);
      return false;
    });
    this.tracking.set(job.id, { signature, promise });
    return promise;
  }
  syncJobs(jobs: readonly AnalysisReview[]): void {
    if (!this.enabled) return;
    const pending = jobs.filter((job) => this.pending(job));
    const ids = new Set(pending.map((job) => job.id));
    for (const id of this.tracking.keys()) if (!ids.has(id)) this.stopTracking(id);
    for (const job of pending) void this.track(job);
  }
  allowRetry(localId: string): void { this.canceled.delete(localId); }
  cancelJob(localId: string): void {
    this.canceled.add(localId);
    this.stopTracking(localId);
  }
  private stopTracking(localId: string): void {
    this.tracking.delete(localId);
    if (!this.enabled) return;
    try { this.runtime?.cancelJob(localId); } catch { /* Server cancel and local input preservation remain independent. */ }
  }
  async deliverResult(job: AnalysisReview, title: string, body: string): Promise<boolean | null> {
    if (!this.enabled || this.canceled.has(job.id) || job.canceledLocally || !job.remoteId) return false;
    if (job.status === 'saved' ? !job.result?.auto_save : !['ready', 'needs_caption', 'error'].includes(job.status)) return false;
    if (!this.runtime) return null; // Only absence permits the older JS notification emitter.
    const status = job.status === 'saved' ? 'auto_saved' : job.status === 'ready' ? 'succeeded' : job.status === 'error' ? 'failed' : 'needs_caption';
    try {
      const delivered = await this.runtime.deliverResult({ ownerKey: this.ownerKey, localId: job.id,
        remoteId: job.remoteId, attempts: job.attempts, status, title, body });
      return this.enabled && delivered;
    } catch (error) {
      if (!this.enabled) return false;
      throw error; // Queue releases its reservation; never use a second emitter after a native failure.
    }
  }
}
