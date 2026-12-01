import { normalizeShareUrl } from './shareInput';

/**
 * 같은 초안이 두 번 저장되지 않도록 막는 클라이언트 측 장치.
 * (서버 멱등 키는 다음 스프린트 과제다 — `docs/ios-app-store-roadmap.md`)
 */
export type SaveAttempt = 'started' | 'in_flight' | 'duplicate';

export function createDraftKey(parts: { url?: string | null; text?: string | null; name?: string | null }): string {
  const normalize = (value: string | null | undefined) => (value ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
  const url = parts.url ? normalizeShareUrl(parts.url) : '';
  const name = normalize(parts.name);
  const text = normalize(parts.text).slice(0, 60);
  return [url, name, text].join('|');
}

export class SaveGuard {
  private readonly inFlight = new Set<string>();
  private readonly done = new Set<string>();

  tryStart(key: string): SaveAttempt {
    if (this.done.has(key)) return 'duplicate';
    if (this.inFlight.has(key)) return 'in_flight';
    this.inFlight.add(key);
    return 'started';
  }

  succeed(key: string): void {
    this.inFlight.delete(key);
    this.done.add(key);
  }

  fail(key: string): void {
    this.inFlight.delete(key);
  }

  isSaving(key: string): boolean {
    return this.inFlight.has(key);
  }

  isSaved(key: string): boolean {
    return this.done.has(key);
  }

  /** 저장을 되돌렸을 때: 같은 초안을 다시 저장할 수 있게 기록을 지운다. */
  forget(key: string): void {
    this.inFlight.delete(key);
    this.done.delete(key);
  }

  clear(): void {
    this.inFlight.clear();
    this.done.clear();
  }
}
