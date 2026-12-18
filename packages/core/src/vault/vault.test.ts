import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { getVaultDir } from '../config.js';
import type { SessionBundle } from '../types.js';
import { archiveBundlesToVault, verifyVaultIntegrity } from './archive.js';
import { FtsSearchEngine } from './fts.js';

function makeBundle(id: string, hash: string, content: string): SessionBundle {
  return {
    session: {
      id: `antigravity:dev:${id}`,
      externalId: id,
      provider: 'antigravity',
      deviceId: 'dev',
      accountLabel: 'acc',
      title: `Session ${id}`,
      messageCount: 1,
      totalInputTokens: 100,
      totalOutputTokens: 50,
      totalCacheReadTokens: 0,
      startedAt: '2026-12-16T10:00:00.000Z',
      lastMessageAt: '2026-12-16T10:01:00.000Z',
      sourceFile: `/tmp/${id}.jsonl`,
      contentHash: hash,
    },
    messages: [
      {
        id: `m-${id}`,
        sessionId: `antigravity:dev:${id}`,
        sequenceIndex: 0,
        role: 'user',
        content,
        createdAt: '2026-12-16T10:00:00.000Z',
      },
    ],
  };
}

test('archiveBundlesToVault is idempotent, append-only, and detects blob tampering', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'memmix-vault-test-'));
  const prev = process.env.MEMMIX_HOME;
  process.env.MEMMIX_HOME = root;
  try {
    const b1 = makeBundle('s1', 'hash-1', 'Fixed Kubernetes OOMKilled exit code 137');
    const first = await archiveBundlesToVault([b1]);
    assert.equal(first.archivedCount, 1);

    const second = await archiveBundlesToVault([b1]);
    assert.equal(second.archivedCount, 0);

    const okRes = await verifyVaultIntegrity();
    assert.equal(okRes.ok, true);
    assert.equal(okRes.verifiedBlobs, 1);
    assert.equal(okRes.ledgerEntries, 1);

    // Tamper with blob content and assert verify detects checksum mismatch
    const blobsDir = path.join(getVaultDir(), 'blobs');
    const blobFiles = fs.readdirSync(blobsDir);
    assert.equal(blobFiles.length, 1);
    fs.writeFileSync(path.join(blobsDir, blobFiles[0]), '{"tampered":true}', 'utf8');

    const badRes = await verifyVaultIntegrity();
    assert.equal(badRes.ok, false);
    assert.ok(badRes.errors.some((e) => e.includes('checksum mismatch')));
  } finally {
    if (prev === undefined) delete process.env.MEMMIX_HOME;
    else process.env.MEMMIX_HOME = prev;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('FtsSearchEngine indexes and queries messages via SQLite FTS5 safely', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'memmix-fts-test-'));
  const prev = process.env.MEMMIX_HOME;
  process.env.MEMMIX_HOME = root;
  const fts = new FtsSearchEngine();
  try {
    const b1 = makeBundle('f1', 'fh-1', 'Configure Redis Sentinel quorum with postgres://user@db:5432/app');
    const b2 = makeBundle('f2', 'fh-2', 'Debug React hydration mismatch in Server Component');
    await fts.indexBundles([b1, b2]);

    const res = await fts.search('Redis Sentinel');
    if (res !== null) {
      assert.equal(res.engine, 'sqlite-fts5');
      assert.equal(res.matches.length, 1);
      assert.equal(res.matches[0].externalId, 'f1');

      // Ensure punctuation/URL queries don't throw FTS syntax errors
      const urlRes = await fts.search('postgres://user@db:5432/app');
      assert.ok(urlRes !== null);
    }
  } finally {
    fts.close();
    if (prev === undefined) delete process.env.MEMMIX_HOME;
    else process.env.MEMMIX_HOME = prev;
    fs.rmSync(root, { recursive: true, force: true });
  }
});
