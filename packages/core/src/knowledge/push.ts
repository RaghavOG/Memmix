import path from 'node:path';
import { isWithin } from './files.js';
import { loadKnowledgeConfig, type KnowledgeConfig } from './sources.js';
import type { DocRecord, KnowledgeStore, Memory } from './store.js';

const BATCH_BYTES = 4 * 1024 * 1024;

export interface PushResult {
  total: number;
  sent: number;
  removed: number;
  memories: number;
  heldBack: number;
}

/** Plain HTTP would put the admin token and your history on the wire in clear text. */
export function assertSafeServerUrl(url: string): string {
  const parsed = new URL(url);
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname);
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && loopback)) {
    throw new Error('Use an https:// server URL (http:// is only allowed for localhost).');
  }
  return url.replace(/\/+$/, '').replace(/\/mcp$/, '');
}

export async function adminRequest<T>(url: string, adminToken: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${assertSafeServerUrl(url)}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(120_000),
  });
  if (!res.ok) {
    const detail = ((await res.json().catch(() => ({}))) as { error?: string }).error;
    throw new Error(`Server answered ${res.status}${detail ? `: ${detail}` : ''}`);
  }
  return (await res.json()) as T;
}

/** Split this machine's knowledge into what may leave it and what may not. */
export function pushableKnowledge(
  store: KnowledgeStore,
  device: string,
  config: KnowledgeConfig
): { docs: DocRecord[]; memories: Memory[]; heldBack: number } {
  const roots = config.folders.filter((f) => f.localOnly).map((f) => f.path);
  const inPrivateFolder = (p: unknown) =>
    typeof p === 'string' && path.isAbsolute(p) && roots.some((root) => isWithin(p, root));
  // Checked against the current settings too, so a flag set after the last index still counts.
  const isHeld = (d: DocRecord) =>
    d.isPrivate ||
    (d.kind === 'github' && config.github.localOnly) ||
    inPrivateFolder(d.uri) ||
    inPrivateFolder(d.meta?.projectPath);

  const all = store.listDocs().filter((d) => d.device === device && d.kind !== 'memory');
  // A local-only folder or session makes its whole project local-only. GitHub being local-only does not.
  const privateProjects = new Set(all.filter((d) => d.kind !== 'github' && d.project && isHeld(d)).map((d) => d.project!));
  const docs = all.filter((d) => !isHeld(d) && !(d.project && privateProjects.has(d.project)));
  const memories = store
    .memories()
    .filter((m) => m.status !== 'pending' && !m.isPrivate && !(m.project && privateProjects.has(m.project)));
  return { docs, memories, heldBack: all.length - docs.length };
}

export async function pushKnowledge(
  store: KnowledgeStore,
  opts: { url: string; adminToken: string; device: string; onProgress?: (sent: number, total: number) => void }
): Promise<PushResult> {
  const { url, adminToken, device } = opts;
  const { docs, memories, heldBack } = pushableKnowledge(store, device, await loadKnowledgeConfig());
  const plan = await adminRequest<{ need: string[]; removed: number }>(url, adminToken, '/api/push/plan', {
    device,
    docs: docs.map((d) => ({ id: d.id, hash: d.hash })),
  });

  let batch: unknown[] = [];
  let size = 0;
  let sent = 0;
  const flush = async () => {
    if (!batch.length) return;
    await adminRequest(url, adminToken, '/api/push/docs', { device, docs: batch });
    sent += batch.length;
    batch = [];
    size = 0;
    opts.onProgress?.(sent, plan.need.length);
  };
  for (const id of plan.need) {
    const found = store.getDoc(id);
    if (!found) continue;
    const { hash: _hash, ...doc } = found.doc;
    const payload = { ...doc, chunks: found.chunks };
    const bytes = Buffer.byteLength(JSON.stringify(payload));
    if (size + bytes > BATCH_BYTES) await flush();
    batch.push(payload);
    size += bytes;
  }
  await flush();

  // Sent even when empty: the server drops whatever is missing from this list.
  await adminRequest(url, adminToken, '/api/push/memories', { device, memories });
  return { total: docs.length, sent, removed: plan.removed, memories: memories.length, heldBack };
}
