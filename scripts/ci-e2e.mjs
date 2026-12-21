import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'memmix-ci-e2e-'));
const agyDir = path.join(root, '.gemini', 'antigravity');
const claudeDir = path.join(root, '.claude');
const codexDir = path.join(root, '.codex');
const memmixHome = path.join(root, '.memmix');
const bareRepo = path.join(root, 'backup.git');
const exportDir = path.join(root, 'export-out');

const agyLogDir = path.join(agyDir, 'brain', 'agy-e2e-001', '.system_generated', 'logs');
const claudeProjDir = path.join(claudeDir, 'projects', '-tmp-e2e-demo');
const codexSessDir = path.join(codexDir, 'sessions', '2026', '12', '14');

fs.mkdirSync(agyLogDir, { recursive: true });
fs.mkdirSync(claudeProjDir, { recursive: true });
fs.mkdirSync(codexSessDir, { recursive: true });
fs.mkdirSync(memmixHome, { recursive: true });
fs.mkdirSync(bareRepo, { recursive: true });
execFileSync('git', ['init', '--bare', bareRepo]);

const agyTranscript = path.join(agyLogDir, 'transcript.jsonl');
fs.writeFileSync(
  agyTranscript,
  [
    JSON.stringify({
      step_index: 0,
      source: 'USER_EXPLICIT',
      type: 'USER_INPUT',
      created_at: '2026-12-14T00:00:00.000Z',
      content: '<USER_REQUEST>\nDebug postgres://admin:SecretPass123@db.example.com:5432/app with sk-proj-1234567890abcdefghij12345\n</USER_REQUEST>',
    }),
    JSON.stringify({
      step_index: 1,
      source: 'SYSTEM',
      type: 'CHECKPOINT',
      created_at: '2026-12-14T00:00:30.000Z',
      content: '# Resuming from a compaction\nEarlier database schema verified.',
    }),
    JSON.stringify({
      step_index: 2,
      source: 'MODEL',
      type: 'GENERIC',
      created_at: '2026-12-14T00:00:45.000Z',
      content: 'Created At: 2026-12-14 Command exited with code 0',
    }),
    JSON.stringify({
      step_index: 3,
      source: 'MODEL',
      type: 'PLANNER_RESPONSE',
      created_at: '2026-12-14T00:01:00.000Z',
      model: 'gemini-4',
      input_tokens: 120,
      output_tokens: 80,
      thinking: 'Secret internal reasoning trace',
      content: 'Checked the database connection and fixed pooling.',
    }),
  ].join('\n') + '\n'
);
fs.writeFileSync(path.join(agyDir, 'brain', 'agy-e2e-001', 'implementation_plan.md'), '# Plan\nFix pooling.\n');

fs.writeFileSync(
  path.join(claudeProjDir, 'cc-e2e-001.jsonl'),
  [
    JSON.stringify({ type: 'cost-state', cost: 0.02 }),
    JSON.stringify({ type: 'custom-title', customTitle: 'Inspect Redis lock timeout' }),
    JSON.stringify({
      type: 'user',
      uuid: '11111111-1111-4111-8111-111111111111',
      parentUuid: null,
      sessionId: 'cc-e2e-001',
      cwd: root,
      gitBranch: 'main',
      timestamp: '2026-12-14T00:02:00.000Z',
      message: { role: 'user', content: 'Inspect Redis lock timeout' },
    }),
    JSON.stringify({
      type: 'assistant',
      uuid: '22222222-2222-4222-8222-222222222222',
      parentUuid: '11111111-1111-4111-8111-111111111111',
      sessionId: 'cc-e2e-001',
      cwd: root,
      gitBranch: 'main',
      timestamp: '2026-12-14T00:03:00.000Z',
      message: { role: 'assistant', model: 'claude-sonnet-4', content: 'Increased lock TTL to 5000ms.' },
    }),
  ].join('\n') + '\n'
);

fs.writeFileSync(
  path.join(codexSessDir, 'rollout-2026-12-14T00-04-00-cx-e2e-001.jsonl'),
  [
    JSON.stringify({ timestamp: '2026-12-14T00:04:00.000Z', type: 'session_meta', payload: { cwd: root, model: 'gpt-5-codex' } }),
    JSON.stringify({
      timestamp: '2026-12-14T00:04:02.000Z',
      type: 'response_item',
      payload: { type: 'message', role: 'developer', content: [{ type: 'input_text', text: '<app-context>Hidden Codex dev prompt</app-context>' }] },
    }),
    JSON.stringify({
      timestamp: '2026-12-14T00:04:05.000Z',
      type: 'response_item',
      payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Write unit tests for auth' }] },
    }),
    JSON.stringify({
      timestamp: '2026-12-14T00:04:05.000Z',
      type: 'event_msg',
      payload: { type: 'user_message', message: 'Write unit tests for auth' },
    }),
    JSON.stringify({
      timestamp: '2026-12-14T00:04:10.000Z',
      type: 'response_item',
      payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Added scrypt tests.' }] },
    }),
  ].join('\n') + '\n'
);

