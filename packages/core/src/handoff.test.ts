import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { performHandoff } from './handoff.js';
import { AntigravityProvider } from './providers/antigravity.js';
import { ClaudeCodeProvider } from './providers/claude-code.js';
import { CodexProvider } from './providers/codex.js';
import type { SessionBundle } from './types.js';

const sampleBundle: SessionBundle = {
  session: {
    id: 'antigravity:laptop:agy-123',
    externalId: 'agy-123',
    provider: 'antigravity',
    deviceId: 'laptop',
    accountLabel: 'personal',
    title: 'Debug Redis distributed lock timeout',
    projectPath: os.tmpdir(),
    gitBranch: 'fix/redis-lock',
    modelPrimary: 'gemini-4',
    messageCount: 2,
    totalInputTokens: 200,
    totalOutputTokens: 120,
    totalCacheReadTokens: 0,
    startedAt: '2026-12-13T10:00:00.000Z',
    lastMessageAt: '2026-12-13T10:01:00.000Z',
    sourceFile: '/tmp/transcript.jsonl',
    contentHash: 'abc',
  },
  messages: [
    {
      id: 'm1',
      sessionId: 'antigravity:laptop:agy-123',
      sequenceIndex: 0,
      role: 'user',
      content: 'Why is our Redis lock expiring too fast?',
      createdAt: '2026-12-13T10:00:00.000Z',
    },
    {
      id: 'm2',
      sessionId: 'antigravity:laptop:agy-123',
      sequenceIndex: 1,
      role: 'assistant',
      content: 'Your TTL is 500ms while GC pauses take 900ms.',
      createdAt: '2026-12-13T10:01:00.000Z',
    },
  ],
};

