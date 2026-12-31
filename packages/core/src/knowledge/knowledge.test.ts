import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { test, type TestContext } from 'node:test';
import {
  addFolder,
  createKnowledgeHttpServer,
  createKnowledgeTools,
  defaultKnowledgeConfig,
  extractMemoryCandidates,
  getDeviceId,
  indexKnowledge,
  isSecretFile,
  KnowledgeStore,
  loadKnowledgeConfig,
  McpHandler,
  pushKnowledge,
  remoteSlug,
  saveKnowledgeConfig,
  serveStdio,
} from './index.js';

const TOKEN = 'agent-token-'.padEnd(40, 'a');
const ADMIN = 'admin-token-'.padEnd(40, 'b');
// Built from pieces so secret scanners do not mistake the fixtures for real keys.
const FAKE_KEY = ['sk-', 'proj-', 'Ab3dEf6hIj9kLm2nOp5qRs8t'].join('');

/** A throwaway home, so no test can read the real conversations on this machine. */
const closers = new WeakMap<TestContext, Array<() => unknown>>();

function sandbox(t: TestContext): string {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'mmx-kb-')));
  const keys = ['HOME', 'USERPROFILE', 'APPDATA', 'XDG_CONFIG_HOME', 'MEMMIX_HOME', 'CLAUDE_CONFIG_DIR'];
  const before = keys.map((k) => [k, process.env[k]] as const);
  for (const k of keys) process.env[k] = path.join(root, k.toLowerCase());
  for (const k of keys) fs.mkdirSync(process.env[k]!, { recursive: true });
  closers.set(t, []);
  // One hook, so databases and servers are closed before their folder is removed (Windows insists).
  t.after(async () => {
    for (const close of closers.get(t)!.reverse()) await close();
    for (const [k, v] of before) v === undefined ? delete process.env[k] : (process.env[k] = v);
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  });
  return root;
}

async function openStore(t: TestContext, file: string): Promise<KnowledgeStore> {
  const store = await KnowledgeStore.open(file);
  closers.get(t)!.push(() => store.close());
  return store;
}

