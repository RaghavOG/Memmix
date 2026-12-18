import { ensureMemmixDirs, getFtsDbPath } from '../config.js';
import type { ProviderId, SessionBundle } from '../types.js';

export interface FtsSearchMatch {
  sessionId: string;
  externalId: string;
  provider: ProviderId;
  title: string;
  projectPath?: string;
  messageId: string;
  role: string;
  createdAt: string;
  snippet: string;
}

export interface FtsSearchOutput {
  engine: 'sqlite-fts5' | 'memory';
  elapsedMs: number;
  matches: FtsSearchMatch[];
}

function buildSafeFtsQuery(query: string): string {
  const tokens = query
    .trim()
    .split(/\s+/)
    .map((t) => t.replace(/"/g, '').trim())
    .filter((t) => t.length > 0);
  if (tokens.length === 0) return '';
  return tokens.map((t) => `"${t}"*`).join(' ');
}

interface SqliteStatementLike {
  run(...params: unknown[]): unknown;
  get(...params: unknown[]): Record<string, unknown> | undefined;
  all(...params: unknown[]): Array<Record<string, unknown>>;
}

interface SqliteDbLike {
  exec(sql: string): void;
  prepare(sql: string): SqliteStatementLike;
  close(): void;
}

export class FtsSearchEngine {
  private db: SqliteDbLike | null = null;
  private initialized = false;
  private sqliteAvailable = false;

  private async ensureInit(): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;
    try {
      await ensureMemmixDirs();
      const modName = 'node:sqlite';
      const sqliteMod = (await import(modName)) as {
        DatabaseSync?: new (path: string) => SqliteDbLike;
      };
      if (typeof sqliteMod.DatabaseSync === 'function') {
        const db = new sqliteMod.DatabaseSync(getFtsDbPath());
        db.exec(`
          PRAGMA journal_mode = WAL;
          CREATE TABLE IF NOT EXISTS memmix_indexed_sessions (
            session_id TEXT PRIMARY KEY,
            content_hash TEXT NOT NULL
          );
          CREATE VIRTUAL TABLE IF NOT EXISTS memmix_fts USING fts5(
            session_id UNINDEXED,
            external_id UNINDEXED,
            provider UNINDEXED,
            title,
            project_path UNINDEXED,
            message_id UNINDEXED,
            role UNINDEXED,
            created_at UNINDEXED,
            content,
            tokenize='unicode61'
          );
        `);
        this.db = db;
        this.sqliteAvailable = true;
      }
    } catch {
      this.db = null;
      this.sqliteAvailable = false;
    }
  }

  async indexBundles(bundles: SessionBundle[]): Promise<void> {
    await this.ensureInit();
    if (!this.db || !this.sqliteAvailable) return;

    const existingRows = this.db
      .prepare('SELECT session_id, content_hash FROM memmix_indexed_sessions')
      .all();
    const existingMap = new Map<string, string>();
    for (const row of existingRows) {
      existingMap.set(String(row.session_id), String(row.content_hash));
    }

    const delFts = this.db.prepare('DELETE FROM memmix_fts WHERE session_id = ?');
    const delMeta = this.db.prepare('DELETE FROM memmix_indexed_sessions WHERE session_id = ?');
    const insMeta = this.db.prepare(
      'INSERT OR REPLACE INTO memmix_indexed_sessions (session_id, content_hash) VALUES (?, ?)'
    );
    const insFts = this.db.prepare(
      'INSERT INTO memmix_fts (session_id, external_id, provider, title, project_path, message_id, role, created_at, content) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );

    const activeIds = new Set<string>();
    const pending: SessionBundle[] = [];
    for (const b of bundles) {
      activeIds.add(b.session.id);
      if (existingMap.get(b.session.id) !== b.session.contentHash) {
        pending.push(b);
      }
    }

    const staleIds = Array.from(existingMap.keys()).filter((id) => !activeIds.has(id));
    if (pending.length === 0 && staleIds.length === 0) return;

    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const stale of staleIds) {
        delFts.run(stale);
        delMeta.run(stale);
      }
      for (const b of pending) {
        const s = b.session;
        delFts.run(s.id);
        for (const m of b.messages) {
          const textParts = [m.content || ''];
          if (m.toolCalls && m.toolCalls.length > 0) {
            for (const tc of m.toolCalls) {
              textParts.push(`${tc.name} ${tc.output || ''}`);
            }
          }
          const combined = textParts.join('\n').trim();
          if (!combined) continue;
          insFts.run(
            s.id,
            s.externalId,
            s.provider,
            s.title,
            s.projectPath || '',
            m.id,
            m.role,
            m.createdAt,
            combined
          );
        }
        insMeta.run(s.id, s.contentHash);
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  async search(query: string, limit = 60): Promise<FtsSearchOutput | null> {
    await this.ensureInit();
    if (!this.db || !this.sqliteAvailable) return null;

    const ftsQuery = buildSafeFtsQuery(query);
    if (!ftsQuery) {
      return { engine: 'sqlite-fts5', elapsedMs: 0, matches: [] };
    }

    const t0 = performance.now();
    try {
      const rows = this.db
        .prepare(
          `SELECT
            session_id,
            external_id,
            provider,
            title,
            project_path,
            message_id,
            role,
            created_at,
            snippet(memmix_fts, 8, '', '', '...', 26) AS snip
          FROM memmix_fts
          WHERE memmix_fts MATCH ?
          ORDER BY bm25(memmix_fts)
          LIMIT ?`
        )
        .all(ftsQuery, limit);

      const matches: FtsSearchMatch[] = rows.map((r) => ({
        sessionId: String(r.session_id),
        externalId: String(r.external_id),
        provider: String(r.provider) as ProviderId,
        title: String(r.title),
        projectPath: r.project_path ? String(r.project_path) : undefined,
        messageId: String(r.message_id),
        role: String(r.role),
        createdAt: String(r.created_at),
        snippet: String(r.snip || ''),
      }));

      return {
        engine: 'sqlite-fts5',
        elapsedMs: Number((performance.now() - t0).toFixed(2)),
        matches,
      };
    } catch {
      return null;
    }
  }

  close(): void {
    if (this.db) {
      try {
        this.db.close();
      } catch {
        // ignore close error
      }
      this.db = null;
      this.initialized = false;
    }
  }
}
