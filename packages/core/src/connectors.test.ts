import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { MongoClient } from 'mongodb';
import { Pool } from 'pg';
import { GitHubStorageAdapter } from './storage/github.js';
import { MongoStorageAdapter } from './storage/mongodb.js';
import { PostgresStorageAdapter } from './storage/postgres.js';
import type { NormalizedMessage, NormalizedSession } from './types.js';

function makeSession(msgCount: number, hash: string): NormalizedSession {
  return {
    id: 'claude-code:test-laptop:sess-001',
    externalId: 'sess-001',
    provider: 'claude-code',
    deviceId: 'test-laptop',
    accountLabel: 'work',
    title: 'Incremental connector test',
    projectPath: '/tmp/app',
    gitBranch: 'main',
    modelPrimary: 'claude-sonnet-4',
    messageCount: msgCount,
    totalInputTokens: 100 * msgCount,
    totalOutputTokens: 50 * msgCount,
    totalCacheReadTokens: 0,
    startedAt: '2026-12-13T10:00:00.000Z',
    lastMessageAt: `2026-12-13T10:0${msgCount}:00.000Z`,
    sourceFile: '/tmp/sess-001.jsonl',
    contentHash: hash,
  };
}

function makeMessages(count: number): NormalizedMessage[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `claude-code:test-laptop:sess-001#${i}`,
    sessionId: 'claude-code:test-laptop:sess-001',
    sequenceIndex: i,
    role: i % 2 === 0 ? 'user' : 'assistant',
    content: `Message #${i + 1}`,
    createdAt: `2026-12-13T10:0${i}:00.000Z`,
  }));
}

test('GitHubStorageAdapter performs incremental commits on bare remote', async () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'memmix-gh-test-'));
  const prevHome = process.env.MEMMIX_HOME;
  process.env.MEMMIX_HOME = tmpHome;

  try {
    const bareRepo = path.join(tmpHome, 'bare-remote.git');
    fs.mkdirSync(bareRepo, { recursive: true });
    execFileSync('git', ['init', '--bare', bareRepo]);
    const fileUrl = pathToFileURL(bareRepo).href;

    const gh1 = new GitHubStorageAdapter({ repo: fileUrl, branch: 'main', deviceId: 'test-laptop' });
    await gh1.connect();
    await gh1.upsertSession(makeSession(2, 'h1'));
    await gh1.upsertMessages('claude-code:test-laptop:sess-001', makeMessages(2));
    await gh1.close();

    const gh2 = new GitHubStorageAdapter({ repo: fileUrl, branch: 'main', deviceId: 'test-laptop' });
    await gh2.connect();
    await gh2.upsertSession(makeSession(3, 'h2'));
    await gh2.upsertMessages('claude-code:test-laptop:sess-001', makeMessages(3));
    await gh2.close();

    const logOut = execFileSync('git', ['--git-dir', bareRepo, 'log', '--oneline', 'main'], { encoding: 'utf8' });
    assert.equal(logOut.trim().split(/\r?\n/).length, 2);
  } finally {
    if (prevHome === undefined) delete process.env.MEMMIX_HOME;
    else process.env.MEMMIX_HOME = prevHome;
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('PostgresStorageAdapter supports initial + incremental upserts', { skip: !process.env.MEMMIX_TEST_PG_URI }, async () => {
  const pgUri = process.env.MEMMIX_TEST_PG_URI!;
  const pg = new PostgresStorageAdapter({ uri: pgUri, schema: 'public' });
  await pg.connect();
  await pg.upsertSession(makeSession(2, 'h1'));
  await pg.upsertMessages('claude-code:test-laptop:sess-001', makeMessages(2));
  await pg.upsertSession(makeSession(3, 'h2'));
  await pg.upsertMessages('claude-code:test-laptop:sess-001', makeMessages(3));
  await pg.close();

  const pool = new Pool({ connectionString: pgUri });
  const s = await pool.query('SELECT message_count, content_hash FROM memmix_sessions WHERE id = $1', [
    'claude-code:test-laptop:sess-001',
  ]);
  const m = await pool.query('SELECT COUNT(*)::int AS cnt FROM memmix_messages WHERE session_id = $1', [
    'claude-code:test-laptop:sess-001',
  ]);
  await pool.end();

  assert.equal(s.rows[0].message_count, 3);
  assert.equal(s.rows[0].content_hash, 'h2');
  assert.equal(m.rows[0].cnt, 3);
});

test('MongoStorageAdapter supports initial + incremental upserts', { skip: !process.env.MEMMIX_TEST_MONGO_URI }, async () => {
  const mongoUri = process.env.MEMMIX_TEST_MONGO_URI!;
  const mg = new MongoStorageAdapter({
    uri: mongoUri,
    database: 'memmix_e2e',
    sessionsCollection: 'sessions',
    messagesCollection: 'messages',
  });
  await mg.connect();
  await mg.upsertSession(makeSession(2, 'h1'));
  await mg.upsertMessages('claude-code:test-laptop:sess-001', makeMessages(2));
  await mg.upsertSession(makeSession(3, 'h2'));
  await mg.upsertMessages('claude-code:test-laptop:sess-001', makeMessages(3));
  await mg.close();

  const client = new MongoClient(mongoUri);
  await client.connect();
  const db = client.db('memmix_e2e');
  const s = await db.collection('sessions').findOne({ id: 'claude-code:test-laptop:sess-001' });
  const cnt = await db.collection('messages').countDocuments({ sessionId: 'claude-code:test-laptop:sess-001' });
  await client.close();

  assert.equal(s?.messageCount, 3);
  assert.equal(cnt, 3);
});