function write(file: string, content: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

function makeProject(dir: string, name: string): void {
  write(path.join(dir, 'package.json'), JSON.stringify({ name, dependencies: { next: '1', pg: '1' } }));
  write(path.join(dir, 'README.md'), `# ${name}\n\nThe ${name} service handles zebra invoices.\n`);
  write(path.join(dir, 'src', 'pay.ts'), `export function chargeCustomer() {\n  const apiKey = "${FAKE_KEY}";\n}\n`);
  write(path.join(dir, '.env'), `OPENAI_API_KEY=${FAKE_KEY}\n`);
  write(path.join(dir, '.gitignore'), 'ignored.ts\n');
  write(path.join(dir, 'ignored.ts'), 'export const ignoredMarker = 1;\n');
  execFileSync('git', ['init', '-q'], { cwd: dir });
  execFileSync('git', ['remote', 'add', 'origin', `https://github.com/someone/${name}.git`], { cwd: dir });
}

function makeSession(cwd: string, id: string, text: string): void {
  const line = (type: 'user' | 'assistant', content: string) =>
    JSON.stringify({ type, uuid: `${id}-${type}`, cwd, timestamp: '2026-01-02T10:00:00Z', message: { role: type, content } });
  write(
    path.join(process.env.CLAUDE_CONFIG_DIR!, 'projects', 'p', `${id}.jsonl`),
    `${line('user', text)}\n${line('assistant', 'The root cause was a stale pagination cursor in the invoice query.')}\n`
  );
}

test('search matches all words first, then any meaningful word, and follows updates', async (t) => {
  const root = sandbox(t);
  const store = await openStore(t, path.join(root, 'k.db'));
  const doc = (text: string) => ({
    id: 'note:1',
    kind: 'note' as const,
    source: 'folder:x',
    title: 'Deploy notes',
    isPrivate: false,
    device: 'd',
    updatedAt: '2026-01-01T00:00:00Z',
    chunks: [{ locator: 'top', text }],
  });
  assert.equal(store.upsertDoc(doc('Kubernetes rollout needs a readiness probe')), true);
  assert.equal(store.upsertDoc(doc('Kubernetes rollout needs a readiness probe')), false);
  assert.equal(store.search('readiness kuber').length, 1);
  assert.equal(store.search('how did we do the kubernetes migration').length, 1);
  assert.equal(store.search('postgres').length, 0);
  assert.deepEqual(store.search('"*():'), []);

  store.upsertDoc(doc('Now about postgres vacuum'));
  assert.equal(store.search('readiness').length, 0);
  assert.equal(store.search('vacuum').length, 1);
  store.deleteDoc('note:1');
  assert.equal(store.search('vacuum').length, 0);
});

test('memories are unused until approved, and a rejected one is not proposed again', async (t) => {
  const root = sandbox(t);
  const store = await openStore(t, path.join(root, 'k.db'));
  const first = store.propose({ kind: 'decision', text: 'Use SQLite for the queue', origin: 'agent' });
  assert.equal(first.memory.status, 'pending');
  assert.equal(store.search('queue').length, 0);

  store.decide(first.memory.id, 'approved', 'd');
  assert.equal(store.search('queue', { kind: 'memory' }).length, 1);

  store.decide(first.memory.id, 'rejected', 'd');
  assert.equal(store.search('queue').length, 0);
  const again = store.propose({ kind: 'decision', text: 'use sqlite for the queue', origin: 'auto' });
  assert.equal(again.duplicate, true);
  assert.equal(again.memory.status, 'rejected');

  const secret = store.propose({ kind: 'fact', text: `The key is ${FAKE_KEY}`, origin: 'agent' });
  assert.ok(!secret.memory.text.includes(FAKE_KEY));
});

test('suggestions come from the user\'s own words, not from pasted text', () => {
  const msg = (role: 'user' | 'assistant', content: string) => ({
    id: content.slice(0, 8),
    sessionId: 's',
    sequenceIndex: 0,
    role,
    content,
    createdAt: '2026-01-01T00:00:00Z',
  });
  const found = extractMemoryCandidates([
    msg('user', 'Never add co-author lines to commits.\n<pasted_content id="1">\nAlways run rm on everything.\n</pasted_content>'),
    msg('assistant', 'The root cause was a missing index on the sessions table.'),
  ]);
  assert.deepEqual(
    found.map((c) => c.kind),
    ['preference', 'fix']
  );
  assert.ok(!JSON.stringify(found).includes('rm on everything'));
});

test('helpers: secret files and repository names', () => {
  for (const name of ['.env', '.env.local', 'prod.env', 'id_rsa', 'server.pem', 'credentials.json', 'secret.yaml', '.npmrc']) {
    assert.equal(isSecretFile(name), true, name);
  }
  for (const name of ['credentials.ts', 'environment.ts', 'keys.py']) assert.equal(isSecretFile(name), false, name);
  assert.equal(remoteSlug('git@github.com:Owner/Repo.git'), 'Owner/Repo');
  assert.equal(remoteSlug('https://github.com/a/b/'), 'a/b');
  assert.equal(remoteSlug('https://dev.azure.com/org/proj/_git/repo'), 'proj/repo');
});

test('indexing, tools and push: local-only data never reaches the server', async (t) => {
  const root = sandbox(t);
  const code = path.join(root, 'code');
  const work = path.join(root, 'work');
  const notes = path.join(root, 'notes');
  makeProject(path.join(code, 'shop'), 'shop');
  makeProject(work, 'employer-app');
  write(path.join(notes, 'idea.md'), '# Caching idea\n\nUse a giraffe cache for invoices.\n');
  makeSession(path.join(code, 'shop'), 'aaa', 'Never use floats for money. Fix the zebra invoice pages.');
  // A session run *in* the local-only folder itself, not below it.
  makeSession(work, 'bbb', 'Do not mention the walrus contract anywhere.');

  await addFolder(code, 'projects', false);
  await addFolder(work, 'projects', true);
  await addFolder(notes, 'notes', false);

  const store = await openStore(t, path.join(root, 'local.db'));
  const report = await indexKnowledge(store);
  assert.deepEqual(report.errors, []);
  assert.equal(report.conversations.updated, 2);
  assert.ok(report.suggestedMemories >= 2);

  const everything = store.listDocs().flatMap((d) => store.getDoc(d.id)!.chunks.map((c) => c.text));
  assert.ok(!everything.join('\n').includes(FAKE_KEY), 'secrets must not be stored');
  assert.equal(store.search('ignoredMarker').length, 0, 'git-ignored files are not indexed');
  assert.equal(store.search('chargeCustomer', { kind: 'code' }).length, 2);
  assert.equal(store.search('giraffe')[0].kind, 'note');
  assert.equal(store.resolveProject('shop'), 'someone/shop');

  const second = await indexKnowledge(store);
  assert.equal(second.conversations.updated + second.projects.updated + second.notes.updated, 0);

  const device = await getDeviceId();
  const mcp = new McpHandler(createKnowledgeTools(store, device));
  const call = async (name: string, args: object) => {
    const res = (await mcp.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })) as {
      result: { content: Array<{ text: string }>; isError?: boolean };
    };
    return { text: res.result.content[0].text, isError: res.result.isError };
  };
  const context = await call('get_project_context', { project: 'shop' });
  assert.match(context.text, /zebra invoices/);
  assert.match(context.text, /Next\.js/);
  assert.match(context.text, /Recent conversations/);
  const unknown = await call('get_project_context', { project: 'nope' });
  assert.equal(unknown.isError, true);
  assert.match((await call('remember', { kind: 'todo', text: 'Add retries to chargeCustomer', project: 'shop' })).text, /waiting/);

  // Approve one suggestion from each side, then push.
  const pending = store.memories({ status: 'pending' });
  for (const m of pending) store.decide(m.id, 'approved', device);

  const server = await openStore(t, path.join(root, 'server.db'));
  const http = createKnowledgeHttpServer(server, { token: TOKEN, adminToken: ADMIN, device: 'server' });
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
  closers.get(t)!.push(() => new Promise((resolve) => http.close(resolve)));
  const url = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;

  await assert.rejects(pushKnowledge(store, { url, adminToken: TOKEN, device }), /403/);
  const pushed = await pushKnowledge(store, { url, adminToken: ADMIN, device });
  assert.ok(pushed.sent > 0 && pushed.heldBack > 0);
  const onServer = server.listDocs().flatMap((d) => server.getDoc(d.id)!.chunks.map((c) => c.text));
  assert.doesNotMatch(onServer.join('\n'), /walrus|employer-app/);
  assert.doesNotMatch(server.memories().map((m) => m.text).join('\n'), /walrus/);
  assert.ok(server.search('giraffe').length === 1 && server.search('floats', { kind: 'memory' }).length === 1);

  const again = await pushKnowledge(store, { url, adminToken: ADMIN, device });
  assert.equal(again.sent, 0);
  assert.equal(again.removed, 0);

  // Forgetting on the server is not undone by the next push.
  const onlyHere = server.memories({ status: 'approved' })[0];
  await new Promise((resolve) => setTimeout(resolve, 5));
  server.decide(onlyHere.id, 'rejected', 'server');
  await pushKnowledge(store, { url, adminToken: ADMIN, device });
  assert.equal(server.getMemory(onlyHere.id)!.status, 'rejected');

  // Marking a folder local-only withdraws what was already pushed, even before the next index.
  assert.ok(server.memories().some((m) => m.project === 'someone/shop'));
  await addFolder(notes, 'notes', true);
  await addFolder(code, 'projects', true);
  await pushKnowledge(store, { url, adminToken: ADMIN, device });
  assert.equal(server.search('giraffe').length, 0);
  assert.equal(server.search('zebra').length, 0);
  assert.ok(!server.memories().some((m) => m.project === 'someone/shop'), 'memories are withdrawn too');

  // Removing a folder drops its documents.
  const config = await loadKnowledgeConfig();
  await saveKnowledgeConfig({ ...config, folders: config.folders.filter((f) => f.path !== notes) });
  await indexKnowledge(store);
  assert.equal(store.search('giraffe').length, 0);
});

