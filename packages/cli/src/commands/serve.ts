import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {
  ConfigValidationError,
  getDeviceId,
  importWebHistory,
  indexKnowledge,
  knowledgeOverview,
  KnowledgeStore,
  LOCAL_UI_HTML,
  LocalSessionIndex,
  performHandoff,
  type MemmixConfig,
  type ProviderId,
  type WebImportSource,
} from '@memmix/core';
import chokidar from 'chokidar';
import pc from 'picocolors';
import { openUrlInBrowser } from './open.js';
import { performSync } from './sync.js';

const JSON_BODY_LIMIT = 1024 * 1024; // 1 MiB
const IMPORT_BODY_LIMIT = 50 * 1024 * 1024; // 50 MiB

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
  }
}

function openLocalBrowser(url: string): void {
  try {
    openUrlInBrowser(url);
  } catch {
    // ignore: URL is printed to the terminal
  }
}

/** Constant-time string comparison (hashing first so differing lengths don't short-circuit). */
function safeEqual(a: string, b: string): boolean {
  const ha = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hb = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(ha, hb) && a.length === b.length;
}

/** Inject the per-launch API token into the served HTML's <head>. */
export function injectTokenIntoHtml(html: string, token: string): string {
  return html.replace(/<head>/i, `<head>\n  <meta name="memmix-token" content="${token}" />`);
}

function sendJson(res: ServerResponse, status: number, data: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(data));
}

async function readJsonBody<T>(req: IncomingMessage, limit = JSON_BODY_LIMIT): Promise<T> {
  const declared = Number(req.headers['content-length']);
  if (Number.isFinite(declared) && declared > limit) {
    req.resume();
    throw new HttpError(413, `Request body too large (limit ${limit} bytes)`);
  }
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > limit) {
      req.resume();
      throw new HttpError(413, `Request body too large (limit ${limit} bytes)`);
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {} as T;
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new HttpError(400, 'Request body is not valid JSON');
  }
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

/**
 * `claude -p --output-format json` prints one JSON result object. Its `session_id` names the
 * transcript that actually received the turn, which can differ from the one we resumed
 * (e.g. a fork, or a transcript written under another project folder), so the UI opens that one.
 */
export function parseClaudeJsonOutput(stdout: string): { text: string; sessionId?: string; isError?: boolean } {
  const trimmed = stdout.trim();
  const lastLine = trimmed.split(/\r?\n/).filter(Boolean).pop() || '';
  for (const candidate of [trimmed, lastLine]) {
    try {
      const parsed = JSON.parse(candidate) as { result?: unknown; session_id?: unknown; is_error?: unknown };
      if (parsed && typeof parsed === 'object') {
        return {
          text: typeof parsed.result === 'string' ? parsed.result : trimmed,
          sessionId: typeof parsed.session_id === 'string' ? parsed.session_id : undefined,
          isError: parsed.is_error === true,
        };
      }
    } catch {
      // not JSON: fall through
    }
  }
  return { text: trimmed };
}

const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

