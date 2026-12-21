import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { archiveBundlesToVault, verifyVaultIntegrity } from '../vault/archive.js';
import type { SessionBundle } from '../types.js';
import { ConfigValidationError, LocalSessionIndex, validateCustomPath, validateEditableConfigPatch } from './analytics.js';
import { LOCAL_UI_HTML } from './ui-html.js';

const PROVIDER_ENV = [
  'CLAUDE_CONFIG_DIR',
  'CODEX_HOME',
  'COPILOT_HOME',
  'CURSOR_DATA_DIR',
  'GEMINI_CLI_HOME',
  'MEMMIX_ANTIGRAVITY_DIR',
  'MEMMIX_CLAUDE_DIR',
  'MEMMIX_CODEX_DIR',
];

test('UI builds no JavaScript inside HTML attributes from escaped data', () => {
  assert.ok(!/onclick="[^"]*esc\(/.test(LOCAL_UI_HTML), 'no onclick built from esc() values');
  assert.ok(!LOCAL_UI_HTML.includes("onclick=\"window.__openSess(&#39;' + esc("));
  assert.ok(LOCAL_UI_HTML.includes('data-action="open-sess" data-id="'));
  assert.ok(LOCAL_UI_HTML.includes("document.addEventListener('click'"));
  assert.ok(LOCAL_UI_HTML.includes("headers['X-Memmix-Token'] = MEMMIX_TOKEN"));
  assert.ok(!LOCAL_UI_HTML.includes('new EventSource('), 'SSE goes through the token-carrying fetch wrapper');
  // esc() escapes both quote kinds
  assert.ok(LOCAL_UI_HTML.includes(".replace(/\"/g, '&quot;')"));
  assert.ok(LOCAL_UI_HTML.includes(".replace(/'/g, '&#39;')"));
  // Only one raw fetch( call: the wrapper.
  assert.equal((LOCAL_UI_HTML.match(/\bfetch\(/g) || []).length, 1);
});

test('validateCustomPath accepts real directories and rejects roots, home, relative and missing paths', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'memmix-cp-'));
  try {
    assert.equal(validateCustomPath(undefined), null);
    assert.equal(validateCustomPath(''), null);
    assert.equal(validateCustomPath(dir), null);
    assert.match(validateCustomPath(path.parse(dir).root) || '', /filesystem root/);
    assert.match(validateCustomPath(os.homedir()) || '', /home directory/);
    assert.match(validateCustomPath('relative/dir') || '', /absolute/);
    assert.match(validateCustomPath(path.join(dir, 'missing')) || '', /does not exist/);
    const file = path.join(dir, 'f.txt');
    fs.writeFileSync(file, 'x');
    assert.match(validateCustomPath(file) || '', /not a directory/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('validateEditableConfigPatch enforces deviceId format', () => {
  assert.doesNotThrow(() => validateEditableConfigPatch({ deviceId: 'my-laptop.01_x' }));
  assert.doesNotThrow(() => validateEditableConfigPatch({ deviceId: '' }), 'empty keeps the current id');
  for (const bad of ['..', '.', '../etc', 'a/b', 'x'.repeat(65), 'sp ace']) {
    assert.throws(() => validateEditableConfigPatch({ deviceId: bad }), ConfigValidationError, bad);
  }
  assert.throws(
    () => validateEditableConfigPatch({ providers: { 'claude-code': { enabled: true, accountLabel: 'a', customPath: '/' } } }),
    ConfigValidationError
  );
});

test('resolveAllowedArtifactPath serves only raster images inside allowed roots, after realpath', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'memmix-art-'));
  const prevHome = process.env.MEMMIX_HOME;
  const memmixHome = path.join(root, '.memmix');
  process.env.MEMMIX_HOME = memmixHome;
  const index = new LocalSessionIndex();
  try {
    const imports = path.join(memmixHome, 'imports');
    const secrets = path.join(memmixHome, 'secrets');
    const outside = path.join(root, 'outside');
    for (const d of [imports, secrets, outside]) fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(imports, 'ok.png'), 'png');
    fs.writeFileSync(path.join(imports, 'data.json'), '{}');
    fs.writeFileSync(path.join(imports, 'pic.svg'), '<svg/>');
    fs.writeFileSync(path.join(secrets, 'k.png'), 'png');
    fs.writeFileSync(path.join(secrets, 'vault.key'), 'k');
    fs.writeFileSync(path.join(outside, 'secret.png'), 'png');
    let canSymlink = true;
    try {
      fs.symlinkSync(path.join(outside, 'secret.png'), path.join(imports, 'escape.png'));
      fs.symlinkSync(path.join(secrets, 'vault.key'), path.join(imports, 'key.png'));
      fs.symlinkSync(path.join(secrets, 'k.png'), path.join(imports, 'secretimg.png'));
    } catch {
      canSymlink = false; // Windows without Developer Mode
    }

    assert.equal(await index.resolveAllowedArtifactPath(path.join(imports, 'ok.png')), fs.realpathSync.native(path.join(imports, 'ok.png')));
    assert.equal(await index.resolveAllowedArtifactPath(path.join(imports, 'nope.png')), null, 'missing file');
    assert.equal(await index.resolveAllowedArtifactPath(path.join(imports, 'data.json')), null);
    assert.equal(await index.resolveAllowedArtifactPath(path.join(imports, 'pic.svg')), null);
    assert.equal(await index.resolveAllowedArtifactPath(path.join(secrets, 'k.png')), null);
    assert.equal(await index.resolveAllowedArtifactPath(path.join(outside, 'secret.png')), null);
    if (canSymlink) {
      assert.equal(await index.resolveAllowedArtifactPath(path.join(imports, 'escape.png')), null, 'symlink out of root');
      assert.equal(await index.resolveAllowedArtifactPath(path.join(imports, 'key.png')), null, 'symlink to non-image');
      assert.equal(await index.resolveAllowedArtifactPath(path.join(imports, 'secretimg.png')), null, 'symlink into secrets');
    }
    assert.equal(await index.resolveAllowedArtifactPath(`${imports}/../../outside/secret.png`), null);
  } finally {
    index.close();
    if (prevHome === undefined) delete process.env.MEMMIX_HOME;
    else process.env.MEMMIX_HOME = prevHome;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('concurrent vault archive calls keep a valid hash chain', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'memmix-vault-lock-'));
  const prevHome = process.env.MEMMIX_HOME;
  process.env.MEMMIX_HOME = root;
  try {
    const mk = (i: number): SessionBundle => ({
      session: {
        id: `codex:dev:s${i}`,
        externalId: `s${i}`,
        provider: 'codex',
        deviceId: 'dev',
        accountLabel: 'a',
        title: `t${i}`,
        messageCount: 1,
        totalInputTokens: 0,
        totalOutputTokens: 0,
        totalCacheReadTokens: 0,
        startedAt: '2026-12-20T10:00:00.000Z',
        lastMessageAt: '2026-12-20T10:00:00.000Z',
        sourceFile: `/tmp/s${i}`,
        contentHash: `h${i}`,
      },
      messages: [{ id: `m${i}`, sessionId: `codex:dev:s${i}`, sequenceIndex: 0, role: 'user', content: `c${i}`, createdAt: '2026-12-20T10:00:00.000Z' }],
    });
    await Promise.all(Array.from({ length: 8 }, (_, i) => archiveBundlesToVault([mk(i)])));
    const res = await verifyVaultIntegrity();
    assert.equal(res.ledgerEntries, 8);
    assert.ok(res.ok, res.errors.join('; '));
  } finally {
    if (prevHome === undefined) delete process.env.MEMMIX_HOME;
    else process.env.MEMMIX_HOME = prevHome;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// End-to-end: run the built CLI's local server and probe its protections.
// ---------------------------------------------------------------------------

const here = path.dirname(fileURLToPath(import.meta.url));
const cliBin = path.resolve(here, '../../../cli/dist/bin.js');

interface RawResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}

