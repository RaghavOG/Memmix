import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { estimateCostUsd, LocalSessionIndex } from './analytics.js';
import { LOCAL_UI_HTML } from './ui-html.js';

test('LOCAL_UI_HTML embeds syntactically valid JavaScript and Memmix branding', () => {
  assert.ok(LOCAL_UI_HTML.startsWith('<!DOCTYPE html>'));
  assert.ok(LOCAL_UI_HTML.includes('Memmix Local Command Center'));
  assert.ok(LOCAL_UI_HTML.includes('127.0.0.1 Command Center'));

  const scriptMatch = LOCAL_UI_HTML.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch && scriptMatch[1], 'expected inline <script> block');
  assert.doesNotThrow(() => new Function(scriptMatch[1]));
});

test('estimateCostUsd computes sensible token costs across model families', () => {
  assert.equal(estimateCostUsd('claude-sonnet-4-5', 1_000_000, 0, 0), 3);
  assert.equal(estimateCostUsd('gpt-5-codex', 0, 100_000, 0), 1);
  assert.equal(estimateCostUsd('gemini-flash', 1_000_000, 1_000_000, 0), 0.75);
});

test('LocalSessionIndex indexes Antigravity, Claude Code, and Codex chats accurately', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'memmix-serve-index-'));
  const prevEnv = {
    MEMMIX_HOME: process.env.MEMMIX_HOME,
    MEMMIX_ANTIGRAVITY_DIR: process.env.MEMMIX_ANTIGRAVITY_DIR,
    CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR,
    CODEX_HOME: process.env.CODEX_HOME,
    CURSOR_DATA_DIR: process.env.CURSOR_DATA_DIR,
    GEMINI_CLI_HOME: process.env.GEMINI_CLI_HOME,
    COPILOT_HOME: process.env.COPILOT_HOME,
  };
  let index: LocalSessionIndex | null = null;

  try {
    const agyDir = path.join(root, '.gemini', 'antigravity');
    const claudeDir = path.join(root, '.claude');
    const codexDir = path.join(root, '.codex');
    const memmixHome = path.join(root, '.memmix');

    const agyLogDir = path.join(agyDir, 'brain', 'agy-serve-1', '.system_generated', 'logs');
    const claudeProjDir = path.join(claudeDir, 'projects', '-work-memmix-demo');
    const codexSessDir = path.join(codexDir, 'sessions', '2026', '12', '15');

    fs.mkdirSync(agyLogDir, { recursive: true });
    fs.mkdirSync(claudeProjDir, { recursive: true });
    fs.mkdirSync(codexSessDir, { recursive: true });
    fs.mkdirSync(memmixHome, { recursive: true });

    fs.writeFileSync(
      path.join(agyLogDir, 'transcript.jsonl'),
      [
        JSON.stringify({
          step_index: 0,
          source: 'USER_EXPLICIT',
          type: 'USER_INPUT',
          created_at: '2026-12-15T10:00:00.000Z',
          content: '<USER_REQUEST>\nFix Redis timeout bug\n</USER_REQUEST>',
        }),
        JSON.stringify({
          step_index: 1,
          source: 'SYSTEM',
          type: 'CHECKPOINT',
          created_at: '2026-12-15T10:00:30.000Z',
          content: '# Resuming from a compaction\nRedis connection pool verified.',
        }),
        JSON.stringify({
          step_index: 2,
          source: 'MODEL',
          type: 'GENERIC',
          created_at: '2026-12-15T10:01:00.000Z',
          content: 'Command exited with code 1\nPatched Redis TTL to 3000ms.',
          usage: { input_tokens: 1000, output_tokens: 250 },
        }),
      ].join('\n'),
      'utf8'
    );

    fs.writeFileSync(
      path.join(claudeProjDir, 'cc-serve-1.jsonl'),
      [
        JSON.stringify({
          type: 'user',
          timestamp: '2026-12-15T11:00:00.000Z',
          cwd: path.join(root, 'repo-demo'),
          gitBranch: 'feat/serve',
          message: { role: 'user', content: 'Add JWT middleware tests' },
        }),
        JSON.stringify({
          type: 'assistant',
          timestamp: '2026-12-15T11:00:20.000Z',
          message: {
            role: 'assistant',
            model: 'claude-sonnet-4-5',
            usage: { input_tokens: 2000, output_tokens: 400, cache_read_input_tokens: 500 },
            content: [
              { type: 'tool_use', id: 'tu_1', name: 'Bash', input: { command: 'pnpm test' } },
              { type: 'text', text: 'Added JWT middleware tests and ran suite.' },
            ],
          },
        }),
      ].join('\n'),
      'utf8'
    );

    fs.writeFileSync(
      path.join(codexSessDir, 'rollout-serve-1.jsonl'),
      [
        JSON.stringify({ type: 'session_meta', payload: { model: 'gpt-5-codex' } }),
        JSON.stringify({
          type: 'response_item',
          payload: {
            type: 'message',
            role: 'user',
            content: [{ type: 'input_text', text: `<environment_context><cwd>${path.join(root, 'repo-demo')}</cwd></environment_context>` }],
          },
        }),
        JSON.stringify({
          type: 'response_item',
          payload: {
            type: 'message',
            role: 'user',
            content: [{ type: 'input_text', text: 'Refactor OAuth token validator' }],
          },
        }),
        JSON.stringify({
          type: 'response_item',
          payload: {
            type: 'message',
            role: 'assistant',
            content: [{ type: 'output_text', text: 'Refactored validator cleanly.' }],
          },
        }),
      ].join('\n'),
      'utf8'
    );

    process.env.MEMMIX_HOME = memmixHome;
    process.env.MEMMIX_ANTIGRAVITY_DIR = agyDir;
    process.env.CLAUDE_CONFIG_DIR = claudeDir;
    process.env.CODEX_HOME = codexDir;
    process.env.CURSOR_DATA_DIR = path.join(root, '.cursor');
    process.env.GEMINI_CLI_HOME = path.join(root, '.gemini', 'tmp');
    process.env.COPILOT_HOME = path.join(root, '.copilot');

    index = new LocalSessionIndex();
    await index.refresh(true);

    const allSessions = await index.listSessions();
    assert.equal(allSessions.length, 3);

    const onlyClaude = await index.listSessions({ provider: 'claude-code' });
    assert.equal(onlyClaude.length, 1);
    assert.equal(onlyClaude[0].gitBranch, 'feat/serve');

    const detail = await index.getSessionDetail(onlyClaude[0].id);
    assert.ok(detail);
    assert.ok(detail.handoffMarkdown.includes('Add JWT middleware tests'));

    const searchRes = await index.searchMessages('Redis TTL');
    assert.equal(searchRes.totalSessionsSearched, 3);
    assert.equal(searchRes.matches.length, 1);
    assert.equal(searchRes.matches[0].provider, 'antigravity');

    const projects = await index.getProjects();
    assert.ok(projects.some((p) => p.name === 'repo-demo' && p.sessionCount === 2));

    const overview = await index.getOverview('all');
    assert.equal(overview.stats.sessions, 3);
    assert.equal(overview.stats.compactions, 1);
    assert.ok(overview.stats.estimatedCostUsd >= 0);
    assert.ok(overview.spendByProvider.length >= 1);
    assert.ok(overview.spendByProject.length >= 1);
    assert.ok(overview.mostActiveProjects.length >= 1);

    const facts = await index.getFacts();
    assert.ok(facts.some((f) => f.kind === 'compaction'));
    assert.ok(facts.some((f) => f.kind === 'command' && f.text.includes('pnpm test')));

    const verify = await index.verifyVault();
    assert.equal(verify.ok, true);
    assert.equal(verify.verifiedBlobs, 3);

    const savedCfg = await index.saveEditableConfig({ deviceId: 'test-dev-renamed', redactSecrets: true });
    assert.equal(savedCfg.deviceId, 'test-dev-renamed');
  } finally {
    index?.close();
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
});
