import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {
  LOCAL_UI_HTML,
  LocalSessionIndex,
  performHandoff,
  type ProviderId,
} from '@memmix/core';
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

export async function createLocalDashboardServer() {
  const index = new LocalSessionIndex();
  await index.refresh(true);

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

      if (req.method === 'POST' && pathname === '/api/sync') {
        await runSync({});
        await index.refresh(true);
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
        sendJson(res, 200, resHandoff);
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
        const cwd =
          body.cwd && fs.existsSync(body.cwd)
            ? path.resolve(body.cwd)
            : detail.session.projectPath && fs.existsSync(detail.session.projectPath)
              ? path.resolve(detail.session.projectPath)
              : process.cwd();

        const output = await new Promise<string>((resolve, reject) => {
          const child = spawn(
            'claude',
            ['--resume', detail.session.externalId, '-p', body.prompt!.trim()],
            { cwd, shell: false }
          );
          let stdout = '';
          let stderr = '';
          child.stdout.on('data', (d) => (stdout += d.toString()));
          child.stderr.on('data', (d) => (stderr += d.toString()));
          child.on('error', (err) => reject(err));
          child.on('close', (code) => {
            if (code === 0) resolve(stdout.trim() || stderr.trim());
            else reject(new Error(stderr.trim() || `claude exited with code ${code}`));
          });
        });

        await index.refresh(true);
        sendJson(res, 200, { ok: true, output });
        return;
      }

      sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : 'Internal server error' });
    }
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