function request(
  port: number,
  opts: { method?: string; path: string; headers?: Record<string, string>; body?: string | Buffer }
): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, method: opts.method || 'GET', path: opts.path, headers: { Host: `127.0.0.1:${port}`, ...opts.headers } },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode || 0, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
      }
    );
    req.on('error', reject);
    if (opts.body) req.write(opts.body);
    req.end();
  });
}

function startServer(home: string): Promise<{ child: ChildProcess; port: number }> {
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, USERPROFILE: home, MEMMIX_HOME: path.join(home, '.memmix') };
  for (const k of PROVIDER_ENV) delete env[k];
  delete env.MEMMIX_SERVE_PORT;
  const child = spawn(process.execPath, [cliBin, 'serve', '--no-open', '--port', '0'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  return new Promise((resolve, reject) => {
    let out = '';
    const timer = setTimeout(() => reject(new Error(`server did not start: ${out}`)), 20000);
    const onData = (d: Buffer) => {
      out += d.toString();
      // eslint-disable-next-line no-control-regex
      const m = out.replace(/\u001b\[[0-9;]*m/g, '').match(/http:\/\/127\.0\.0\.1:(\d+)/);
      if (m) {
        clearTimeout(timer);
        resolve({ child, port: Number(m[1]) });
      }
    };
    child.stdout?.on('data', onData);
    child.stderr?.on('data', onData);
    child.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`server exited with ${code}: ${out}`));
    });
  });
}

