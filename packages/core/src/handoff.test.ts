import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { performHandoff } from './handoff.js';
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
