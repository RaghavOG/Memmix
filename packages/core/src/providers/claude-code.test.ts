import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ClaudeCodeProvider } from './claude-code.js';

const GH_SECRET = ['ghp_', 'abcdefghijklmnopqrstuvwxyz0123'].join('');

function writeSession(dir: string, lines: unknown[]): string {
  const projDir = path.join(dir, 'projects', '-work-demo');
  fs.mkdirSync(projDir, { recursive: true });
  const file = path.join(projDir, 'sess-1.jsonl');
  fs.writeFileSync(file, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  return file;
}

function baseLines(extraText = ''): unknown[] {
  const usage = { input_tokens: 100, output_tokens: 40, cache_read_input_tokens: 10 };
  return [
    { type: 'custom-title', customTitle: `Deploy with ${GH_SECRET}` },
    {
      type: 'user',
      uuid: 'u1',
      timestamp: '2026-12-20T10:00:00.000Z',
      message: { role: 'user', content: `please deploy${extraText}` },
    },
    // One API message split over three lines, each repeating the same usage.
    {
      type: 'assistant',
      uuid: 'a1',
      requestId: 'req-1',
      timestamp: '2026-12-20T10:00:01.000Z',
      message: { id: 'msg_1', role: 'assistant', model: 'claude-sonnet-4-5', usage, content: [{ type: 'thinking', thinking: 'plan' }] },
    },
    {
      type: 'assistant',
      uuid: 'a2',
      requestId: 'req-1',
      timestamp: '2026-12-20T10:00:02.000Z',
      message: { id: 'msg_1', role: 'assistant', model: 'claude-sonnet-4-5', usage, content: [{ type: 'text', text: 'Pushing now' }] },
    },
    {
      type: 'assistant',
      uuid: 'a3',
      requestId: 'req-1',
      timestamp: '2026-12-20T10:00:03.000Z',
      message: {
        id: 'msg_1',
        role: 'assistant',
        model: 'claude-sonnet-4-5',
        usage,
        content: [
          {
            type: 'tool_use',
            id: 'tu1',
            name: 'Bash',
            input: { command: `git push https://x:${GH_SECRET}@github.com/a/b`, env: [{ TOKEN: GH_SECRET }] },
          },
        ],
      },
    },
    // A second API message without message.id falls back to requestId.
    {
      type: 'assistant',
      uuid: 'a4',
      requestId: 'req-2',
      timestamp: '2026-12-20T10:00:04.000Z',
      message: { role: 'assistant', usage: { input_tokens: 5, output_tokens: 7 }, content: [{ type: 'text', text: 'Done' }] },
    },
    {
      type: 'assistant',
      uuid: 'a5',
      requestId: 'req-2',
      timestamp: '2026-12-20T10:00:05.000Z',
      message: { role: 'assistant', usage: { input_tokens: 5, output_tokens: 7 }, content: [{ type: 'text', text: 'Really done' }] },
    },
  ];
}

test('Claude Code usage is counted once per message.id / requestId', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'memmix-cc-usage-'));
  try {
    writeSession(dir, baseLines());
    const provider = new ClaudeCodeProvider(dir);
    const [file] = await provider.discover();
    const bundle = await provider.parse(file, { deviceId: 'dev', accountLabel: 'acc', redact: true });
    assert.ok(bundle);
    assert.equal(bundle.session.totalInputTokens, 105);
    assert.equal(bundle.session.totalOutputTokens, 47);
    assert.equal(bundle.session.totalCacheReadTokens, 10);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Claude Code redacts tool-call inputs and custom titles when redaction is on', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'memmix-cc-redact-'));
  try {
    writeSession(dir, baseLines());
    const provider = new ClaudeCodeProvider(dir);
    const [file] = await provider.discover();
    const redacted = await provider.parse(file, { deviceId: 'dev', accountLabel: 'acc', redact: true });
    assert.ok(redacted);
    assert.ok(!JSON.stringify(redacted).includes(GH_SECRET), 'secret must not appear anywhere in the bundle');
    assert.ok(redacted.session.title.includes('[REDACTED:GITHUB_TOKEN]'));

    const raw = await provider.parse(file, { deviceId: 'dev', accountLabel: 'acc', redact: false });
    assert.ok(raw);
    assert.ok(JSON.stringify(raw).includes(GH_SECRET), 'redact=false keeps the original');
    assert.notEqual(raw.session.contentHash, redacted.session.contentHash, 'redact flag is part of the hash');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('contentHash changes when message text changes even if count and timestamps do not', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'memmix-cc-hash-'));
  try {
    writeSession(dir, baseLines());
    const provider = new ClaudeCodeProvider(dir);
    const [file] = await provider.discover();
    const a = await provider.parse(file, { deviceId: 'dev', accountLabel: 'acc', redact: true });
    writeSession(dir, baseLines(' to prod'));
    const b = await provider.parse(file, { deviceId: 'dev', accountLabel: 'acc', redact: true });
    assert.ok(a && b);
    assert.equal(a.messages.length, b.messages.length);
    assert.notEqual(a.session.contentHash, b.session.contentHash);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