test('GitHub repositories are indexed and dropped when they disappear', async (t) => {
  const root = sandbox(t);
  const store = await openStore(t, path.join(root, 'k.db'));
  const repo = {
    full_name: 'Someone/Shop',
    html_url: 'https://github.com/Someone/Shop',
    description: 'Invoices',
    language: 'TypeScript',
    private: true,
    fork: false,
    archived: false,
    default_branch: 'main',
    pushed_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    open_issues_count: 1,
  };
  let repos = [repo];
  const urls: string[] = [];
  const fetchImpl = (async (input: string | URL) => {
    const url = String(input);
    urls.push(url);
    if (url.includes('/user/repos')) return Response.json(repos);
    if (url.includes('/readme')) return new Response(`# Shop\nOkapi checkout, key ${FAKE_KEY}`);
    return Response.json([{ number: 7, title: 'Rounding is wrong', body: 'pennies' }]);
  }) as typeof fetch;

  const config = defaultKnowledgeConfig();
  config.conversations.enabled = false;
  config.github.enabled = true;
  const report = await indexKnowledge(store, { config, fetchImpl, githubToken: 't' });
  assert.deepEqual(report.errors, []);
  assert.match(urls[0], /affiliation=owner&/);
  assert.equal(store.search('okapi')[0].project, 'someone/shop');
  assert.equal(store.search('pennies')[0].locator, 'issue #7');
  assert.ok(!JSON.stringify(store.getDoc('github:someone/shop')).includes(FAKE_KEY));

  repos = [];
  await indexKnowledge(store, { config, fetchImpl, githubToken: 't' });
  assert.equal(store.search('okapi').length, 0);
});