const env = {
  ...process.env,
  MEMMIX_HOME: memmixHome,
  MEMMIX_ANTIGRAVITY_DIR: agyDir,
  CLAUDE_CONFIG_DIR: claudeDir,
  CODEX_HOME: codexDir,
  CURSOR_DATA_DIR: path.join(root, '.cursor'),
  GEMINI_CLI_HOME: path.join(root, '.gemini', 'tmp'),
  COPILOT_HOME: path.join(root, '.copilot'),
};

const nodeBin = process.env.MEMMIX_NODE_BIN || 'memmix';
const pyBin = process.env.MEMMIX_PY_BIN || 'memmix-py';
const pgUri = process.env.MEMMIX_TEST_PG_URI || '';
const mongoUri = process.env.MEMMIX_TEST_MONGO_URI || '';

function run(cmdSpec, args) {
  const [exe, ...prefix] = cmdSpec.split(' ');
  const useShell = process.platform === 'win32' && !exe.includes('node') && !exe.includes('python');
  return execFileSync(exe, [...prefix, ...args], { env, encoding: 'utf8', shell: useShell });
}

// 1. Scan + Export + Secret Redaction check (Node CLI)
const scanJson = JSON.parse(run(nodeBin, ['scan', '--json']));
assert.equal(scanJson.filter((p) => p.detected && p.sessionCount >= 1).length, 3, 'All 3 temp providers should be detected');

run(nodeBin, ['export', '--format', 'md', '--out', exportDir]);
const exportedAgy = fs.readFileSync(path.join(exportDir, 'antigravity', 'agy-e2e-001.md'), 'utf8');
assert.ok(!exportedAgy.includes('SecretPass123'), 'DB password must be redacted');
assert.ok(!exportedAgy.includes('sk-proj-1234567890abcdefghij12345'), 'API key must be redacted');
console.log('✓ Node CLI scan & redacted export passed across all 3 temp providers');

// 2. Write config pointing to bare Git repo (+ Postgres/Mongo if available in CI) and run incremental sync
const storageMode = pgUri ? 'github+postgres' : 'github';
fs.writeFileSync(
  path.join(memmixHome, 'config.json'),
  JSON.stringify(
    {
      version: 1,
      deviceId: 'ci-runner',
      storage: storageMode,
      redactSecrets: true,
      maxToolOutputBytes: 65536,
      providers: {
        antigravity: { enabled: true, accountLabel: 'ci-agy' },
        'claude-code': { enabled: true, accountLabel: 'ci-cc' },
        codex: { enabled: true, accountLabel: 'ci-cx' },
      },
      github: { repo: pathToFileURL(bareRepo).href, branch: 'main' },
      mongodb: { database: 'memmix_ci', sessionsCollection: 'sessions', messagesCollection: 'messages' },
      postgres: { schema: 'public' },
    },
    null,
    2
  )
);

const syncOut1 = run(nodeBin, ['sync']);
assert.ok(syncOut1.includes('3 new'), `Expected 3 new sessions, got: ${syncOut1}`);

// Append 1 new turn to Antigravity and verify incremental sync only updates 1 session
fs.appendFileSync(
  agyTranscript,
  JSON.stringify({
    step_index: 2,
    source: 'user',
    type: 'user',
    created_at: '2026-12-14T00:05:00.000Z',
    content: 'Now add rate limiting.',
  }) + '\n'
);
const syncOut2 = run(nodeBin, ['sync']);
assert.ok(syncOut2.includes('0 new, 1 updated'), `Expected 0 new, 1 updated, got: ${syncOut2}`);
console.log('✓ Node CLI incremental sync & Git/Postgres connectors passed');

// 3. Cross-provider handoff (Antigravity -> Claude Code & Codex, Codex -> Antigravity)
const ho1 = run(nodeBin, ['handoff', '--from', 'antigravity', '--to', 'claude-code', '--session', 'agy-e2e-001', '--cwd', root]);
assert.ok(ho1.includes('claude --resume'));
const ho2 = run(nodeBin, ['handoff', '--from', 'antigravity', '--to', 'codex', '--session', 'agy-e2e-001', '--cwd', root]);
assert.ok(ho2.includes('codex resume'));
const ho3 = run(nodeBin, ['handoff', '--from', 'codex', '--to', 'antigravity', '--session', 'cx-e2e-001', '--cwd', root]);
assert.ok(ho3.includes('.memmix-handoff.md'));
const agyHandoffMd = fs.readFileSync(path.join(root, '.memmix-handoff.md'), 'utf8');
assert.ok(agyHandoffMd.includes('Write unit tests for auth'), 'Handoff must keep user prompt');
assert.ok(!agyHandoffMd.includes('Hidden Codex dev prompt'), 'Handoff must exclude developer system prompts');
console.log('✓ Node CLI cross-provider handoff passed');

