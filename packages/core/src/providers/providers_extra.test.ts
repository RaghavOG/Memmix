import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { importWebHistory } from '../importers/web-history.js';
import { CopilotCliProvider } from './copilot-cli.js';
import { CursorProvider } from './cursor.js';
import { GeminiCliProvider } from './gemini-cli.js';
import { ImportedHistoryProvider } from './imported.js';

function buildMinimalStoredZip(filename: string, contentText: string): Buffer {
  const nameBuf = Buffer.from(filename, 'utf8');
  const dataBuf = Buffer.from(contentText, 'utf8');

  // Local file header (30 + nameLen)
  const localHeader = Buffer.alloc(30);
  localHeader.writeUInt32LE(0x04034b50, 0);
  localHeader.writeUInt16LE(20, 4); // version needed
  localHeader.writeUInt16LE(0, 8);  // method 0 (stored)
  localHeader.writeUInt32LE(dataBuf.length, 18); // compressed
  localHeader.writeUInt32LE(dataBuf.length, 22); // uncompressed
  localHeader.writeUInt16LE(nameBuf.length, 26);

  const localRecord = Buffer.concat([localHeader, nameBuf, dataBuf]);

  // Central directory header (46 + nameLen)
  const cdHeader = Buffer.alloc(46);
  cdHeader.writeUInt32LE(0x02014b50, 0);
  cdHeader.writeUInt16LE(20, 4);
  cdHeader.writeUInt16LE(20, 6);
  cdHeader.writeUInt16LE(0, 10); // method 0
  cdHeader.writeUInt32LE(dataBuf.length, 20);
  cdHeader.writeUInt32LE(dataBuf.length, 24);
  cdHeader.writeUInt16LE(nameBuf.length, 28);
  cdHeader.writeUInt32LE(0, 42); // offset of local header

  const cdRecord = Buffer.concat([cdHeader, nameBuf]);

  // End of central directory (22)
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cdRecord.length, 12);
  eocd.writeUInt32LE(localRecord.length, 16);

  return Buffer.concat([localRecord, cdRecord, eocd]);
}

