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
  type ProviderId,
  type SessionBundle,
} from '@memmix/core';
import pc from 'picocolors';
import { buildStorageAdapter } from '../storage-factory.js';
import { resolveDashboardUrl } from './open.js';

export async function runSync(opts: { full?: boolean; provider?: string; dryRun?: boolean }): Promise<void> {
  const config = await loadConfig();
  if (!config) {
    console.error(pc.red('No Memmix configuration found. Run `memmix init` first.'));
    process.exitCode = 1;
    return;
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
    return;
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
    return;
  }

  const storage = await buildStorageAdapter(config);
  await storage.connect();

  let syncedNew = 0;
  let syncedUpdated = 0;
  let skipped = 0;
  const errors: string[] = [];
  const archivedBundles: SessionBundle[] = [];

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
        await storage.upsertSession(bundle.session);
        await storage.upsertMessages(bundle.session.id, bundle.messages);
        state.files[item.file.filePath] = {
          mtimeMs: item.file.mtimeMs,
          size: item.file.size,
          contentHash: bundle.session.contentHash,
          lastSyncedAt: new Date().toISOString(),
          sessionId: bundle.session.id,
        };
        if (isUpdate) syncedUpdated++;
        else syncedNew++;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        errors.push(`${item.providerId}/${item.file.externalId}: ${msg}`);
      }
    }
  } finally {
    await storage.close();
  }

  const synced = syncedNew + syncedUpdated;

  const now = new Date().toISOString();
  state.lastSyncAt = now;
  if (storage instanceof MultiStorageAdapter) {
    for (const rep of storage.reports) {
      state.destinations[rep.adapterName] = {
        lastSuccessAt: rep.ok ? now : state.destinations[rep.adapterName]?.lastSuccessAt,
        lastError: rep.ok ? undefined : rep.error,
        syncedCount: (state.destinations[rep.adapterName]?.syncedCount ?? 0) + (rep.ok ? synced : 0),
      };
    }
  } else {
    state.destinations[storage.name] = {
      lastSuccessAt: now,
      syncedCount: (state.destinations[storage.name]?.syncedCount ?? 0) + synced,
    };
  }

  await saveSyncState(state);
  if (archivedBundles.length > 0) {
    await archiveBundlesToVault(archivedBundles).catch(() => undefined);
  }

  const logLine = `[${now}] synced=${synced} skipped=${skipped} errors=${errors.length} storage=${storage.name}\n`;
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
}
