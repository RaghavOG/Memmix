import os from 'node:os';
import {
  getProviderAdapter,
  loadConfig,
  type NormalizedMessage,
  type NormalizedSession,
  type ProviderId,
  type SessionBundle,
  type SessionIndexEntry,
} from '@memmix/core';
import { MongoClient } from 'mongodb';
import { Pool } from 'pg';
import type { ConnectionConfig } from './connection';
import { resolveGitHubAuthToken } from './github-app';

export interface SessionListFilters {
  q?: string;
  provider?: string;
  device?: string;
  account?: string;
}

export interface SessionSummary {
  id: string;
  externalId: string;
  provider: ProviderId;
  deviceId: string;
  accountLabel: string;
  title: string;
  projectPath?: string;
  gitBranch?: string;
  modelPrimary?: string;
  messageCount: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  startedAt: string;
  lastMessageAt: string;
  githubUrl?: string;
}

function matchesFilters(s: SessionSummary, f: SessionListFilters): boolean {
  if (f.provider && f.provider !== 'all' && s.provider !== f.provider) return false;
  if (f.device && f.device !== 'all' && s.deviceId !== f.device) return false;
  if (f.account && f.account !== 'all' && s.accountLabel !== f.account) return false;
  if (f.q) {
    const needle = f.q.toLowerCase();
    const hay = [s.title, s.projectPath, s.gitBranch, s.modelPrimary, s.deviceId, s.accountLabel, s.provider]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    if (!hay.includes(needle)) return false;
  }
  return true;
}

async function githubFetchJson<T>(url: string, token?: string): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'Memmix-Dashboard',
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(url, { headers, cache: 'no-store' });
  if (!res.ok) {
    if (res.status === 404 && !token) {
      throw new Error(
        'GitHub returned 404. For private repos, paste a Read-only GitHub PAT (Contents: Read), and ensure `memmix sync` has pushed at least once.'
      );
    }
    if (res.status === 404) {
      throw new Error(
        'GitHub returned 404 (`index/devices` not found). Verify repo name, branch, PAT Contents:Read permission, and run `memmix sync` first.'
      );
    }
    const body = await res.text();
    throw new Error(`GitHub API ${res.status}: ${body.slice(0, 200)}`);
  }
  return (await res.json()) as T;
}

async function githubFetchText(url: string, token?: string): Promise<string> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github.raw+json',
    'User-Agent': 'Memmix-Dashboard',
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(url, { headers, cache: 'no-store' });
  if (!res.ok) {
    throw new Error(`GitHub raw fetch ${res.status}`);
  }
  return res.text();
}