test('local server enforces Host, token, Origin, content type, body caps and artifact rules', { skip: !fs.existsSync(cliBin) }, async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'memmix-serve-e2e-'));
  const memmixHome = path.join(home, '.memmix');
  fs.mkdirSync(path.join(memmixHome, 'imports'), { recursive: true });
  fs.writeFileSync(path.join(memmixHome, 'imports', 'shot.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  fs.writeFileSync(path.join(memmixHome, 'config.json'), '{"secret":true}');
  const { child, port } = await startServer(home);
  try {
    // HTML carries the token in a meta tag.
    const page = await request(port, { path: '/' });
    assert.equal(page.status, 200);
    const token = page.body.match(/<meta name="memmix-token" content="([0-9a-f]{64})"/)?.[1];
    assert.ok(token, 'token meta tag present');
    const auth = { 'X-Memmix-Token': token };

    // Host allow-list (DNS rebinding).
    assert.equal((await request(port, { path: '/', headers: { Host: `evil.example:${port}` } })).status, 403);
    assert.equal((await request(port, { path: '/api/health', headers: { ...auth, Host: `127.0.0.1:${port + 1}` } })).status, 403);
    assert.equal((await request(port, { path: '/api/health', headers: { ...auth, Host: `localhost:${port}` } })).status, 200);

    // Token required on /api/*.
    assert.equal((await request(port, { path: '/api/sessions' })).status, 403);
    assert.equal((await request(port, { path: '/api/sessions', headers: { 'X-Memmix-Token': 'f'.repeat(64) } })).status, 403);
    const sessions = await request(port, { path: '/api/sessions', headers: auth });
    assert.equal(sessions.status, 200);
    assert.ok(Array.isArray(JSON.parse(sessions.body).sessions));
    assert.equal((await request(port, { path: '/api/events?token=' + token })).status, 403, 'query token only for artifacts');

    // Writes: foreign Origin and non-JSON content types are rejected.
    const cfgBody = JSON.stringify({ redactSecrets: true });
    assert.equal(
      (await request(port, { method: 'POST', path: '/api/config', headers: { ...auth, 'Content-Type': 'application/json', Origin: 'http://evil.example' }, body: cfgBody })).status,
      403
    );
    assert.equal(
      (await request(port, { method: 'POST', path: '/api/config', headers: { ...auth, 'Content-Type': 'text/plain' }, body: cfgBody })).status,
      415
    );
    assert.equal((await request(port, { method: 'POST', path: '/api/config', headers: { 'Content-Type': 'application/json' }, body: cfgBody })).status, 403);
    const okSave = await request(port, {
      method: 'POST',
      path: '/api/config',
      headers: { ...auth, 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${port}` },
      body: JSON.stringify({ deviceId: 'e2e-box' }),
    });
    assert.equal(okSave.status, 200, okSave.body);

    // Config validation.
    const post = (body: unknown) =>
      request(port, { method: 'POST', path: '/api/config', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal((await post({ deviceId: '../../evil' })).status, 400);
    assert.equal((await post({ providers: { codex: { enabled: true, accountLabel: 'a', customPath: '/' } } })).status, 400);
    assert.equal((await post({ providers: { codex: { enabled: true, accountLabel: 'a', customPath: home } } })).status, 400, 'HOME is rejected');
    assert.equal((await request(port, { method: 'POST', path: '/api/config', headers: { ...auth, 'Content-Type': 'application/json' }, body: '{bad' })).status, 400);

    // Body cap (1 MiB for JSON endpoints).
    const big = JSON.stringify({ deviceId: 'x', pad: 'a'.repeat(1024 * 1024 + 10) });
    assert.equal((await request(port, { method: 'POST', path: '/api/config', headers: { ...auth, 'Content-Type': 'application/json' }, body: big })).status, 413);

    // Bad percent-encoding -> 400, not 500.
    assert.equal((await request(port, { path: '/api/sessions/%E0%A4%A', headers: auth })).status, 400);

    // Artifacts: only images, token via header or ?token=.
    const jsonPath = encodeURIComponent(path.join(memmixHome, 'config.json'));
    assert.equal((await request(port, { path: `/api/artifact?path=${jsonPath}`, headers: auth })).status, 403);
    const pngPath = encodeURIComponent(path.join(memmixHome, 'imports', 'shot.png'));
    const img = await request(port, { path: `/api/artifact?path=${pngPath}&token=${token}` });
    assert.equal(img.status, 200);
    assert.equal(img.headers['content-type'], 'image/png');
    assert.equal((await request(port, { path: `/api/artifact?path=${pngPath}` })).status, 403);
  } finally {
    child.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 200));
    fs.rmSync(home, { recursive: true, force: true });
  }
});
