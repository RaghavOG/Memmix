import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {
  importWebHistory,
  LOCAL_UI_HTML,
  LocalSessionIndex,
  performHandoff,
  type MemmixConfig,
  type ProviderId,
  type WebImportSource,
} from '@memmix/core';
import chokidar from 'chokidar';
import pc from 'picocolors';
import { runSync } from './sync.js';

function openLocalBrowser(url: string): void {
  const plat = os.platform();
  if (plat === 'win32') {
    execFile('cmd.exe', ['/c', 'start', '', url], () => undefined);
  } else if (plat === 'darwin') {
    execFile('open', [url], () => undefined);
  } else {
    execFile('xdg-open', [url], () => undefined);
  }
}

function sendJson(res: ServerResponse, status: number, data: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(data));
}

async function readJsonBody<T>(req: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  return (raw ? JSON.parse(raw) : {}) as T;
}

function resolveWorkingDir(rawCwd: string | undefined, fallback?: string): string {
  if (rawCwd && fs.existsSync(rawCwd)) return path.resolve(rawCwd);
  if (fallback && fs.existsSync(fallback)) return path.resolve(fallback);
  return process.cwd();
}

function runAgentCommand(bin: string, args: string[], cwd: string): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const child = spawn(bin, args, { cwd, shell: false });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d.toString()));
    child.stderr.on('data', (d) => (stderr += d.toString()));
    child.on('error', (err) => reject(err));
    child.on('close', (code) => {
      if (code === 0) resolve(stdout.trim() || stderr.trim());
      else reject(new Error(stderr.trim() || `${bin} exited with code ${code}`));
    });
  });
}

const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.md': 'text/markdown; charset=utf-8',
};

