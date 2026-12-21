import type { NormalizedMessage, NormalizedSession, StorageAdapter, SyncState } from '../types.js';

export interface MultiAdapterReport {
  adapterName: string;
  ok: boolean;
  error?: string;
}

export interface MultiAdapterFailure {
  adapterName: string;
  operation: 'upsertSession' | 'upsertMessages' | 'close';
  sessionId?: string;
  error: string;
}

function errorText(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}

export class MultiStorageAdapter implements StorageAdapter {
  readonly name: string;
  private activeAdapters: StorageAdapter[] = [];
  /** Connection results, one per configured adapter. */
  public readonly reports: MultiAdapterReport[] = [];
  /** Per-adapter failures from upsertSession / upsertMessages / close. */
  public readonly failures: MultiAdapterFailure[] = [];

  constructor(private readonly adapters: StorageAdapter[]) {
    this.name = adapters.map((a) => a.name).join('+');
  }

  /** True when any adapter failed to connect or failed any write/close. */
  get hasFailures(): boolean {
    return this.failures.length > 0 || this.reports.some((r) => !r.ok);
  }

  /** Names of adapters that connected and had no failures. */
  get healthyAdapterNames(): string[] {
    const failed = new Set(this.failures.map((f) => f.adapterName));
    return this.activeAdapters.map((a) => a.name).filter((n) => !failed.has(n));
  }

  async connect(): Promise<void> {
    const results = await Promise.allSettled(this.adapters.map((a) => a.connect()));
    this.activeAdapters = [];
    this.reports.length = 0;
    for (let i = 0; i < results.length; i++) {
      const res = results[i];
      const adapter = this.adapters[i];
      if (res.status === 'fulfilled') {
        this.activeAdapters.push(adapter);
        this.reports.push({ adapterName: adapter.name, ok: true });
      } else {
        this.reports.push({ adapterName: adapter.name, ok: false, error: errorText(res.reason) });
      }
    }
    if (this.activeAdapters.length === 0) {
      const details = this.reports.map((r) => `${r.adapterName}: ${r.error}`).join('; ');
      throw new Error(`All storage destinations failed to connect (${details})`);
    }
  }

  private async runOnAll(
    operation: MultiAdapterFailure['operation'],
    fn: (a: StorageAdapter) => Promise<void>,
    sessionId?: string
  ): Promise<void> {
    const results = await Promise.allSettled(this.activeAdapters.map((a) => fn(a)));
    const failed: MultiAdapterFailure[] = [];
    results.forEach((res, i) => {
      if (res.status === 'rejected') {
        failed.push({ adapterName: this.activeAdapters[i].name, operation, sessionId, error: errorText(res.reason) });
      }
    });
    if (failed.length > 0) {
      this.failures.push(...failed);
      // Throw so callers never mark this session (or the whole run, for close) as synced.
      throw new Error(failed.map((f) => `${f.adapterName} ${operation} failed: ${f.error}`).join('; '));
    }
  }

  async upsertSession(session: NormalizedSession): Promise<void> {
    await this.runOnAll('upsertSession', (a) => a.upsertSession(session), session.id);
  }

  async upsertMessages(sessionId: string, messages: NormalizedMessage[]): Promise<void> {
    await this.runOnAll('upsertMessages', (a) => a.upsertMessages(sessionId, messages), sessionId);
  }

  async getLastSyncState(): Promise<Partial<SyncState>> {
    return {};
  }

  async close(): Promise<void> {
    await this.runOnAll('close', (a) => a.close());
  }
}
