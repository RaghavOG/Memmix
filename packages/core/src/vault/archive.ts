import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ensureMemmixDirs, getVaultDir } from '../config.js';
import type { SessionBundle } from '../types.js';

export interface VaultLedgerEntry {
  seq: number;
  timestamp: string;
  sessionId: string;
  provider: string;
  sourceFile: string;
  contentHash: string;
  blobHash: string;
  messageCount: number;
  prevChainHash: string;
  chainHash: string;
}

export interface VaultManifest {
  version: 1;
  blobCount: number;
  ledgerCount: number;
  lastArchivedAt?: string;
  lastVerifiedAt?: string;
  lastVerifyOk?: boolean;
  sessionHashes: Record<string, string>;
  sessionBlobs: Record<string, string>;
}

export interface VaultVerifyResult {
  ok: boolean;
  verifiedBlobs: number;
  ledgerEntries: number;
  errors: string[];
  lastVerifiedAt: string;
}

/**
 * In-process async mutex: ledger appends and manifest read-modify-write cycles must not interleave
 * (e.g. the local server's refresh and a sync running in the same process).
 */
let vaultLockTail: Promise<void> = Promise.resolve();
function withVaultLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = vaultLockTail.then(fn, fn);
  vaultLockTail = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

function sha256Hex(input: string | Buffer): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

function computeChainHash(entry: Omit<VaultLedgerEntry, 'chainHash'>): string {
  return sha256Hex(
    JSON.stringify({
      seq: entry.seq,
      timestamp: entry.timestamp,
      sessionId: entry.sessionId,
      provider: entry.provider,
      contentHash: entry.contentHash,
      blobHash: entry.blobHash,
      messageCount: entry.messageCount,
      prevChainHash: entry.prevChainHash,
    })
  );
}

export async function loadVaultManifest(): Promise<VaultManifest> {
  const manifestPath = path.join(getVaultDir(), 'manifest.json');
  try {
    const raw = await fs.readFile(manifestPath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<VaultManifest>;
    return {
      version: 1,
      blobCount: parsed.blobCount ?? 0,
      ledgerCount: parsed.ledgerCount ?? 0,
      lastArchivedAt: parsed.lastArchivedAt,
      lastVerifiedAt: parsed.lastVerifiedAt,
      lastVerifyOk: parsed.lastVerifyOk,
      sessionHashes: parsed.sessionHashes ?? {},
      sessionBlobs: parsed.sessionBlobs ?? {},
    };
  } catch {
    return {
      version: 1,
      blobCount: 0,
      ledgerCount: 0,
      sessionHashes: {},
      sessionBlobs: {},
    };
  }
}

async function saveVaultManifest(manifest: VaultManifest): Promise<void> {
  await ensureMemmixDirs();
  const manifestPath = path.join(getVaultDir(), 'manifest.json');
  await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2), { encoding: 'utf8', mode: 0o600 });
}

async function readLedgerTail(): Promise<{ count: number; lastChainHash: string }> {
  const ledgerPath = path.join(getVaultDir(), 'ledger.jsonl');
  try {
    const raw = await fs.readFile(ledgerPath, 'utf8');
    const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length === 0) return { count: 0, lastChainHash: 'GENESIS' };
    const last = JSON.parse(lines[lines.length - 1]) as VaultLedgerEntry;
    return { count: lines.length, lastChainHash: last.chainHash || 'GENESIS' };
  } catch {
    return { count: 0, lastChainHash: 'GENESIS' };
  }
}

export async function archiveBundlesToVault(bundles: SessionBundle[]): Promise<{
  archivedCount: number;
  totalSessions: number;
}> {
  return withVaultLock(() => archiveBundlesToVaultUnlocked(bundles));
}

