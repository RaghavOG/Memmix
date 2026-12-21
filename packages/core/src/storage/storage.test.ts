import assert from 'node:assert/strict';
import test from 'node:test';
import type { NormalizedMessage, NormalizedSession, StorageAdapter, SyncState } from '../types.js';
import { sanitizeDeviceIdForPath } from './github.js';
import { MultiStorageAdapter } from './multi.js';
import { PostgresStorageAdapter } from './postgres.js';

const session = {
  id: 'claude-code:dev:s1',
  externalId: 's1',
  provider: 'claude-code',
  deviceId: 'dev',
  accountLabel: 'acc',
  title: 't',
  messageCount: 1,
  totalInputTokens: 0,
  totalOutputTokens: 0,
  totalCacheReadTokens: 0,
  startedAt: '2026-12-20T10:00:00.000Z',
  lastMessageAt: '2026-12-20T10:00:00.000Z',
  sourceFile: '/tmp/s1.jsonl',
  contentHash: 'h',
} as NormalizedSession;

const messages: NormalizedMessage[] = [
  { id: 'm1', sessionId: session.id, sequenceIndex: 0, role: 'user', content: 'hi', createdAt: session.startedAt },
  { id: 'm2', sessionId: session.id, sequenceIndex: 1, role: 'assistant', content: 'yo', createdAt: session.startedAt },
];

class FakeAdapter implements StorageAdapter {
  calls: string[] = [];
  constructor(
    readonly name: string,
    private readonly failOn: Partial<Record<'connect' | 'upsertSession' | 'upsertMessages' | 'close', boolean>> = {}
  ) {}
  private async step(op: 'connect' | 'upsertSession' | 'upsertMessages' | 'close') {
    this.calls.push(op);
    if (this.failOn[op]) throw new Error(`${this.name} ${op} boom`);
  }
  connect() {
    return this.step('connect');
  }
  upsertSession(_s: NormalizedSession) {
    return this.step('upsertSession');
  }
  upsertMessages(_id: string, _m: NormalizedMessage[]) {
    return this.step('upsertMessages');
  }
  async getLastSyncState(): Promise<Partial<SyncState>> {
    return {};
  }
  close() {
    return this.step('close');
  }
}

test('MultiStorageAdapter records per-adapter write failures and rejects so the session is not marked synced', async () => {
  const good = new FakeAdapter('github');
  const bad = new FakeAdapter('postgres', { upsertMessages: true });
  const multi = new MultiStorageAdapter([good, bad]);
  await multi.connect();
  await multi.upsertSession(session);
  await assert.rejects(() => multi.upsertMessages(session.id, messages), /postgres upsertMessages failed/);
  assert.equal(multi.failures.length, 1);
  assert.deepEqual(
    { adapterName: multi.failures[0].adapterName, operation: multi.failures[0].operation, sessionId: multi.failures[0].sessionId },
    { adapterName: 'postgres', operation: 'upsertMessages', sessionId: session.id }
  );
  assert.ok(multi.hasFailures);
  assert.deepEqual(multi.healthyAdapterNames, ['github']);
  assert.deepEqual(good.calls, ['connect', 'upsertSession', 'upsertMessages'], 'healthy adapter still receives writes');
});

test('MultiStorageAdapter close failures are recorded and rethrown', async () => {
  const multi = new MultiStorageAdapter([new FakeAdapter('github', { close: true }), new FakeAdapter('mongodb')]);
  await multi.connect();
  await assert.rejects(() => multi.close(), /github close failed/);
  assert.equal(multi.failures[0].operation, 'close');
});

test('MultiStorageAdapter connect failures are reported and count as failures', async () => {
  const multi = new MultiStorageAdapter([new FakeAdapter('github'), new FakeAdapter('mongodb', { connect: true })]);
  await multi.connect();
  assert.ok(multi.hasFailures);
  assert.equal(multi.reports.find((r) => r.adapterName === 'mongodb')?.ok, false);
});

test('sanitizeDeviceIdForPath keeps safe ids and neutralises traversal', () => {
  assert.equal(sanitizeDeviceIdForPath('my-laptop_01.local'), 'my-laptop_01.local');
  assert.equal(sanitizeDeviceIdForPath('../../etc'), '.._.._etc');
  assert.ok(!sanitizeDeviceIdForPath('a/b\\c').includes('/'));
  assert.equal(sanitizeDeviceIdForPath('..'), '__');
  assert.equal(sanitizeDeviceIdForPath('.'), '_');
  assert.equal(sanitizeDeviceIdForPath(''), '_');
  assert.equal(sanitizeDeviceIdForPath('x'.repeat(100)).length, 64);
});

interface FakeClient {
  queries: string[];
  released: Array<Error | undefined>;
  query(sql: string, params?: unknown[]): Promise<unknown>;
  release(err?: Error): void;
}

function fakePool(failOnInsert: boolean, failRollback = false) {
  const client: FakeClient = {
    queries: [],
    released: [],
    async query(sql: string) {
      const q = sql.trim().split(/\s+/).slice(0, 3).join(' ');
      this.queries.push(sql.includes('ON CONFLICT (id)') ? 'INSERT ON CONFLICT (id)' : q);
      if (failOnInsert && sql.includes('INSERT')) throw new Error('duplicate key');
      if (failRollback && sql.trim() === 'ROLLBACK') throw new Error('connection lost');
      return { rows: [] };
    },
    release(err?: Error) {
      this.released.push(err);
    },
  };
  return { client, pool: { connect: async () => client } };
}

test('PostgresStorageAdapter replaces a session\'s messages in one transaction and upserts on id', async () => {
  const adapter = new PostgresStorageAdapter({ uri: 'postgres://unused' });
  const { client, pool } = fakePool(false);
  (adapter as unknown as { pool: unknown }).pool = pool;
  await adapter.upsertMessages(session.id, messages);
  assert.deepEqual(client.queries, [
    'BEGIN',
    'DELETE FROM "public".memmix_messages',
    'INSERT ON CONFLICT (id)',
    'INSERT ON CONFLICT (id)',
    'COMMIT',
  ]);
  assert.deepEqual(client.released, [undefined]);
});

test('PostgresStorageAdapter rolls back on error and keeps the connection usable', async () => {
  const adapter = new PostgresStorageAdapter({ uri: 'postgres://unused' });
  const { client, pool } = fakePool(true);
  (adapter as unknown as { pool: unknown }).pool = pool;
  await assert.rejects(() => adapter.upsertMessages(session.id, messages), /duplicate key/);
  assert.equal(client.queries[client.queries.length - 1], 'ROLLBACK');
  assert.deepEqual(client.released, [undefined], 'released back to the pool after a clean rollback');

  const broken = fakePool(true, true);
  (adapter as unknown as { pool: unknown }).pool = broken.pool;
  await assert.rejects(() => adapter.upsertMessages(session.id, messages), /duplicate key/);
  assert.ok(broken.client.released[0] instanceof Error, 'a connection whose rollback failed is discarded');
});
