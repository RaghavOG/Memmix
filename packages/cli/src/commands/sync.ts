import fs from 'node:fs/promises';
import path from 'node:path';
import {
  archiveBundlesToVault,
  getLogsDir,
  getProviderAdapter,
  loadConfig,
  loadSyncState,
  MultiStorageAdapter,
  saveSyncState,
  type DiscoveredSessionFile,
  type FileSyncCursor,
  type ProviderId,
  type SessionBundle,
} from '@memmix/core';
import pc from 'picocolors';
import { buildStorageAdapter } from '../storage-factory.js';
import { resolveDashboardUrl } from './open.js';

export interface SyncRunResult {
  ok: boolean;
  synced: number;
  skipped: number;
  /** Per-session parse/write errors. */
  errors: string[];
  /** Storage destination failures (connect, write, close/push). */
  storageFailures: string[];
}

export interface SyncOptions {
  full?: boolean;
  provider?: string;
  dryRun?: boolean;
  /** Set process.exitCode = 1 when a storage destination fails (default true; the local server passes false). */
  setExitCode?: boolean;
}

/** CLI entry point for `memmix sync` (exits non-zero when any storage destination failed). */
export async function runSync(opts: SyncOptions): Promise<void> {
  await performSync(opts);
}

export async function performSync(opts: SyncOptions): Promise<SyncRunResult> {
  const result: SyncRunResult = { ok: true, synced: 0, skipped: 0, errors: [], storageFailures: [] };
  const fail = () => {
    result.ok = false;
    if (opts.setExitCode !== false) process.exitCode = 1;
  };
  const config = await loadConfig();
  if (!config) {
    console.error(pc.red('No Memmix configuration found. Run `memmix init` first.'));
    result.storageFailures.push('No Memmix configuration found');
    fail();
    return result;
  }

  const state = await loadSyncState();
  const providerIds: ProviderId[] = opts.provider
    ? [opts.provider as ProviderId]
    : (Object.keys(config.providers) as ProviderId[]).filter((id) => Boolean(config.providers[id]?.enabled));

  const pending: Array<{ providerId: ProviderId; file: DiscoveredSessionFile; accountLabel: string }> = [];

  for (const id of providerIds) {
    const adapter = getProviderAdapter(id, config);
    const files = await adapter.discover();
    const accountLabel = config.providers[id]?.accountLabel || 'default';

    for (const file of files) {
      const prev = state.files[file.filePath];
      if (!opts.full && prev && prev.mtimeMs === file.mtimeMs && prev.size === file.size) {
        continue;
      }
      pending.push({ providerId: id, file, accountLabel });
    }
  }

  if (pending.length === 0) {
    console.log(pc.green('✓ Everything is already up to date (0 changed sessions).'));
    return result;
  }

  console.log(
    pc.cyan(
      `Found ${pending.length} new or updated session${pending.length === 1 ? '' : 's'} to ${opts.dryRun ? 'inspect (dry-run)' : 'sync'}...`
    )
  );

  if (opts.dryRun) {
    for (const item of pending.slice(0, 25)) {
      console.log(`  • [${item.providerId}] ${item.file.externalId}`);
    }
    if (pending.length > 25) {
      console.log(pc.dim(`  ...and ${pending.length - 25} more`));
    }
    return result;
  }

  const storage = await buildStorageAdapter(config);
  await storage.connect();

  let syncedNew = 0;
  let syncedUpdated = 0;
  let skipped = 0;
  const errors = result.errors;
  const storageFailures = result.storageFailures;
  const archivedBundles: SessionBundle[] = [];
  // Cursors are only committed once every destination (including close/push) succeeded.
  const pendingCursors: Array<{ filePath: string; cursor: FileSyncCursor; isUpdate: boolean }> = [];
  let closeError: string | undefined;

  try {
    for (const item of pending) {
      const adapter = getProviderAdapter(item.providerId, config);
      const isUpdate = Boolean(state.files[item.file.filePath]);
      try {
        const bundle = await adapter.parse(item.file, {
          deviceId: config.deviceId,
          accountLabel: item.accountLabel,
          redact: config.redactSecrets,
        });
        if (!bundle) {
          skipped++;
          continue;
        }
        archivedBundles.push(bundle);
        try {
          await storage.upsertSession(bundle.session);
          await storage.upsertMessages(bundle.session.id, bundle.messages);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          storageFailures.push(`${item.providerId}/${item.file.externalId}: ${msg}`);
          continue;
        }
        pendingCursors.push({
          filePath: item.file.filePath,
          isUpdate,
          cursor: {
            mtimeMs: item.file.mtimeMs,
            size: item.file.size,
            contentHash: bundle.session.contentHash,
            lastSyncedAt: new Date().toISOString(),
            sessionId: bundle.session.id,
          },
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        errors.push(`${item.providerId}/${item.file.externalId}: ${msg}`);
      }
    }
  } finally {
    try {
      await storage.close();
    } catch (err) {
      closeError = err instanceof Error ? err.message : String(err);
      storageFailures.push(`${storage.name} close/push: ${closeError}`);
    }
  }

  if (!closeError) {
    for (const p of pendingCursors) {
      state.files[p.filePath] = p.cursor;
      if (p.isUpdate) syncedUpdated++;
      else syncedNew++;
    }
  }
  const synced = syncedNew + syncedUpdated;
  result.synced = synced;
  result.skipped = skipped;
  if (storage instanceof MultiStorageAdapter) {
    for (const rep of storage.reports) {
      if (!rep.ok) storageFailures.push(`${rep.adapterName} connect: ${rep.error}`);
    }
  }

  const now = new Date().toISOString();
  state.lastSyncAt = now;
  if (storage instanceof MultiStorageAdapter) {
    for (const rep of storage.reports) {
      const adapterFailure = storage.failures.find((f) => f.adapterName === rep.adapterName);
      const ok = rep.ok && !adapterFailure;
      state.destinations[rep.adapterName] = {
        lastSuccessAt: ok ? now : state.destinations[rep.adapterName]?.lastSuccessAt,
        lastError: ok ? undefined : rep.error || adapterFailure?.error,
        syncedCount: (state.destinations[rep.adapterName]?.syncedCount ?? 0) + (ok ? synced : 0),
      };
    }
  } else {
    const ok = storageFailures.length === 0;
    state.destinations[storage.name] = {
      lastSuccessAt: ok ? now : state.destinations[storage.name]?.lastSuccessAt,
      lastError: ok ? undefined : storageFailures[0],
      syncedCount: (state.destinations[storage.name]?.syncedCount ?? 0) + synced,
    };
  }

  await saveSyncState(state);
  if (archivedBundles.length > 0) {
    await archiveBundlesToVault(archivedBundles).catch(() => undefined);
  }

  const logLine = `[${now}] synced=${synced} skipped=${skipped} errors=${errors.length} storageFailures=${storageFailures.length} storage=${storage.name}\n`;
  await fs.appendFile(path.join(getLogsDir(), 'sync.log'), logLine, 'utf8').catch(() => undefined);

  console.log(
    pc.green(
      `✓ Synced ${synced} session${synced === 1 ? '' : 's'} (${syncedNew} new, ${syncedUpdated} updated) to ${pc.bold(storage.name)}`
    )
  );
  const dashUrl = await resolveDashboardUrl();
  console.log(pc.dim(`  View in dashboard: ${dashUrl} (or run \`memmix open\`)`));
  if (skipped > 0) console.log(pc.dim(`  Skipped ${skipped} empty session(s).`));
  if (errors.length > 0) {
    console.warn(pc.yellow(`⚠ ${errors.length} session(s) had errors:`));
    for (const e of errors.slice(0, 10)) console.warn(pc.dim(`  - ${e}`));
  }
  if (storageFailures.length > 0) {
    console.error(pc.red(`✗ ${storageFailures.length} storage destination failure(s); affected sessions were not marked as synced:`));
    for (const e of storageFailures.slice(0, 10)) console.error(pc.dim(`  - ${e}`));
    if (closeError) console.error(pc.dim('  Nothing from this run was marked as synced; it will be retried next time.'));
    fail();
  }
  return result;
}