async function archiveBundlesToVaultUnlocked(bundles: SessionBundle[]): Promise<{
  archivedCount: number;
  totalSessions: number;
}> {
  if (bundles.length === 0) {
    const m = await loadVaultManifest();
    return { archivedCount: 0, totalSessions: Object.keys(m.sessionHashes).length };
  }

  await ensureMemmixDirs();
  const vaultDir = getVaultDir();
  const blobsDir = path.join(vaultDir, 'blobs');
  const ledgerPath = path.join(vaultDir, 'ledger.jsonl');

  const manifest = await loadVaultManifest();
  let { count: ledgerCount, lastChainHash } = await readLedgerTail();
  let archivedCount = 0;
  const newLines: string[] = [];

  for (const bundle of bundles) {
    const sid = bundle.session.id;
    const contentHash = bundle.session.contentHash;
    if (manifest.sessionHashes[sid] === contentHash) continue;

    const payload = JSON.stringify(bundle);
    const blobHash = sha256Hex(payload);
    const blobPath = path.join(blobsDir, `${blobHash}.json`);

    // Immutable content-addressed blob: never overwrite existing blob
    try {
      await fs.access(blobPath);
    } catch {
      await fs.writeFile(blobPath, payload, { encoding: 'utf8', mode: 0o600 });
      manifest.blobCount += 1;
    }

    ledgerCount += 1;
    const baseEntry: Omit<VaultLedgerEntry, 'chainHash'> = {
      seq: ledgerCount,
      timestamp: new Date().toISOString(),
      sessionId: sid,
      provider: bundle.session.provider,
      sourceFile: bundle.session.sourceFile,
      contentHash,
      blobHash,
      messageCount: bundle.messages.length,
      prevChainHash: lastChainHash,
    };
    const chainHash = computeChainHash(baseEntry);
    const entry: VaultLedgerEntry = { ...baseEntry, chainHash };
    lastChainHash = chainHash;
    newLines.push(JSON.stringify(entry));

    manifest.sessionHashes[sid] = contentHash;
    manifest.sessionBlobs[sid] = blobHash;
    archivedCount += 1;
  }

  if (newLines.length > 0) {
    await fs.appendFile(ledgerPath, `${newLines.join('\n')}\n`, { encoding: 'utf8', mode: 0o600 });
    manifest.ledgerCount = ledgerCount;
    manifest.lastArchivedAt = new Date().toISOString();
    await saveVaultManifest(manifest);
  }

  return {
    archivedCount,
    totalSessions: Object.keys(manifest.sessionHashes).length,
  };
}

export async function verifyVaultIntegrity(): Promise<VaultVerifyResult> {
  return withVaultLock(verifyVaultIntegrityUnlocked);
}

async function verifyVaultIntegrityUnlocked(): Promise<VaultVerifyResult> {
  await ensureMemmixDirs();
  const vaultDir = getVaultDir();
  const ledgerPath = path.join(vaultDir, 'ledger.jsonl');
  const blobsDir = path.join(vaultDir, 'blobs');
  const manifest = await loadVaultManifest();
  const errors: string[] = [];
  const checkedBlobs = new Set<string>();
  let ledgerEntries = 0;

  try {
    const raw = await fs.readFile(ledgerPath, 'utf8');
    const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
    let expectedPrev = 'GENESIS';

    for (let i = 0; i < lines.length; i += 1) {
      ledgerEntries += 1;
      let entry: VaultLedgerEntry;
      try {
        entry = JSON.parse(lines[i]) as VaultLedgerEntry;
      } catch {
        errors.push(`Corrupted JSON at ledger line ${i + 1}`);
        continue;
      }

      if (entry.prevChainHash !== expectedPrev) {
        errors.push(`Chain break at ledger seq ${entry.seq} (line ${i + 1})`);
      }
      const expectedChain = computeChainHash({
        seq: entry.seq,
        timestamp: entry.timestamp,
        sessionId: entry.sessionId,
        provider: entry.provider,
        sourceFile: entry.sourceFile,
        contentHash: entry.contentHash,
        blobHash: entry.blobHash,
        messageCount: entry.messageCount,
        prevChainHash: entry.prevChainHash,
      });
      if (entry.chainHash !== expectedChain) {
        errors.push(`Ledger hash mismatch at seq ${entry.seq}`);
      }
      expectedPrev = entry.chainHash;

      if (!checkedBlobs.has(entry.blobHash)) {
        const blobPath = path.join(blobsDir, `${entry.blobHash}.json`);
        try {
          const blobData = await fs.readFile(blobPath, 'utf8');
          const actualHash = sha256Hex(blobData);
          if (actualHash !== entry.blobHash) {
            errors.push(`Blob checksum mismatch for ${entry.blobHash.slice(0, 12)} (session ${entry.sessionId})`);
          } else {
            checkedBlobs.add(entry.blobHash);
          }
        } catch {
          errors.push(`Missing vault blob ${entry.blobHash.slice(0, 12)} for session ${entry.sessionId}`);
        }
      }
    }
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code !== 'ENOENT') {
      errors.push(err instanceof Error ? err.message : 'Unable to read vault ledger');
    }
  }

  const lastVerifiedAt = new Date().toISOString();
  const ok = errors.length === 0;
  manifest.lastVerifiedAt = lastVerifiedAt;
  manifest.lastVerifyOk = ok;
  await saveVaultManifest(manifest);

  return {
    ok,
    verifiedBlobs: checkedBlobs.size,
    ledgerEntries,
    errors,
    lastVerifiedAt,
  };
}
