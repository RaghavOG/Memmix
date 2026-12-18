import {
  detectAllProviders,
  getProviderAdapter,
  getVaultDir,
  loadConfig,
  loadVaultManifest,
  verifyVaultIntegrity,
  archiveBundlesToVault,
  type ProviderId,
  type SessionBundle,
} from '@memmix/core';
import os from 'node:os';
import pc from 'picocolors';

export async function runVault(action = 'status'): Promise<void> {
  if (action === 'snapshot') {
    const config = await loadConfig();
    const deviceId = config?.deviceId || os.hostname().toLowerCase().replace(/[^a-z0-9-_]/g, '-');
    const detected = await detectAllProviders(config);
    const bundles: SessionBundle[] = [];
    for (const d of detected) {
      if (!d.detected) continue;
      const adapter = getProviderAdapter(d.provider as ProviderId, config);
      const files = await adapter.discover();
      const label = config?.providers[d.provider]?.accountLabel || 'default';
      for (const f of files) {
        const b = await adapter.parse(f, {
          deviceId,
          accountLabel: label,
          redact: config?.redactSecrets ?? true,
        }).catch(() => null);
        if (b) bundles.push(b);
      }
    }
    const res = await archiveBundlesToVault(bundles);
    console.log(pc.green(`✓ Vault snapshot complete (${res.archivedCount} new/updated, ${res.totalSessions} total sessions preserved).`));
    return;
  }

  if (action === 'verify') {
    const res = await verifyVaultIntegrity();
    if (res.ok) {
      console.log(
        pc.green(
          `✓ Vault integrity verified (${res.verifiedBlobs} blobs, ${res.ledgerEntries} append-only ledger entries, 0 errors)`
        )
      );
    } else {
      console.error(pc.red(`✗ Vault verification found ${res.errors.length} issue(s):`));
      for (const e of res.errors.slice(0, 15)) {
        console.error(pc.red(`  - ${e}`));
      }
      process.exitCode = 1;
    }
    return;
  }

  const m = await loadVaultManifest();
  console.log('');
  console.log(pc.bold('Memmix Local Append-Only Vault'));
  console.log(`  Directory:     ${pc.cyan(getVaultDir())}`);
  console.log(`  Blobs:         ${m.blobCount}`);
  console.log(`  Ledger chains: ${m.ledgerCount}`);
  console.log(`  Sessions:      ${Object.keys(m.sessionHashes).length}`);
  console.log(`  Last verified: ${m.lastVerifiedAt || 'never'}`);
  console.log(`  Integrity:     ${m.lastVerifyOk === false ? pc.red('FAILED') : m.lastVerifyOk === true ? pc.green('OK') : pc.yellow('unverified')}`);
  console.log('');
  console.log(pc.dim('Run `memmix vault snapshot` to snapshot all local chats or `memmix vault verify` to verify SHA-256 checksums.'));
}