export async function createLocalDashboardServer() {
  const index = new LocalSessionIndex();
  await index.refresh(true);

  const sseClients = new Set<ServerResponse>();
  const broadcastUpdate = (reason: string) => {
    const payload = `event: update\ndata: ${JSON.stringify({ ts: Date.now(), reason })}\n\n`;
    for (const client of sseClients) {
      try {
        client.write(payload);
      } catch {
        sseClients.delete(client);
      }
    }
  };

  let watchTimer: NodeJS.Timeout | undefined;
  const watchDirs = (await index.getWatchRoots()).filter((d) => fs.existsSync(d));
  const watcher =
    watchDirs.length > 0
      ? chokidar.watch(watchDirs, { ignoreInitial: true, depth: 4, awaitWriteFinish: { stabilityThreshold: 250 } })
      : null;

  watcher?.on('all', () => {
    if (watchTimer) clearTimeout(watchTimer);
    watchTimer = setTimeout(() => {
      index
        .refresh(true)
        .then(() => broadcastUpdate('fs-change'))
        .catch(() => undefined);
    }, 400);
  });

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = reqUrl.pathname;

    try {
      if (req.method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        res.end(LOCAL_UI_HTML);
        return;
      }

      if (req.method === 'GET' && pathname === '/api/events') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
        });
        res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, ts: Date.now() })}\n\n`);
        sseClients.add(res);
        const ping = setInterval(() => {
          try {
            res.write(': ping\n\n');
          } catch {
            clearInterval(ping);
            sseClients.delete(res);
          }
        }, 20000);
        req.on('close', () => {
          clearInterval(ping);
          sseClients.delete(res);
        });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/health') {
        sendJson(res, 200, { ok: true, mode: 'local' });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/overview') {
        const range = (reqUrl.searchParams.get('range') || '7') as '1' | '7' | '30' | 'all';
        sendJson(res, 200, await index.getOverview(range));
        return;
      }

      if (req.method === 'GET' && pathname === '/api/sessions') {
        const provider = reqUrl.searchParams.get('provider') || undefined;
        const project = reqUrl.searchParams.get('project') || undefined;
        const q = reqUrl.searchParams.get('q') || undefined;
        const sessions = await index.listSessions({ provider, project, q });
        sendJson(res, 200, { sessions });
        return;
      }

      if (req.method === 'GET' && pathname.startsWith('/api/sessions/')) {
        const id = decodeURIComponent(pathname.slice('/api/sessions/'.length));
        const detail = await index.getSessionDetail(id);
        if (!detail) {
          sendJson(res, 404, { error: 'Session not found' });
          return;
        }
        sendJson(res, 200, detail);
        return;
      }

      if (req.method === 'GET' && pathname === '/api/search') {
        const q = reqUrl.searchParams.get('q') || '';
        const limit = Number(reqUrl.searchParams.get('limit') || '60');
        sendJson(res, 200, await index.searchMessages(q, Number.isFinite(limit) ? limit : 60));
        return;
      }

      if (req.method === 'GET' && pathname === '/api/projects') {
        sendJson(res, 200, { projects: await index.getProjects() });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/facts') {
        sendJson(res, 200, { facts: await index.getFacts() });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/gallery') {
        sendJson(res, 200, { items: await index.getGallery() });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/artifact') {
        const target = reqUrl.searchParams.get('path') || '';
        if (!target || !(await index.isAllowedArtifactPath(target))) {
          sendJson(res, 403, { error: 'Artifact path not allowed' });
          return;
        }
        const ext = path.extname(target).toLowerCase();
        const mime = MIME_BY_EXT[ext] || 'application/octet-stream';
        const data = await fs.promises.readFile(path.resolve(target));
        res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'private, max-age=60' });
        res.end(data);
        return;
      }

      if (req.method === 'GET' && pathname === '/api/config') {
        sendJson(res, 200, { config: await index.getEditableConfig() });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/config') {
        const body = await readJsonBody<Partial<MemmixConfig>>(req);
        const saved = await index.saveEditableConfig(body);
        broadcastUpdate('config-saved');
        sendJson(res, 200, { ok: true, config: saved });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/vault/verify') {
        const verifyRes = await index.verifyVault();
        broadcastUpdate('vault-verified');
        sendJson(res, 200, verifyRes);
        return;
      }

      if (req.method === 'POST' && pathname === '/api/import') {
        const body = await readJsonBody<{
          source?: string;
          rawJson?: string;
          base64Zip?: string;
        }>(req);
        const src = (body.source || '').toLowerCase();
        if (src !== 'chatgpt' && src !== 'claude' && src !== 'claude-web') {
          sendJson(res, 400, { error: 'source must be chatgpt or claude-web' });
          return;
        }
        const normalized: WebImportSource = src === 'chatgpt' ? 'chatgpt' : 'claude-web';
        let tmpZip: string | undefined;
        try {
          let importOpts: { source: WebImportSource; rawJson?: string; filePath?: string };
          if (body.base64Zip) {
            tmpZip = path.join(os.tmpdir(), `memmix-imp-${Date.now()}.zip`);
            await fs.promises.writeFile(tmpZip, Buffer.from(body.base64Zip, 'base64'));
            importOpts = { source: normalized, filePath: tmpZip };
          } else if (body.rawJson) {
            importOpts = { source: normalized, rawJson: body.rawJson };
          } else {
            sendJson(res, 400, { error: 'Provide rawJson or base64Zip' });
            return;
          }
          const result = await importWebHistory(importOpts);
          await index.refresh(true);
          broadcastUpdate('web-import');
          sendJson(res, 200, { ok: true, ...result });
        } finally {
          if (tmpZip) await fs.promises.rm(tmpZip, { force: true }).catch(() => undefined);
        }
        return;
      }

      if (req.method === 'POST' && pathname === '/api/sync') {
        await runSync({});
        await index.refresh(true);
        broadcastUpdate('sync');
        const overview = await index.getOverview('7');
        sendJson(res, 200, { ok: true, message: 'Incremental sync finished', vault: overview.vault });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/handoff') {
        const body = await readJsonBody<{ sessionId?: string; toProvider?: ProviderId; cwd?: string }>(req);
        if (!body.sessionId || !body.toProvider) {
          sendJson(res, 400, { error: 'sessionId and toProvider are required' });
          return;
        }
        const detail = await index.getSessionDetail(body.sessionId);
        if (!detail) {
          sendJson(res, 404, { error: 'Session not found' });
          return;
        }
        const resHandoff = await performHandoff({
          bundle: { session: detail.session, messages: detail.messages },
          targetProvider: body.toProvider,
          cwd: body.cwd,
        });
        await index.refresh(true);
        broadcastUpdate('handoff');
        sendJson(res, 200, resHandoff);
        return;
      }

      if (req.method === 'POST' && pathname === '/api/sessions/new') {
        const body = await readJsonBody<{ provider?: string; cwd?: string; prompt?: string }>(req);
        const prompt = body.prompt?.trim();
        if (!prompt) {
          sendJson(res, 400, { error: 'prompt is required' });
          return;
        }
        const cwd = resolveWorkingDir(body.cwd);
        const prov = (body.provider || 'claude-code').toLowerCase();
        let output = '';
        if (prov === 'codex') {
          output = await runAgentCommand('codex', ['exec', prompt], cwd);
        } else {
          output = await runAgentCommand('claude', ['-p', prompt], cwd);
        }
        await index.refresh(true);
        broadcastUpdate('new-session');
        sendJson(res, 200, { ok: true, output });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/prompt') {
        const body = await readJsonBody<{ sessionId?: string; prompt?: string; cwd?: string }>(req);
        if (!body.sessionId || !body.prompt?.trim()) {
          sendJson(res, 400, { error: 'sessionId and prompt are required' });
          return;
        }
        const detail = await index.getSessionDetail(body.sessionId);
        if (!detail || detail.session.provider !== 'claude-code') {
          sendJson(res, 400, { error: 'Interactive follow-up currently supports local Claude Code sessions.' });
          return;
        }
        const cwd = resolveWorkingDir(body.cwd, detail.session.projectPath);
        const output = await runAgentCommand(
          'claude',
          ['--resume', detail.session.externalId, '-p', body.prompt.trim()],
          cwd
        );
        await index.refresh(true);
        broadcastUpdate('prompt-reply');
        sendJson(res, 200, { ok: true, output });
        return;
      }

      sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : 'Internal server error' });
    }
  });

  server.on('close', () => {
    if (watchTimer) clearTimeout(watchTimer);
    void watcher?.close();
    index.close();
  });

  return { server, index };
}

export async function runServe(opts: { port?: string; open?: boolean }): Promise<void> {
  const startPort = Number(opts.port || process.env.MEMMIX_SERVE_PORT || '4545');
  const { server } = await createLocalDashboardServer();

  const boundPort = await new Promise<number>((resolve, reject) => {
    let candidate = Number.isFinite(startPort) ? startPort : 4545;
    const tryListen = () => {
      server.once('error', (err: NodeJS.ErrnoException) => {
        if (err.code === 'EADDRINUSE' && candidate < startPort + 15) {
          candidate += 1;
          tryListen();
        } else {
          reject(err);
        }
      });
      server.listen(candidate, '127.0.0.1', () => {
        const addr = server.address();
        resolve(typeof addr === 'object' && addr ? addr.port : candidate);
      });
    };
    tryListen();
  });

  const url = `http://127.0.0.1:${boundPort}`;
  console.log('');
  console.log(pc.bold('Memmix Local Command Center'));
  console.log(`  URL:      ${pc.cyan(url)}`);
  console.log(`  Mode:     ${pc.green('100% local · 127.0.0.1 only')}`);
  console.log(`  Press Ctrl+C to stop.`);
  console.log('');

  if (opts.open !== false) {
    openLocalBrowser(url);
  }

  await new Promise<void>((resolve) => {
    process.on('SIGINT', () => {
      server.close(() => resolve());
    });
    process.on('SIGTERM', () => {
      server.close(() => resolve());
    });
  });
}