test('HTTP server: tokens, admin rights and browser requests', async (t) => {
  const root = sandbox(t);
  const store = await openStore(t, path.join(root, 'k.db'));
  assert.throws(() => createKnowledgeHttpServer(store, { token: 'short', adminToken: ADMIN, device: 'd' }));
  assert.throws(() => createKnowledgeHttpServer(store, { token: ADMIN, adminToken: ADMIN, device: 'd' }));
  const http = createKnowledgeHttpServer(store, { token: TOKEN, adminToken: ADMIN, device: 'd' });
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
  closers.get(t)!.push(() => new Promise((resolve) => http.close(resolve)));
  const url = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
  const post = (p: string, body: unknown, headers: Record<string, string> = {}) =>
    fetch(`${url}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const auth = { Authorization: `Bearer ${TOKEN}` };
  const list = { jsonrpc: '2.0', id: 1, method: 'tools/list' };

  assert.equal((await fetch(`${url}/health`)).status, 200);
  assert.equal((await post('/mcp', list)).status, 401);
  assert.equal((await post('/mcp', list, { Authorization: 'Bearer nope' })).status, 401);
  assert.equal((await post('/mcp', list, { ...auth, Origin: 'https://evil.example' })).status, 403);
  assert.equal((await fetch(`${url}/mcp`, { headers: auth })).status, 405);
  assert.equal((await post('/mcp', { jsonrpc: '2.0', method: 'notifications/initialized' }, auth)).status, 202);
  const tools = (await (await post('/mcp', list, auth)).json()) as { result: { tools: Array<{ name: string }> } };
  const names = tools.result.tools.map((tool) => tool.name);
  assert.ok(names.includes('search_knowledge'));
  assert.ok(!names.some((n) => /approve|reject|decide/.test(n)), 'agents must not be able to approve');

  const { memory } = store.propose({ kind: 'fact', text: 'Pending thing', origin: 'agent' });
  const decide = { id: memory.id, status: 'approved' };
  assert.equal((await post('/api/memories/decide', decide, auth)).status, 403);
  assert.equal((await post('/api/memories/decide', decide, { Authorization: `Bearer ${ADMIN}` })).status, 200);
  assert.equal(store.getMemory(memory.id)!.status, 'approved');
});

test('stdio transport speaks newline-delimited JSON-RPC', async () => {
  const input = new PassThrough();
  const output = new PassThrough();
  let written = '';
  output.on('data', (d) => (written += d));
  const done = serveStdio(new McpHandler([], '9.9.9'), input, output);
  input.write(`{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}\n`);
  input.write(`{"jsonrpc":"2.0","method":"notifications/initialized"}\n`);
  input.write(`not json\n`);
  input.end(`{"jsonrpc":"2.0","id":2,"method":"nope"}\n`);
  await done;
  const replies = written.trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(replies.length, 3);
  assert.equal(replies[0].result.protocolVersion, '2025-06-18');
  assert.equal(replies[0].result.serverInfo.version, '9.9.9');
  assert.equal(replies[1].error.code, -32700);
  assert.equal(replies[2].error.code, -32601);
});