export async function createLocalDashboardServer(opts: { token?: string } = {}) {
  const index = new LocalSessionIndex();
  await index.refresh(true);
  // Random per-launch token: required on every /api/* request so other local pages/processes
  // (or DNS-rebinding sites) can't drive the API.
  const token = opts.token || crypto.randomBytes(32).toString('hex');
  const html = injectTokenIntoHtml(LOCAL_UI_HTML, token);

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

  /** Opened per request: agents and the CLI write to the same database. */
  const withKnowledge = async <T>(fn: (store: KnowledgeStore) => T | Promise<T>): Promise<T> => {
    const store = await KnowledgeStore.open();
    try {
      return await fn(store);
    } finally {
      store.close();
    }
  };
  let knowledgeIndexing = false;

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
    // 1) Host allow-list (blocks DNS rebinding): only loopback names on the bound port.
    const addr = server.address();
    const boundPort = typeof addr === 'object' && addr ? addr.port : 0;
    const host = req.headers.host || '';
    const allowedHosts = [`127.0.0.1:${boundPort}`, `localhost:${boundPort}`, `[::1]:${boundPort}`];
    if (!allowedHosts.includes(host)) {
      sendJson(res, 403, { error: 'Forbidden host' });
      return;
    }

    let reqUrl: URL;
    let pathname: string;
    try {
      reqUrl = new URL(req.url || '/', `http://${host}`);
      pathname = reqUrl.pathname;
      decodeURIComponent(pathname);
    } catch {
      sendJson(res, 400, { error: 'Malformed request path' });
      return;
    }

    const method = req.method || 'GET';
    const isRead = method === 'GET' || method === 'HEAD';

    // 2) Per-launch token on every API call (artifact images may pass it as ?token=).
    if (pathname.startsWith('/api/')) {
      const headerToken = req.headers['x-memmix-token'];
      let supplied = typeof headerToken === 'string' ? headerToken : '';
      if (!supplied && pathname === '/api/artifact') supplied = reqUrl.searchParams.get('token') || '';
      if (!supplied || !safeEqual(supplied, token)) {
        sendJson(res, 403, { error: 'Missing or invalid API token' });
        return;
      }
    }

    // 3) State-changing requests: same-origin only and JSON bodies only (no simple CORS form posts).
    if (!isRead) {
      const origin = req.headers.origin;
      if (origin !== undefined && origin !== `http://${host}`) {
        sendJson(res, 403, { error: 'Cross-origin request rejected' });
        return;
      }
      const ctype = String(req.headers['content-type'] || '').toLowerCase();
      if (!ctype.startsWith('application/json')) {
        sendJson(res, 415, { error: 'Content-Type must be application/json' });
        return;
      }
    }

    try {
      if (method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
          'X-Frame-Options': 'DENY',
          'Referrer-Policy': 'no-referrer',
        });
        res.end(html);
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
        let id: string;
        try {
          id = decodeURIComponent(pathname.slice('/api/sessions/'.length));
        } catch {
          throw new HttpError(400, 'Malformed session id');
        }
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

      if (req.method === 'GET' && pathname === '/api/knowledge') {
        const overview = await withKnowledge(knowledgeOverview);
        sendJson(res, 200, { ...overview, indexing: knowledgeIndexing });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/knowledge/search') {
        const q = reqUrl.searchParams.get('q') || '';
        const hits = await withKnowledge((store) => store.search(q, { limit: 20 }));
        sendJson(res, 200, { hits });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/knowledge/memory') {
        const body = await readJsonBody<{ id?: string; status?: string }>(req);
        const { id, status } = body;
        if (!id || (status !== 'approved' && status !== 'rejected')) {
          throw new HttpError(400, 'id and status (approved or rejected) are required');
        }
        const device = await getDeviceId();
        const found = await withKnowledge((store) => (store.getMemory(id) ? store.decide(id, status, device) : null));
        if (!found) throw new HttpError(404, 'No such memory');
        sendJson(res, 200, { ok: true });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/knowledge/index') {
        if (!knowledgeIndexing) {
          knowledgeIndexing = true;
          // The first run can take a while; answer now and tell the page when it is done.
          withKnowledge((store) => indexKnowledge(store))
            .then((report) => report.errors.forEach((e) => console.error(pc.yellow(`knowledge: ${e}`))))
            .catch((err) => console.error(pc.red(`knowledge index failed: ${err.message}`)))
            .finally(() => {
              knowledgeIndexing = false;
              broadcastUpdate('knowledge-indexed');
            });
        }
        sendJson(res, 202, { ok: true, indexing: true });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/gallery') {
        sendJson(res, 200, { items: await index.getGallery() });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/artifact') {
        const target = reqUrl.searchParams.get('path') || '';
        const realTarget = target ? await index.resolveAllowedArtifactPath(target) : null;
        const mime = realTarget ? MIME_BY_EXT[path.extname(realTarget).toLowerCase()] : undefined;
        if (!realTarget || !mime) {
          sendJson(res, 403, { error: 'Artifact path not allowed' });
          return;
        }
        const data = await fs.promises.readFile(realTarget);
        res.writeHead(200, {
          'Content-Type': mime,
          'Cache-Control': 'private, max-age=60',
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'none'",
        });
        res.end(data);
        return;
      }

      if (req.method === 'GET' && pathname === '/api/config') {
        sendJson(res, 200, { config: await index.getEditableConfig() });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/config') {
        const body = await readJsonBody<Partial<MemmixConfig>>(req);
        let saved: MemmixConfig;
        try {
          saved = await index.saveEditableConfig(body);
        } catch (err) {
          if (err instanceof ConfigValidationError) throw new HttpError(400, err.message);
          throw err;
        }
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
        }>(req, IMPORT_BODY_LIMIT);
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
            tmpZip = path.join(os.tmpdir(), `memmix-imp-${Date.now()}-${crypto.randomBytes(6).toString('hex')}.zip`);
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
        const syncResult = await performSync({ setExitCode: false });
        await index.refresh(true);
        broadcastUpdate('sync');
        const overview = await index.getOverview('7');
        sendJson(res, syncResult.ok ? 200 : 502, {
          ok: syncResult.ok,
          message: syncResult.ok ? 'Incremental sync finished' : 'Sync finished with storage failures',
          error: syncResult.ok ? undefined : syncResult.storageFailures.slice(0, 5).join('; '),
          storageFailures: syncResult.storageFailures,
          vault: overview.vault,
        });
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
        let newSessionId: string | undefined;
        if (prov === 'codex') {
          output = await runAgentCommand('codex', ['exec', prompt], cwd);
        } else {
          const parsed = parseClaudeJsonOutput(
            await runAgentCommand('claude', ['-p', prompt, '--output-format', 'json'], cwd)
          );
          if (parsed.isError) {
            sendJson(res, 502, { error: parsed.text || 'Claude Code reported an error' });
            return;
          }
          output = parsed.text;
          newSessionId = parsed.sessionId;
        }
        await index.refresh(true);
        broadcastUpdate('new-session');
        const created = newSessionId ? await index.getSessionDetail(newSessionId) : null;
        sendJson(res, 200, { ok: true, output, sessionId: created?.session.id ?? newSessionId });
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
        const parsed = parseClaudeJsonOutput(
          await runAgentCommand(
            'claude',
            ['--resume', detail.session.externalId, '-p', body.prompt.trim(), '--output-format', 'json'],
            cwd
          )
        );
        if (parsed.isError) {
          sendJson(res, 502, { error: parsed.text || 'Claude Code reported an error' });
          return;
        }
        await index.refresh(true);
        broadcastUpdate('prompt-reply');
        const replied = await index.getSessionDetail(parsed.sessionId || detail.session.externalId);
        sendJson(res, 200, { ok: true, output: parsed.text, sessionId: replied?.session.id ?? detail.session.id });
        return;
      }

      sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      if (err instanceof HttpError) {
        sendJson(res, err.status, { error: err.message });
        return;
      }
      sendJson(res, 500, { error: err instanceof Error ? err.message : 'Internal server error' });
    }
  });

  server.on('close', () => {
    if (watchTimer) clearTimeout(watchTimer);
    void watcher?.close();
    index.close();
  });

  return { server, index, token };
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
