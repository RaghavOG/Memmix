import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { getMemmixHome } from '../config.js';
import { redactSecrets } from '../redact.js';

export const DOC_KINDS = ['conversation', 'project', 'code', 'note', 'github', 'memory'] as const;
export type DocKind = (typeof DOC_KINDS)[number];

export const MEMORY_KINDS = ['decision', 'fix', 'rejected', 'todo', 'preference', 'fact'] as const;
export type MemoryKind = (typeof MEMORY_KINDS)[number];
export type MemoryStatus = 'pending' | 'approved' | 'rejected';

export interface Chunk {
  locator: string;
  text: string;
}

export interface DocInput {
  id: string;
  kind: DocKind;
  /** Which indexer owns the document, e.g. `conversations` or `folder:/path`. */
  source: string;
  project?: string;
  title: string;
  uri?: string;
  /** Local-only: never leaves this machine. */
  isPrivate: boolean;
  device: string;
  /** Cheap change marker (mtime/size) so unchanged files are not parsed again. */
  stamp?: string;
  updatedAt: string;
  meta?: Record<string, unknown>;
  chunks: Chunk[];
}

export type DocRecord = Omit<DocInput, 'chunks' | 'stamp'> & { hash: string };

export interface SearchHit {
  id: string;
  kind: DocKind;
  project?: string;
  title: string;
  uri?: string;
  locator: string;
  snippet: string;
  updatedAt: string;
}

export interface Memory {
  id: string;
  kind: MemoryKind;
  text: string;
  project?: string;
  status: MemoryStatus;
  /** Who proposed it: an agent over MCP, the automatic extractor, or the user. */
  origin: 'agent' | 'auto' | 'user';
  evidence?: string;
  isPrivate: boolean;
  createdAt: string;
  decidedAt?: string;
}

export interface ProjectSummary {
  project: string;
  counts: Partial<Record<DocKind, number>>;
  updatedAt: string;
  isPrivate: boolean;
}

type Row = Record<string, unknown>;

interface Statement {
  run(...params: unknown[]): { changes: number | bigint };
  get(...params: unknown[]): Row | undefined;
  all(...params: unknown[]): Row[];
}

