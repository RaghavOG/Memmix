import type { NormalizedMessage, NormalizedSession, StorageAdapter, SyncState } from '../types.js';

export interface MultiAdapterReport {
  adapterName: string;
  ok: boolean;
  error?: string;
}

export class MultiStorageAdapter implements StorageAdapter {
  readonly name: string;
  private activeAdapters: StorageAdapter[] = [];
  public readonly reports: MultiAdapterReport[] = [];

  constructor(private readonly adapters: StorageAdapter[]) {
    this.name = adapters.map((a) => a.name).join('+');
  }

  async connect(): Promise<void> {
    const results = await Promise.allSettled(this.adapters.map((a) => a.connect()));
    this.activeAdapters = [];
    for (let i = 0; i < results.length; i++) {
      const res = results[i];
      const adapter = this.adapters[i];
      if (res.status === 'fulfilled') {
        this.activeAdapters.push(adapter);
        this.reports.push({ adapterName: adapter.name, ok: true });
      } else {
        this.reports.push({
          adapterName: adapter.name,
          ok: false,
          error: res.reason instanceof Error ? res.reason.message : String(res.reason),
        });
      }
    }
    if (this.activeAdapters.length === 0) {
      const details = this.reports.map((r) => `${r.adapterName}: ${r.error}`).join('; ');
      throw new Error(`All storage destinations failed to connect (${details})`);
    }
  }

  async upsertSession(session: NormalizedSession): Promise<void> {
    await Promise.allSettled(this.activeAdapters.map((a) => a.upsertSession(session)));
  }

  async upsertMessages(sessionId: string, messages: NormalizedMessage[]): Promise<void> {
    await Promise.allSettled(this.activeAdapters.map((a) => a.upsertMessages(sessionId, messages)));
  }

  async getLastSyncState(): Promise<Partial<SyncState>> {
    return {};
  }

  async close(): Promise<void> {
    await Promise.allSettled(this.activeAdapters.map((a) => a.close()));
  }
}