export async function listSessions(conn: ConnectionConfig, filters: SessionListFilters): Promise<SessionSummary[]> {
  if (conn.mode === 'local') {
    const cfg = await loadConfig();
    const deviceId = cfg?.deviceId || os.hostname().toLowerCase().replace(/[^a-z0-9-_]/g, '-');
    const providers: ProviderId[] = ['antigravity', 'claude-code', 'codex'];
    const all: SessionSummary[] = [];

    for (const pid of providers) {
      const adapter = getProviderAdapter(pid, cfg);
      const files = await adapter.discover();
      const accountLabel = cfg?.providers[pid]?.accountLabel || 'default';
      for (const file of files.slice(0, 80)) {
        const bundle = await adapter.parse(file, { deviceId, accountLabel, redact: true }).catch(() => null);
        if (!bundle) continue;
        all.push({
          id: bundle.session.id,
          externalId: bundle.session.externalId,
          provider: bundle.session.provider,
          deviceId: bundle.session.deviceId,
          accountLabel: bundle.session.accountLabel,
          title: bundle.session.title,
          projectPath: bundle.session.projectPath,
          gitBranch: bundle.session.gitBranch,
          modelPrimary: bundle.session.modelPrimary,
          messageCount: bundle.session.messageCount,
          totalInputTokens: bundle.session.totalInputTokens,
          totalOutputTokens: bundle.session.totalOutputTokens,
          startedAt: bundle.session.startedAt,
          lastMessageAt: bundle.session.lastMessageAt,
        });
      }
    }

    return all
      .filter((s) => matchesFilters(s, filters))
      .sort((a, b) => new Date(b.lastMessageAt).getTime() - new Date(a.lastMessageAt).getTime());
  }

  if (conn.mode === 'github') {
    const ghToken = await resolveGitHubAuthToken(conn);
    const items = await githubFetchJson<Array<{ name: string; path: string; type: string }>>(
      `https://api.github.com/repos/${conn.repo}/contents/index/devices?ref=${encodeURIComponent(conn.branch)}`,
      ghToken
    );
    const jsonFiles = items.filter((i) => i.type === 'file' && i.name.endsWith('.json'));
    const allEntries: SessionSummary[] = [];

    for (const file of jsonFiles) {
      const raw = await githubFetchText(
        `https://api.github.com/repos/${conn.repo}/contents/${file.path}?ref=${encodeURIComponent(conn.branch)}`,
        ghToken
      );
      const entries = JSON.parse(raw) as SessionIndexEntry[];
      for (const e of entries) {
        allEntries.push({
          ...e,
          githubUrl: `https://github.com/${conn.repo}/tree/${conn.branch}/${e.relativePath}`,
        });
      }
    }

    return allEntries
      .filter((s) => matchesFilters(s, filters))
      .sort((a, b) => new Date(b.lastMessageAt).getTime() - new Date(a.lastMessageAt).getTime());
  }

  if (conn.mode === 'mongodb') {
    const client = new MongoClient(conn.uri, { serverSelectionTimeoutMS: 8000 });
    await client.connect();
    try {
      const col = client.db(conn.database).collection<NormalizedSession>(conn.sessionsCollection || 'sessions');
      const query: Record<string, unknown> = {};
      if (filters.provider && filters.provider !== 'all') query.provider = filters.provider;
      if (filters.device && filters.device !== 'all') query.deviceId = filters.device;
      if (filters.account && filters.account !== 'all') query.accountLabel = filters.account;
      if (filters.q) {
        query.$or = [
          { title: { $regex: filters.q, $options: 'i' } },
          { projectPath: { $regex: filters.q, $options: 'i' } },
        ];
      }
      const docs = await col.find(query).sort({ lastMessageAt: -1 }).limit(200).toArray();
      return docs.map((d) => ({
        id: d.id,
        externalId: d.externalId,
        provider: d.provider,
        deviceId: d.deviceId,
        accountLabel: d.accountLabel,
        title: d.title,
        projectPath: d.projectPath,
        gitBranch: d.gitBranch,
        modelPrimary: d.modelPrimary,
        messageCount: d.messageCount,
        totalInputTokens: d.totalInputTokens,
        totalOutputTokens: d.totalOutputTokens,
        startedAt: d.startedAt,
        lastMessageAt: d.lastMessageAt,
      }));
    } finally {
      await client.close();
    }
  }

  // PostgreSQL
  const pool = new Pool({ connectionString: conn.uri, connectionTimeoutMillis: 8000 });
  const schema = (conn.schema || 'public').replace(/[^a-z0-9_]/gi, '');
  try {
    const conditions: string[] = [];
    const params: unknown[] = [];
    if (filters.provider && filters.provider !== 'all') {
      params.push(filters.provider);
      conditions.push(`s.provider = $${params.length}`);
    }
    if (filters.device && filters.device !== 'all') {
      params.push(filters.device);
      conditions.push(`s.device_id = $${params.length}`);
    }
    if (filters.account && filters.account !== 'all') {
      params.push(filters.account);
      conditions.push(`s.account_label = $${params.length}`);
    }
    if (filters.q) {
      params.push(`%${filters.q}%`);
      conditions.push(`(s.title ILIKE $${params.length} OR coalesce(s.project_path,'') ILIKE $${params.length})`);
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const { rows } = await pool.query(
      `SELECT id, external_id, provider, device_id, account_label, title, project_path, git_branch,
              model_primary, message_count, total_input_tokens, total_output_tokens, started_at, last_message_at
       FROM "${schema}".memmix_sessions s
       ${where}
       ORDER BY last_message_at DESC
       LIMIT 200`,
      params
    );
    return rows.map((r) => ({
      id: r.id,
      externalId: r.external_id,
      provider: r.provider,
      deviceId: r.device_id,
      accountLabel: r.account_label,
      title: r.title,
      projectPath: r.project_path ?? undefined,
      gitBranch: r.git_branch ?? undefined,
      modelPrimary: r.model_primary ?? undefined,
      messageCount: r.message_count,
      totalInputTokens: r.total_input_tokens,
      totalOutputTokens: r.total_output_tokens,
      startedAt: new Date(r.started_at).toISOString(),
      lastMessageAt: new Date(r.last_message_at).toISOString(),
    }));
  } finally {
    await pool.end();
  }
}

export async function getSessionDetail(
  conn: ConnectionConfig,
  sessionId: string
): Promise<(SessionBundle & { githubUrl?: string }) | null> {
  if (conn.mode === 'local') {
    const [provider, deviceId, ...rest] = sessionId.split(':');
    const externalId = rest.join(':');
    if (!provider || !externalId) return null;
    const cfg = await loadConfig();
    const adapter = getProviderAdapter(provider as ProviderId, cfg);
    const files = await adapter.discover();
    const match = files.find((f) => f.externalId === externalId);
    if (!match) return null;
    const accountLabel = cfg?.providers[provider as ProviderId]?.accountLabel || 'default';
    return adapter.parse(match, { deviceId: deviceId || 'local', accountLabel, redact: true });
  }

  if (conn.mode === 'github') {
    const ghToken = await resolveGitHubAuthToken(conn);
    const [provider, deviceId, ...rest] = sessionId.split(':');
    const externalId = rest.join(':').replace(/[^a-z0-9._-]/gi, '_');
    const relDir = `devices/${deviceId}/${provider}/${externalId}`;

    const sessionRaw = await githubFetchText(
      `https://api.github.com/repos/${conn.repo}/contents/${relDir}/session.json?ref=${encodeURIComponent(conn.branch)}`,
      ghToken
    );
    const parsedSession = JSON.parse(sessionRaw) as NormalizedSession & { artifactFiles?: string[] };

    const messagesRaw = await githubFetchText(
      `https://api.github.com/repos/${conn.repo}/contents/${relDir}/messages.jsonl?ref=${encodeURIComponent(conn.branch)}`,
      ghToken
    );
    const messages: NormalizedMessage[] = messagesRaw
      .split(/\r?\n/)
      .filter((l) => l.trim())
      .map((l) => JSON.parse(l) as NormalizedMessage);

    const artifacts = [];
    if (Array.isArray(parsedSession.artifactFiles)) {
      for (const fname of parsedSession.artifactFiles) {
        const content = await githubFetchText(
          `https://api.github.com/repos/${conn.repo}/contents/${relDir}/artifacts/${fname}?ref=${encodeURIComponent(conn.branch)}`,
          ghToken
        ).catch(() => null);
        if (content !== null) artifacts.push({ filename: fname, content });
      }
    }

    return {
      session: { ...parsedSession, artifacts: artifacts.length > 0 ? artifacts : undefined },
      messages,
      githubUrl: `https://github.com/${conn.repo}/tree/${conn.branch}/${relDir}`,
    };
  }

  if (conn.mode === 'mongodb') {
    const client = new MongoClient(conn.uri, { serverSelectionTimeoutMS: 8000 });
    await client.connect();
    try {
      const db = client.db(conn.database);
      const session = await db.collection<NormalizedSession>(conn.sessionsCollection || 'sessions').findOne({ id: sessionId });
      if (!session) return null;
      const messages = await db
        .collection<NormalizedMessage>(conn.messagesCollection || 'messages')
        .find({ sessionId })
        .sort({ sequenceIndex: 1 })
        .toArray();
      return { session, messages };
    } finally {
      await client.close();
    }
  }

  // PostgreSQL
  const pool = new Pool({ connectionString: conn.uri, connectionTimeoutMillis: 8000 });
  const schema = (conn.schema || 'public').replace(/[^a-z0-9_]/gi, '');
  try {
    const sRes = await pool.query(`SELECT * FROM "${schema}".memmix_sessions WHERE id = $1`, [sessionId]);
    if (sRes.rows.length === 0) return null;
    const r = sRes.rows[0];
    const mRes = await pool.query(
      `SELECT * FROM "${schema}".memmix_messages WHERE session_id = $1 ORDER BY sequence_index ASC`,
      [sessionId]
    );

    const session: NormalizedSession = {
      id: r.id,
      externalId: r.external_id,
      provider: r.provider,
      deviceId: r.device_id,
      accountLabel: r.account_label,
      title: r.title,
      projectPath: r.project_path ?? undefined,
      gitBranch: r.git_branch ?? undefined,
      modelPrimary: r.model_primary ?? undefined,
      messageCount: r.message_count,
      totalInputTokens: r.total_input_tokens,
      totalOutputTokens: r.total_output_tokens,
      totalCacheReadTokens: r.total_cache_read_tokens,
      startedAt: new Date(r.started_at).toISOString(),
      lastMessageAt: new Date(r.last_message_at).toISOString(),
      sourceFile: r.source_file,
      contentHash: r.content_hash,
      artifacts: r.artifacts ?? undefined,
    };

    const messages: NormalizedMessage[] = mRes.rows.map((m) => ({
      id: m.id,
      sessionId: m.session_id,
      sequenceIndex: m.sequence_index,
      parentId: m.parent_id ?? undefined,
      role: m.role,
      content: m.content,
      thinking: m.thinking ?? undefined,
      model: m.model ?? undefined,
      inputTokens: m.input_tokens ?? undefined,
      outputTokens: m.output_tokens ?? undefined,
      cacheReadTokens: m.cache_read_tokens ?? undefined,
      toolCalls: m.tool_calls ?? undefined,
      createdAt: new Date(m.created_at).toISOString(),
    }));

    return { session, messages };
  } finally {
    await pool.end();
  }
}