test('performHandoff converts Antigravity chat into valid Claude Code and Codex sessions', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'memmix-handoff-test-'));
  const prevMemmix = process.env.MEMMIX_HOME;
  const prevClaude = process.env.CLAUDE_CONFIG_DIR;
  const prevCodex = process.env.CODEX_HOME;

  process.env.MEMMIX_HOME = path.join(tmpRoot, '.memmix');
  process.env.CLAUDE_CONFIG_DIR = path.join(tmpRoot, '.claude');
  process.env.CODEX_HOME = path.join(tmpRoot, '.codex');

  try {
    const ccRes = await performHandoff({
      bundle: sampleBundle,
      targetProvider: 'claude-code',
      cwd: tmpRoot,
    });
    assert.ok(fs.existsSync(ccRes.targetFilePath));
    assert.ok(ccRes.resumeCommand?.startsWith('claude --resume '));

    const claudeDiscovered = await new ClaudeCodeProvider().discover();
    assert.equal(claudeDiscovered.length, 1);
    const claudeParsed = await new ClaudeCodeProvider().parse(claudeDiscovered[0], {
      deviceId: 'laptop',
      accountLabel: 'default',
      redact: true,
    });
    assert.ok(claudeParsed && claudeParsed.messages.length >= 2);

    const cxRes = await performHandoff({
      bundle: sampleBundle,
      targetProvider: 'codex',
      cwd: tmpRoot,
    });
    assert.ok(fs.existsSync(cxRes.targetFilePath));
    assert.ok(cxRes.resumeCommand?.startsWith('codex resume '));

    const codexDiscovered = await new CodexProvider().discover();
    assert.equal(codexDiscovered.length, 1);
    const codexParsed = await new CodexProvider().parse(codexDiscovered[0], {
      deviceId: 'laptop',
      accountLabel: 'default',
      redact: true,
    });
    assert.ok(codexParsed && codexParsed.messages.length === 2);
  } finally {
    if (prevMemmix === undefined) delete process.env.MEMMIX_HOME;
    else process.env.MEMMIX_HOME = prevMemmix;
    if (prevClaude === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = prevClaude;
    if (prevCodex === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = prevCodex;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('performHandoff excludes tool/thinking noise and preserves all early user prompts', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'memmix-handoff-clean-'));
  const prevMemmix = process.env.MEMMIX_HOME;
  const prevClaude = process.env.CLAUDE_CONFIG_DIR;
  process.env.MEMMIX_HOME = path.join(tmpRoot, '.memmix');
  process.env.CLAUDE_CONFIG_DIR = path.join(tmpRoot, '.claude');

  try {
    const projectDir = path.join(tmpRoot, '.claude', 'projects', 'proj-1');
    fs.mkdirSync(projectDir, { recursive: true });
    const jsonlPath = path.join(projectDir, 'sess-1.jsonl');
    fs.writeFileSync(
      jsonlPath,
      [
        JSON.stringify({ type: 'custom-title', customTitle: 'Build Agent Harness' }),
        JSON.stringify({
          type: 'user',
          uuid: 'u1',
          message: { role: 'user', content: 'First requirement: build the 9 core pillars.' },
        }),
        JSON.stringify({
          type: 'assistant',
          uuid: 'a1',
          message: {
            role: 'assistant',
            content: [
              { type: 'thinking', thinking: 'Secret internal chain of thought' },
              { type: 'text', text: 'I implemented the 9 core pillars.' },
              { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } },
            ],
          },
        }),
        JSON.stringify({
          type: 'user',
          uuid: 'u2',
          message: {
            role: 'user',
            content: [
              {
                type: 'tool_result',
                tool_use_id: 't1',
                content: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'SUPER_LONG_BASE64' } }],
              },
            ],
          },
        }),
        JSON.stringify({
          type: 'user',
          uuid: 'u3',
          isCompactSummary: true,
          message: { role: 'user', content: 'Summary of earlier work on Agent Harness.' },
        }),
      ].join('\n'),
      'utf8'
    );

    const provider = new ClaudeCodeProvider();
    const discovered = await provider.discover();
    const parsed = await provider.parse(discovered[0], { deviceId: 'dev', accountLabel: 'acc', redact: true });
    assert.ok(parsed);
    assert.equal(parsed.session.title, 'Build Agent Harness');

    const res = await performHandoff({
      bundle: parsed,
      targetProvider: 'antigravity',
      cwd: tmpRoot,
    });
    const md = fs.readFileSync(res.targetFilePath, 'utf8');
    assert.ok(md.includes('First requirement: build the 9 core pillars.'));
    assert.ok(md.includes('I implemented the 9 core pillars.'));
    assert.ok(md.includes('Summary of earlier work on Agent Harness.'));
    assert.ok(!md.includes('Secret internal chain of thought'));
    assert.ok(!md.includes('SUPER_LONG_BASE64'));
    assert.ok(!md.includes('Tool: <code>tool_result</code>'));
  } finally {
    if (prevMemmix === undefined) delete process.env.MEMMIX_HOME;
    else process.env.MEMMIX_HOME = prevMemmix;
    if (prevClaude === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = prevClaude;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('real schemas for Antigravity, Claude Code, and Codex parse cleanly and produce noise-free handoffs', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'memmix-real-schemas-'));
  const prevMemmix = process.env.MEMMIX_HOME;
  const prevAgy = process.env.MEMMIX_ANTIGRAVITY_DIR;
  const prevClaude = process.env.CLAUDE_CONFIG_DIR;
  const prevCodex = process.env.CODEX_HOME;

  process.env.MEMMIX_HOME = path.join(tmpRoot, '.memmix');
  process.env.MEMMIX_ANTIGRAVITY_DIR = path.join(tmpRoot, '.gemini', 'antigravity');
  process.env.CLAUDE_CONFIG_DIR = path.join(tmpRoot, '.claude');
  process.env.CODEX_HOME = path.join(tmpRoot, '.codex');

  try {
    // 1. Real Antigravity transcript_full.jsonl schema
    const agyLogDir = path.join(tmpRoot, '.gemini', 'antigravity', 'brain', 'agy-real-1', '.system_generated', 'logs');
    fs.mkdirSync(agyLogDir, { recursive: true });
    fs.writeFileSync(
      path.join(agyLogDir, 'transcript_full.jsonl'),
      [
        JSON.stringify({
          step_index: 0,
          source: 'USER_EXPLICIT',
          type: 'USER_INPUT',
          content: '<USER_REQUEST>\nBuild auth middleware\n</USER_REQUEST>',
          created_at: '2026-12-14T00:00:00Z',
        }),
        JSON.stringify({
          step_index: 1,
          source: 'SYSTEM',
          type: 'CHECKPOINT',
          content: '# Resuming from a compaction\nPrior work summary.',
          created_at: '2026-12-14T00:00:30Z',
        }),
        JSON.stringify({
          step_index: 2,
          source: 'MODEL',
          type: 'GENERIC',
          content: 'Created At: 2026-12-14 Command exited with code 0',
          created_at: '2026-12-14T00:00:40Z',
        }),
        JSON.stringify({
          step_index: 3,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          thinking: 'Internal reasoning here',
          content: 'Auth middleware implemented and verified.',
          created_at: '2026-12-14T00:01:00Z',
        }),
      ].join('\n'),
      'utf8'
    );

    const agyProv = new AntigravityProvider();
    const agyParsed = await agyProv.parse((await agyProv.discover())[0], {
      deviceId: 'dev',
      accountLabel: 'acc',
      redact: true,
    });
    assert.ok(agyParsed);
    assert.equal(agyParsed.session.title, 'Build auth middleware');
    const agyHandoff = await performHandoff({ bundle: agyParsed, targetProvider: 'codex', cwd: tmpRoot });
    const agyMd = fs.readFileSync(agyHandoff.handoffMarkdownPath, 'utf8');
    assert.ok(agyMd.includes('Build auth middleware'));
    assert.ok(agyMd.includes('Prior work summary.'));
    assert.ok(agyMd.includes('Auth middleware implemented and verified.'));
    assert.ok(!agyMd.includes('Internal reasoning here'));
    assert.ok(!agyMd.includes('Command exited with code 0'));

    // 2. Real Claude Code extra noise records
    const ccDir = path.join(tmpRoot, '.claude', 'projects', 'proj-real');
    fs.mkdirSync(ccDir, { recursive: true });
    fs.writeFileSync(
      path.join(ccDir, 'cc-real-1.jsonl'),
      [
        JSON.stringify({ type: 'cost-state', cost: 0.1 }),
        JSON.stringify({ type: 'mode', mode: 'bypassPermissions' }),
        JSON.stringify({
          type: 'user',
          uuid: 'u-meta',
          isMeta: true,
          message: { role: 'user', content: '<command-name>/usage</command-name>' },
        }),
        JSON.stringify({
          type: 'user',
          uuid: 'u-real',
          message: { role: 'user', content: 'Explain Memmix compaction' },
        }),
        JSON.stringify({
          type: 'assistant',
          uuid: 'a-real',
          message: { role: 'assistant', content: [{ type: 'text', text: 'Compaction keeps raw JSONL intact.' }] },
        }),
      ].join('\n'),
      'utf8'
    );
    const ccProv = new ClaudeCodeProvider();
    const ccParsed = await ccProv.parse((await ccProv.discover())[0], {
      deviceId: 'dev',
      accountLabel: 'acc',
      redact: true,
    });
    assert.ok(ccParsed);
    assert.equal(ccParsed.session.title, 'Explain Memmix compaction');
    assert.equal(ccParsed.messages.filter((m) => m.role === 'user').length, 1);

    // 3. Real Codex developer / environment_context / event_msg dedup / external_agent_tool_call
    const cxDir = path.join(tmpRoot, '.codex', 'sessions', '2026', '12', '14');
    fs.mkdirSync(cxDir, { recursive: true });
    fs.writeFileSync(
      path.join(cxDir, 'rollout-real-1.jsonl'),
      [
        JSON.stringify({ type: 'session_meta', payload: { model: 'gpt-5-codex' } }),
        JSON.stringify({
          type: 'response_item',
          payload: { type: 'message', role: 'developer', content: [{ type: 'input_text', text: '<app-context>Hidden dev instructions</app-context>' }] },
        }),
        JSON.stringify({
          type: 'response_item',
          payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<environment_context><cwd>C:\\work\\demo</cwd></environment_context>' }] },
        }),
        JSON.stringify({
          type: 'response_item',
          payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Fix OAuth callback redirect' }] },
        }),
        JSON.stringify({ type: 'event_msg', payload: { type: 'user_message', message: 'Fix OAuth callback redirect' } }),
        JSON.stringify({
          type: 'response_item',
          payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '[external_agent_tool_call: Bash] ls' }] },
        }),
        JSON.stringify({
          type: 'response_item',
          payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Fixed callback redirect URL.' }] },
        }),
        JSON.stringify({ type: 'event_msg', payload: { type: 'agent_message', message: 'Fixed callback redirect URL.' } }),
      ].join('\n'),
      'utf8'
    );
    const cxProv = new CodexProvider();
    const cxParsed = await cxProv.parse((await cxProv.discover())[0], {
      deviceId: 'dev',
      accountLabel: 'acc',
      redact: true,
    });
    assert.ok(cxParsed);
    assert.equal(cxParsed.session.title, 'Fix OAuth callback redirect');
    assert.equal(cxParsed.session.projectPath, 'C:\\work\\demo');
    assert.equal(cxParsed.messages.filter((m) => m.role === 'user').length, 1);
    const cxHandoff = await performHandoff({ bundle: cxParsed, targetProvider: 'claude-code', cwd: tmpRoot });
    const cxMd = fs.readFileSync(cxHandoff.handoffMarkdownPath, 'utf8');
    assert.ok(cxMd.includes('Fix OAuth callback redirect'));
    assert.ok(cxMd.includes('Fixed callback redirect URL.'));
    assert.ok(!cxMd.includes('Hidden dev instructions'));
    assert.ok(!cxMd.includes('[external_agent_tool_call: Bash]'));
  } finally {
    if (prevMemmix === undefined) delete process.env.MEMMIX_HOME;
    else process.env.MEMMIX_HOME = prevMemmix;
    if (prevAgy === undefined) delete process.env.MEMMIX_ANTIGRAVITY_DIR;
    else process.env.MEMMIX_ANTIGRAVITY_DIR = prevAgy;
    if (prevClaude === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = prevClaude;
    if (prevCodex === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = prevCodex;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