test('CursorProvider, GeminiCliProvider, CopilotCliProvider, and Web Importers parse accurately', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'memmix-extra-prov-'));
  const prevEnv = {
    MEMMIX_HOME: process.env.MEMMIX_HOME,
    CURSOR_DATA_DIR: process.env.CURSOR_DATA_DIR,
    GEMINI_CLI_HOME: process.env.GEMINI_CLI_HOME,
    COPILOT_HOME: process.env.COPILOT_HOME,
  };

  try {
    const cursorDir = path.join(root, 'cursor-data');
    const geminiDir = path.join(root, 'gemini-tmp');
    const copilotDir = path.join(root, 'copilot-home');
    const memmixHome = path.join(root, '.memmix');

    fs.mkdirSync(path.join(cursorDir, 'ws1'), { recursive: true });
    fs.mkdirSync(path.join(geminiDir, 'projhash', 'chats'), { recursive: true });
    fs.mkdirSync(path.join(copilotDir, 'session-state'), { recursive: true });
    fs.mkdirSync(memmixHome, { recursive: true });

    // Cursor JSON chat
    fs.writeFileSync(
      path.join(cursorDir, 'ws1', 'cursor-chat-1.json'),
      JSON.stringify({
        title: 'Debug Cursor TypeScript generic',
        cwd: path.join(root, 'my-cursor-app'),
        bubbles: [
          { type: 1, text: 'Fix inference on mapValues', modelType: 'claude-3.7-sonnet', timestamp: '2026-12-16T09:00:00.000Z' },
          { type: 2, text: 'Updated conditional return type cleanly.', modelType: 'claude-3.7-sonnet', timestamp: '2026-12-16T09:00:15.000Z' },
        ],
      }),
      'utf8'
    );

    // Cursor SQLite state.vscdb if node:sqlite is available
    try {
      const modName = 'node:sqlite';
      const sqliteMod = (await import(modName)) as {
        DatabaseSync?: new (p: string) => { exec(s: string): void; prepare(s: string): { run(...a: unknown[]): void }; close(): void };
      };
      if (typeof sqliteMod.DatabaseSync === 'function') {
        const ws2 = path.join(cursorDir, 'ws-sql');
        fs.mkdirSync(ws2, { recursive: true });
        fs.writeFileSync(path.join(ws2, 'workspace.json'), JSON.stringify({ folder: 'file:///C:/work/cursor-sql' }), 'utf8');
        const db = new sqliteMod.DatabaseSync(path.join(ws2, 'state.vscdb'));
        db.exec('CREATE TABLE ItemTable (key TEXT PRIMARY KEY, value TEXT);');
        db.prepare('INSERT INTO ItemTable (key, value) VALUES (?, ?)').run(
          'workbench.panel.aichat.view.aichat.chatdata',
          JSON.stringify({
            tabs: [
              {
                chatTitle: 'SQLite Cursor Composer',
                bubbles: [
                  { type: 'user', text: 'Optimize bundle split' },
                  { type: 'ai', text: 'Configured dynamic import boundaries.' },
                ],
              },
            ],
          })
        );
        db.close();
      }
    } catch {
      // fallback on Node versions without node:sqlite
    }

    // Gemini CLI session-*.json
    fs.writeFileSync(
      path.join(geminiDir, 'projhash', 'chats', 'session-2026-12-16-gem1.json'),
      JSON.stringify({
        sessionId: 'gem1',
        startTime: '2026-12-16T10:00:00.000Z',
        lastUpdated: '2026-12-16T10:01:00.000Z',
        messages: [
          { id: 'g1', type: 'user', content: 'Scaffold Vitest config', timestamp: '2026-12-16T10:00:00.000Z' },
          {
            id: 'g2',
            type: 'gemini',
            model: 'gemini-2.5-pro',
            content: 'Created vitest.config.ts',
            tokens: { input: 300, output: 120, cached: 50 },
            timestamp: '2026-12-16T10:01:00.000Z',
          },
        ],
      }),
      'utf8'
    );

    // GitHub Copilot CLI session-state JSONL
    fs.writeFileSync(
      path.join(copilotDir, 'session-state', 'cop-1.jsonl'),
      [
        JSON.stringify({ type: 'session.start', timestamp: '2026-12-16T11:00:00.000Z', data: { cwd: path.join(root, 'copilot-repo'), branch: 'main', model: 'gpt-5' } }),
        JSON.stringify({ type: 'user.message', timestamp: '2026-12-16T11:00:05.000Z', data: { content: 'Add Dockerfile healthcheck' } }),
        JSON.stringify({ type: 'assistant.message', timestamp: '2026-12-16T11:00:20.000Z', data: { content: 'Added HEALTHCHECK instruction.', usage: { inputTokens: 150, outputTokens: 80 } } }),
      ].join('\n'),
      'utf8'
    );

    process.env.MEMMIX_HOME = memmixHome;
    process.env.CURSOR_DATA_DIR = cursorDir;
    process.env.GEMINI_CLI_HOME = geminiDir;
    process.env.COPILOT_HOME = copilotDir;

    const cursor = new CursorProvider();
    const cFiles = await cursor.discover();
    assert.ok(cFiles.length >= 1);
    const cBundle = await cursor.parse(cFiles[0], { deviceId: 'dev', accountLabel: 'acc', redact: true });
    assert.ok(cBundle && cBundle.messages.length >= 2);

    const gem = new GeminiCliProvider();
    const gFiles = await gem.discover();
    assert.equal(gFiles.length, 1);
    const gBundle = await gem.parse(gFiles[0], { deviceId: 'dev', accountLabel: 'acc', redact: true });
    assert.ok(gBundle && gBundle.session.totalInputTokens === 300 && gBundle.session.title.includes('Vitest'));

    const cop = new CopilotCliProvider();
    const copFiles = await cop.discover();
    assert.equal(copFiles.length, 1);
    const copBundle = await cop.parse(copFiles[0], { deviceId: 'dev', accountLabel: 'acc', redact: true });
    assert.ok(copBundle && copBundle.session.gitBranch === 'main' && copBundle.session.title.includes('Dockerfile'));

    // ChatGPT ZIP import + secret redaction check
    const chatGptZip = path.join(root, 'chatgpt-export.zip');
    fs.writeFileSync(
      chatGptZip,
      buildMinimalStoredZip(
        'conversations.json',
        JSON.stringify([
          {
            id: 'cgpt-001',
            title: 'Postgres tuning',
            create_time: 1765879200,
            current_node: 'n2',
            mapping: {
              n1: {
                id: 'n1',
                parent: null,
                message: {
                  author: { role: 'user' },
                  content: { content_type: 'text', parts: ['Tune postgres://u:SuperSecretPass@localhost:5432/db'] },
                },
              },
              n2: {
                id: 'n2',
                parent: 'n1',
                message: {
                  author: { role: 'assistant' },
                  metadata: { model_slug: 'gpt-4o' },
                  content: { content_type: 'text', parts: ['Increase shared_buffers to 25%.'] },
                },
              },
            },
          },
        ])
      )
    );

    const cgptImp = await importWebHistory({ source: 'chatgpt', filePath: chatGptZip, deviceId: 'dev', redact: true });
    assert.equal(cgptImp.importedCount, 1);

    // Claude.ai JSON import
    const claudeWebJson = path.join(root, 'claude-conversations.json');
    fs.writeFileSync(
      claudeWebJson,
      JSON.stringify([
        {
          uuid: 'cw-001',
          name: 'Rust borrow checker help',
          created_at: '2026-12-16T12:00:00.000Z',
          chat_messages: [
            { uuid: 'm1', sender: 'human', text: 'Explain lifetime elision rules' },
            { uuid: 'm2', sender: 'assistant', text: 'Each elided input gets its own lifetime.' },
          ],
        },
      ]),
      'utf8'
    );
    const cwImp = await importWebHistory({ source: 'claude-web', filePath: claudeWebJson, deviceId: 'dev', redact: true });
    assert.equal(cwImp.importedCount, 1);

    const cgptProv = new ImportedHistoryProvider('chatgpt');
    const cgptDisc = await cgptProv.discover();
    assert.equal(cgptDisc.length, 1);
    const cgptBundle = await cgptProv.parse(cgptDisc[0], { deviceId: 'dev', accountLabel: 'acc', redact: true });
    assert.ok(cgptBundle && !cgptBundle.messages[0].content.includes('SuperSecretPass'));

    const cwProv = new ImportedHistoryProvider('claude-web');
    assert.equal((await cwProv.discover()).length, 1);
  } finally {
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
});