interface Database {
  exec(sql: string): void;
  prepare(sql: string): Statement;
  close(): void;
}

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA busy_timeout = 8000;
CREATE TABLE IF NOT EXISTS docs (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, source TEXT NOT NULL, project TEXT, title TEXT NOT NULL,
  uri TEXT, is_private INTEGER NOT NULL, device TEXT NOT NULL, stamp TEXT, hash TEXT NOT NULL,
  updated_at TEXT NOT NULL, meta TEXT
);
CREATE INDEX IF NOT EXISTS docs_source ON docs(source, device);
CREATE INDEX IF NOT EXISTS docs_project ON docs(project);
CREATE TABLE IF NOT EXISTS chunk_rows (
  rid INTEGER PRIMARY KEY, doc_id TEXT NOT NULL, locator TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS chunk_rows_doc ON chunk_rows(doc_id);
CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(title, body, content='chunk_rows', content_rowid='rid');
CREATE TRIGGER IF NOT EXISTS chunk_rows_ai AFTER INSERT ON chunk_rows BEGIN
  INSERT INTO chunks_fts(rowid, title, body) VALUES (new.rid, new.title, new.body);
END;
CREATE TRIGGER IF NOT EXISTS chunk_rows_ad AFTER DELETE ON chunk_rows BEGIN
  INSERT INTO chunks_fts(chunks_fts, rowid, title, body) VALUES ('delete', old.rid, old.title, old.body);
END;
CREATE TABLE IF NOT EXISTS memories (
  id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL UNIQUE, kind TEXT NOT NULL, text TEXT NOT NULL,
  project TEXT, status TEXT NOT NULL, origin TEXT NOT NULL, evidence TEXT, is_private INTEGER NOT NULL,
  created_at TEXT NOT NULL, decided_at TEXT
);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`;

const STOPWORDS = new Set(
  'a an and are as at be been but by can did do does for from had has have how i in is it its me my of on or our so that the their then there these this to was we were what when where which who why will with you your'.split(
    ' '
  )
);

export function getKnowledgeDbPath(): string {
  return path.join(getMemmixHome(), 'knowledge.db');
}

const sha = (text: string): string => crypto.createHash('sha256').update(text, 'utf8').digest('hex');

function toDoc(r: Row): DocRecord {
  return {
    id: String(r.id),
    kind: String(r.kind) as DocKind,
    source: String(r.source),
    project: r.project ? String(r.project) : undefined,
    title: String(r.title),
    uri: r.uri ? String(r.uri) : undefined,
    isPrivate: Boolean(r.is_private),
    device: String(r.device),
    hash: String(r.hash),
    updatedAt: String(r.updated_at),
    meta: r.meta ? (JSON.parse(String(r.meta)) as Record<string, unknown>) : undefined,
  };
}

function toMemory(r: Row): Memory {
  return {
    id: String(r.id),
    kind: String(r.kind) as MemoryKind,
    text: String(r.text),
    project: r.project ? String(r.project) : undefined,
    status: String(r.status) as MemoryStatus,
    origin: String(r.origin) as Memory['origin'],
    evidence: r.evidence ? String(r.evidence) : undefined,
    isPrivate: Boolean(r.is_private),
    createdAt: String(r.created_at),
    decidedAt: r.decided_at ? String(r.decided_at) : undefined,
  };
}

/** Prefix-matching terms. Returns [] when the query holds nothing searchable. */
function terms(query: string): string[] {
  return (query.match(/[\p{L}\p{N}_]+/gu) || []).slice(0, 16);
}

export class KnowledgeStore {
  private constructor(private readonly db: Database) {}

  static async open(dbPath: string = getKnowledgeDbPath()): Promise<KnowledgeStore> {
    await fs.mkdir(path.dirname(dbPath), { recursive: true, mode: 0o700 });
    const modName = 'node:sqlite';
    let DatabaseSync: new (p: string) => Database;
    try {
      ({ DatabaseSync } = (await import(modName)) as { DatabaseSync: new (p: string) => Database });
    } catch {
      throw new Error(`Memmix knowledge features need Node.js 22.13 or newer (found ${process.version}).`);
    }
    const db = new DatabaseSync(dbPath);
    db.exec(SCHEMA);
    await fs.chmod(dbPath, 0o600).catch(() => undefined);
    return new KnowledgeStore(db);
  }

  close(): void {
    this.db.close();
  }

  private transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const out = fn();
      this.db.exec('COMMIT');
      return out;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  stampOf(id: string): string | undefined {
    const row = this.db.prepare('SELECT stamp FROM docs WHERE id = ?').get(id);
    return row?.stamp ? String(row.stamp) : undefined;
  }

  /** Insert or replace a document. Returns false when nothing changed. */
  upsertDoc(doc: DocInput): boolean {
    const chunks = doc.chunks.filter((c) => c.text.trim());
    const hash = sha(
      JSON.stringify([doc.kind, doc.source, doc.project, doc.title, doc.uri, doc.isPrivate, doc.meta, chunks])
    );
    const existing = this.db.prepare('SELECT hash, device FROM docs WHERE id = ?').get(doc.id);
    if (existing && existing.hash === hash && existing.device === doc.device) {
      this.db.prepare('UPDATE docs SET stamp = ? WHERE id = ?').run(doc.stamp ?? null, doc.id);
      return false;
    }
    this.transaction(() => {
      this.db.prepare('DELETE FROM chunk_rows WHERE doc_id = ?').run(doc.id);
      this.db
        .prepare(
          `INSERT OR REPLACE INTO docs (id, kind, source, project, title, uri, is_private, device, stamp, hash, updated_at, meta)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          doc.id,
          doc.kind,
          doc.source,
          doc.project ?? null,
          doc.title,
          doc.uri ?? null,
          doc.isPrivate ? 1 : 0,
          doc.device,
          doc.stamp ?? null,
          hash,
          doc.updatedAt,
          doc.meta ? JSON.stringify(doc.meta) : null
        );
      const insert = this.db.prepare('INSERT INTO chunk_rows (doc_id, locator, title, body) VALUES (?, ?, ?, ?)');
      for (const c of chunks) insert.run(doc.id, c.locator, doc.title, c.text);
    });
    return true;
  }

  deleteDoc(id: string): void {
    this.transaction(() => {
      this.db.prepare('DELETE FROM chunk_rows WHERE doc_id = ?').run(id);
      this.db.prepare('DELETE FROM docs WHERE id = ?').run(id);
    });
  }

  /** Drop documents an indexer no longer sees. Call only after a complete scan of that source. */
  deleteMissing(source: string, device: string, seen: Set<string>): number {
    const rows = this.db.prepare('SELECT id FROM docs WHERE source = ? AND device = ?').all(source, device);
    let removed = 0;
    for (const r of rows) {
      if (seen.has(String(r.id))) continue;
      this.deleteDoc(String(r.id));
      removed++;
    }
    return removed;
  }

  sources(device: string): string[] {
    return this.db
      .prepare("SELECT DISTINCT source FROM docs WHERE device = ? AND source <> 'memory'")
      .all(device)
      .map((r) => String(r.source));
  }

  getDoc(id: string): { doc: DocRecord; chunks: Chunk[] } | null {
    const row = this.db.prepare('SELECT * FROM docs WHERE id = ?').get(id);
    if (!row) return null;
    const chunks = this.db
      .prepare('SELECT locator, body FROM chunk_rows WHERE doc_id = ? ORDER BY rid')
      .all(id)
      .map((c) => ({ locator: String(c.locator), text: String(c.body) }));
    return { doc: toDoc(row), chunks };
  }

  listDocs(filter: { kind?: DocKind; project?: string; limit?: number; sinceIso?: string } = {}): DocRecord[] {
    const where: string[] = [];
    const params: unknown[] = [];
    if (filter.kind) {
      where.push('kind = ?');
      params.push(filter.kind);
    }
    if (filter.project) {
      where.push('project = ?');
      params.push(filter.project);
    }
    if (filter.sinceIso) {
      where.push('updated_at >= ?');
      params.push(filter.sinceIso);
    }
    const sql = `SELECT * FROM docs ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY updated_at DESC LIMIT ?`;
    return this.db
      .prepare(sql)
      .all(...params, filter.limit ?? 100_000)
      .map(toDoc);
  }

  search(query: string, opts: { kind?: DocKind; project?: string; limit?: number } = {}): SearchHit[] {
    const words = terms(query);
    if (!words.length) return [];
    const limit = Math.min(Math.max(opts.limit ?? 10, 1), 50);
    const where = ['chunks_fts MATCH ?'];
    const params: unknown[] = [];
    if (opts.kind) {
      where.push('d.kind = ?');
      params.push(opts.kind);
    }
    if (opts.project) {
      where.push('d.project = ?');
      params.push(opts.project);
    }
    const stmt = this.db.prepare(
      `SELECT d.id, d.kind, d.project, d.title, d.uri, d.updated_at, c.locator,
              snippet(chunks_fts, 1, '', '', ' … ', 40) AS snip
       FROM chunks_fts
       JOIN chunk_rows c ON c.rid = chunks_fts.rowid
       JOIN docs d ON d.id = c.doc_id
       WHERE ${where.join(' AND ')}
       ORDER BY bm25(chunks_fts, 4.0, 1.0)
       LIMIT ?`
    );
    const run = (match: string) => stmt.all(match, ...params, limit * 6);

    let rows = run(words.map((w) => `"${w}"*`).join(' '));
    // Agents ask in sentences, so fall back to any of the meaningful words.
    if (!rows.length) {
      const meaningful = words.filter((w) => w.length > 1 && !STOPWORDS.has(w.toLowerCase()));
      if (meaningful.length) rows = run(meaningful.map((w) => `"${w}"*`).join(' OR '));
    }

    const perDoc = new Map<string, number>();
    const hits: SearchHit[] = [];
    for (const r of rows) {
      const id = String(r.id);
      const used = perDoc.get(id) ?? 0;
      if (used >= 2) continue;
      perDoc.set(id, used + 1);
      hits.push({
        id,
        kind: String(r.kind) as DocKind,
        project: r.project ? String(r.project) : undefined,
        title: String(r.title),
        uri: r.uri ? String(r.uri) : undefined,
        locator: String(r.locator),
        snippet: String(r.snip || ''),
        updatedAt: String(r.updated_at),
      });
      if (hits.length >= limit) break;
    }
    return hits;
  }

  projects(): ProjectSummary[] {
    const rows = this.db
      .prepare(
        `SELECT project, kind, COUNT(*) AS n, MAX(updated_at) AS updated, MAX(is_private) AS private
         FROM docs WHERE project IS NOT NULL GROUP BY project, kind`
      )
      .all();
    const out = new Map<string, ProjectSummary>();
    for (const r of rows) {
      const project = String(r.project);
      const p = out.get(project) ?? { project, counts: {}, updatedAt: '', isPrivate: false };
      p.counts[String(r.kind) as DocKind] = Number(r.n);
      if (String(r.updated) > p.updatedAt) p.updatedAt = String(r.updated);
      p.isPrivate = p.isPrivate || Boolean(r.private);
      out.set(project, p);
    }
    return [...out.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  /** Accept `repo`, `owner/repo` or a unique fragment and return the stored project key. */
  resolveProject(name: string): string | undefined {
    const wanted = name.trim().toLowerCase();
    if (!wanted) return undefined;
    const keys = this.projects().map((p) => p.project);
    if (keys.includes(wanted)) return wanted;
    const bySuffix = keys.filter((k) => k.split('/').pop() === wanted);
    if (bySuffix.length) return bySuffix[0];
    const partial = keys.filter((k) => k.includes(wanted));
    return partial.length === 1 ? partial[0] : undefined;
  }

  counts(): Partial<Record<DocKind, number>> {
    const out: Partial<Record<DocKind, number>> = {};
    for (const r of this.db.prepare('SELECT kind, COUNT(*) AS n FROM docs GROUP BY kind').all()) {
      out[String(r.kind) as DocKind] = Number(r.n);
    }
    return out;
  }

  // -- memories ---------------------------------------------------------------

  getMemory(id: string): Memory | null {
    const row = this.db.prepare('SELECT * FROM memories WHERE id = ?').get(id);
    return row ? toMemory(row) : null;
  }

  memories(filter: { status?: MemoryStatus; project?: string; limit?: number } = {}): Memory[] {
    const where: string[] = [];
    const params: unknown[] = [];
    if (filter.status) {
      where.push('status = ?');
      params.push(filter.status);
    }
    if (filter.project) {
      where.push('(project = ? OR project IS NULL)');
      params.push(filter.project);
    }
    const sql = `SELECT * FROM memories ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC, rowid DESC LIMIT ?`;
    return this.db
      .prepare(sql)
      .all(...params, filter.limit ?? 100_000)
      .map(toMemory);
  }

  /** New memories are always pending: only the user can approve one. */
  propose(input: {
    kind: MemoryKind;
    text: string;
    project?: string;
    origin: Memory['origin'];
    evidence?: string;
    isPrivate?: boolean;
  }): { memory: Memory; duplicate: boolean } {
    const text = redactSecrets(input.text).replace(/\s+/g, ' ').trim().slice(0, 1000);
    if (!text) throw new Error('A memory needs some text.');
    if (!MEMORY_KINDS.includes(input.kind)) throw new Error(`Unknown memory kind "${input.kind}".`);
    const fingerprint = sha(`${input.project ?? ''}\n${text.toLowerCase()}`);
    const found = this.db.prepare('SELECT * FROM memories WHERE fingerprint = ?').get(fingerprint);
    if (found) {
      // Seen again from a local-only source: keep it on this machine from now on.
      if (input.isPrivate) this.db.prepare('UPDATE memories SET is_private = 1 WHERE fingerprint = ?').run(fingerprint);
      return { memory: toMemory(found), duplicate: true };
    }
    const id = `mem_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    this.db
      .prepare(
        `INSERT INTO memories (id, fingerprint, kind, text, project, status, origin, evidence, is_private, created_at)
         VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?)`
      )
      .run(
        id,
        fingerprint,
        input.kind,
        text,
        input.project ?? null,
        input.origin,
        input.evidence ?? null,
        input.isPrivate ? 1 : 0,
        new Date().toISOString()
      );
    return { memory: this.getMemory(id)!, duplicate: false };
  }

  decide(id: string, status: 'approved' | 'rejected', device: string): Memory {
    const memory = this.getMemory(id);
    if (!memory) throw new Error(`No memory with id ${id}.`);
    this.db
      .prepare('UPDATE memories SET status = ?, decided_at = ? WHERE id = ?')
      .run(status, new Date().toISOString(), id);
    const updated = this.getMemory(id)!;
    this.indexMemory(updated, device);
    return updated;
  }

  /** Accept a memory already decided on another of the user's machines. */
  importMemory(m: Memory, device: string): void {
    const fingerprint = sha(`${m.project ?? ''}\n${m.text.toLowerCase()}`);
    // A later decision made here (say, "forget" on the server) wins over an older one pushed again.
    const clash = this.db.prepare('SELECT * FROM memories WHERE id = ? OR fingerprint = ?').all(m.id, fingerprint);
    if (clash.map(toMemory).some((c) => (c.decidedAt ?? '') > (m.decidedAt ?? ''))) return;
    for (const c of clash) if (String(c.id) !== m.id) this.deleteMemory(String(c.id));
    this.db
      .prepare(
        `INSERT OR REPLACE INTO memories (id, fingerprint, kind, text, project, status, origin, evidence, is_private, created_at, decided_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
      )
      .run(
        m.id,
        fingerprint,
        m.kind,
        m.text,
        m.project ?? null,
        m.status,
        m.origin,
        m.evidence ?? null,
        m.createdAt,
        m.decidedAt ?? null
      );
    this.indexMemory({ ...m, isPrivate: false }, device);
  }

  deleteMemory(id: string): void {
    this.db.prepare('DELETE FROM memories WHERE id = ?').run(id);
    this.deleteDoc(`memory:${id}`);
  }

  /** Only approved memories are searchable. */
  private indexMemory(m: Memory, device: string): void {
    const docId = `memory:${m.id}`;
    if (m.status !== 'approved') {
      this.deleteDoc(docId);
      return;
    }
    this.upsertDoc({
      id: docId,
      kind: 'memory',
      source: 'memory',
      project: m.project,
      title: `${m.kind}: ${m.text.slice(0, 80)}`,
      isPrivate: m.isPrivate,
      device,
      updatedAt: m.decidedAt ?? m.createdAt,
      chunks: [{ locator: m.kind, text: m.text }],
    });
  }

  // -- meta -------------------------------------------------------------------

  getMeta(key: string): string | undefined {
    const row = this.db.prepare('SELECT value FROM meta WHERE key = ?').get(key);
    return row ? String(row.value) : undefined;
  }

  setMeta(key: string, value: string): void {
    this.db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(key, value);
  }
}