// 4. Python CLI parity check (scan, contact, sync --full to MongoDB if configured, handoff)
const pyScan = JSON.parse(run(pyBin, ['scan', '--json']));
assert.equal(pyScan.filter((p) => p.detected && p.sessionCount >= 1).length, 3);

if (mongoUri) {
  const cfg = JSON.parse(fs.readFileSync(path.join(memmixHome, 'config.json'), 'utf8'));
  cfg.storage = 'mongodb';
  fs.writeFileSync(path.join(memmixHome, 'config.json'), JSON.stringify(cfg, null, 2));
  const pySync = run(pyBin, ['sync', '--full']);
  assert.ok(pySync.includes('Synced'));
  console.log('✓ Python CLI MongoDB sync passed');
}

const pyHandoff = run(pyBin, ['handoff', '--from', 'antigravity', '--to', 'claude-code', '--session', 'agy-e2e-001', '--cwd', root]);
assert.ok(pyHandoff.includes('claude --resume'));
console.log('✓ Python CLI scan & handoff parity passed');

// 5. Node CLI Local Command Center (`memmix serve --port 0 --no-open`) HTTP E2E check
const [srvExe, ...srvPrefix] = nodeBin.split(' ');
const srvUseShell = process.platform === 'win32' && !srvExe.includes('node');
const srvProc = spawn(srvExe, [...srvPrefix, 'serve', '--port', '0', '--no-open'], {
  env,
  stdio: ['ignore', 'pipe', 'pipe'],
  shell: srvUseShell,
});
try {
  const srvUrl = await new Promise((resolve, reject) => {
    let buf = '';
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for serve URL. Output: ${buf}`)), 10000);
    srvProc.stdout.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      const m = buf.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (m) {
        clearTimeout(timer);
        resolve(m[0]);
      }
    });
    srvProc.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`serve exited early (${code}): ${buf}`));
    });
  });

  const htmlRes = await fetch(`${srvUrl}/`);
  assert.equal(htmlRes.status, 200);
  const htmlBody = await htmlRes.text();
  assert.ok(htmlBody.includes('Memmix Local Command Center'));
  const token = htmlBody.match(/<meta name="memmix-token" content="([0-9a-f]+)"/)?.[1];
  assert.ok(token, 'served HTML must carry the per-launch API token');
  const api = (p, init = {}) => fetch(`${srvUrl}${p}`, { ...init, headers: { 'X-Memmix-Token': token, ...(init.headers || {}) } });

  // The API must refuse callers without the token, from another Origin, or with a foreign Host.
  assert.equal((await fetch(`${srvUrl}/api/health`)).status, 403, 'API without token must be refused');
  assert.equal(
    (await api('/api/vault/verify', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' }, body: '{}' })).status,
    403,
    'cross-origin POST must be refused'
  );
  assert.equal(
    (await api('/api/vault/verify', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: '{}' })).status,
    415,
    'non-JSON POST must be refused'
  );
  const port = new URL(srvUrl).port;
  const foreignHost = await new Promise((resolve) => {
    const req = http.request({ host: '127.0.0.1', port, path: '/api/health', headers: { Host: `evil.example:${port}`, 'X-Memmix-Token': token } }, (r) => { r.resume(); resolve(r.statusCode); });
    req.end();
  });
  assert.equal(foreignHost, 403, 'foreign Host header must be refused');

  const health = await (await api('/api/health')).json();
  assert.equal(health.ok, true);

  const ov = await (await api('/api/overview?range=all')).json();
  assert.ok(ov.stats.sessions >= 3);

  const searchRes = await (await api('/api/search?q=rate')).json();
  assert.ok(searchRes.matches.length >= 1);

  const factsRes = await (await api('/api/facts')).json();
  assert.ok(Array.isArray(factsRes.facts));

  const galRes = await (await api('/api/gallery')).json();
  assert.ok(Array.isArray(galRes.items));

  const verRes = await (await api('/api/vault/verify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).json();
  assert.equal(verRes.ok, true);
  console.log('✓ Node CLI Local Command Center (`memmix serve`) HTTP endpoints passed');
} finally {
  srvProc.kill();
}

// 6. Follow-up prompts from the Command Center (Node + Python servers) with a stub `claude` binary.
// The stub answers like `claude -p --output-format json` and, like a forked resume, writes the turn
// to a NEW transcript under another project folder. The UI must be pointed at that transcript.
const fakeBinDir = path.join(root, 'fake-bin');
fs.mkdirSync(fakeBinDir, { recursive: true });
const fakeClaude = path.join(fakeBinDir, 'claude');
fs.writeFileSync(
  fakeClaude,
  `#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const args = process.argv.slice(2);
const prompt = args[args.indexOf('-p') + 1];
const newId = 'cc-reply-' + process.pid;
const dir = path.join(process.env.CLAUDE_CONFIG_DIR, 'projects', '-tmp-forked-reply');
fs.mkdirSync(dir, { recursive: true });
const now = new Date().toISOString();
fs.writeFileSync(path.join(dir, newId + '.jsonl'), [
  JSON.stringify({ type: 'user', uuid: newId + '-u', sessionId: newId, cwd: process.cwd(), timestamp: now, message: { role: 'user', content: prompt } }),
  JSON.stringify({ type: 'assistant', uuid: newId + '-a', parentUuid: newId + '-u', sessionId: newId, cwd: process.cwd(), timestamp: now, message: { role: 'assistant', model: 'claude-sonnet-4', content: 'Stub reply to: ' + prompt } }),
].join('\\n') + '\\n');
process.stdout.write(JSON.stringify({ type: 'result', is_error: false, result: 'Stub reply to: ' + prompt, session_id: newId }) + '\\n');
`
);
fs.chmodSync(fakeClaude, 0o755);
const stubEnv = { ...env, PATH: `${fakeBinDir}${path.delimiter}${env.PATH}`, PYTHONUNBUFFERED: '1' };

async function checkFollowUp(label, cmdSpec) {
  const [exe, ...prefix] = cmdSpec.split(' ');
  const proc = spawn(exe, [...prefix, 'serve', '--port', '0', '--no-open'], { env: stubEnv, stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    const url = await new Promise((resolve, reject) => {
      let buf = '';
      const timer = setTimeout(() => reject(new Error(`${label}: timed out waiting for serve URL. Output: ${buf}`)), 15000);
      const onData = (chunk) => {
        buf += chunk.toString('utf8');
        const m = buf.match(/http:\/\/127\.0\.0\.1:\d+/);
        if (m) { clearTimeout(timer); resolve(m[0]); }
      };
      proc.stdout.on('data', onData);
      proc.stderr.on('data', onData);
      proc.on('exit', (code) => { clearTimeout(timer); reject(new Error(`${label}: serve exited early (${code}): ${buf}`)); });
    });
    const html = await (await fetch(`${url}/`)).text();
    const tok = html.match(/<meta name="memmix-token" content="([0-9a-f]+)"/)?.[1];
    assert.ok(tok, `${label}: token missing`);
    const call = (p, init = {}) => fetch(`${url}${p}`, { ...init, headers: { 'X-Memmix-Token': tok, ...(init.headers || {}) } });
    const sessions = await (await call('/api/sessions')).json();
    const list = Array.isArray(sessions) ? sessions : sessions.sessions || sessions.items || [];
    const cc = list.find((x) => x.externalId === 'cc-e2e-001');
    assert.ok(cc, `${label}: Claude Code session should be listed`);
    const reply = await call('/api/prompt', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: cc.id, prompt: 'Follow-up from the UI', cwd: root }),
    });
    assert.equal(reply.status, 200, `${label}: /api/prompt failed: ${await reply.clone().text()}`);
    const body = await reply.json();
    assert.equal(body.output, 'Stub reply to: Follow-up from the UI', `${label}: reply text should be the result, not raw JSON`);
    assert.ok(body.sessionId && body.sessionId !== cc.id, `${label}: should point the UI at the transcript that got the reply`);
    const detail = await (await call(`/api/sessions/${encodeURIComponent(body.sessionId)}`)).json();
    const texts = JSON.stringify(detail);
    assert.ok(texts.includes('Follow-up from the UI') && texts.includes('Stub reply to: Follow-up from the UI'), `${label}: new turn must be visible in the chat`);
  } finally {
    proc.kill();
  }
  console.log(`✓ ${label} follow-up prompt shows the new turn in chats`);
}

if (process.platform === 'win32') {
  // The stub is a shebang script, which Windows cannot run: `claude` would resolve to the real CLI.
  console.log('- follow-up checks skipped on Windows');
} else {
  await checkFollowUp('Node CLI', nodeBin);
  await checkFollowUp('Python CLI', pyBin);
}

fs.rmSync(root, { recursive: true, force: true });
