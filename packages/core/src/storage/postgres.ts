import { Pool } from 'pg';
import type { NormalizedMessage, NormalizedSession, StorageAdapter, SyncState } from '../types.js';

export interface PostgresStorageOptions {
  uri: string;
  schema?: string;
}

export class PostgresStorageAdapter implements StorageAdapter {
  readonly name = 'postgres';
  private pool: Pool | null = null;
  private readonly schema: string;

  constructor(private readonly options: PostgresStorageOptions) {
    this.schema = (options.schema || 'public').replace(/[^a-z0-9_]/gi, '');
  }

  async connect(): Promise<void> {
    this.pool = new Pool({
      connectionString: this.options.uri,
      connectionTimeoutMillis: 10_000,
    });
    const client = await this.pool.connect();
    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS "${this.schema}".memmix_sessions (
          id TEXT PRIMARY KEY,
          external_id TEXT NOT NULL,
          provider TEXT NOT NULL,
          device_id TEXT NOT NULL,
          account_label TEXT NOT NULL,
          title TEXT NOT NULL,
          project_path TEXT,
          git_branch TEXT,
          model_primary TEXT,
          message_count INTEGER NOT NULL DEFAULT 0,
          total_input_tokens INTEGER NOT NULL DEFAULT 0,
          total_output_tokens INTEGER NOT NULL DEFAULT 0,
          total_cache_read_tokens INTEGER NOT NULL DEFAULT 0,
          started_at TIMESTAMPTZ NOT NULL,
          last_message_at TIMESTAMPTZ NOT NULL,
          source_file TEXT NOT NULL,
          content_hash TEXT NOT NULL,
          artifacts JSONB,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS "${this.schema}".memmix_messages (
          id TEXT PRIMARY KEY,
          session_id TEXT NOT NULL REFERENCES "${this.schema}".memmix_sessions(id) ON DELETE CASCADE,
          sequence_index INTEGER NOT NULL,
          parent_id TEXT,
          role TEXT NOT NULL,
          content TEXT NOT NULL,
          thinking TEXT,
          model TEXT,
          input_tokens INTEGER,
          output_tokens INTEGER,
          cache_read_tokens INTEGER,
          tool_calls JSONB,
          created_at TIMESTAMPTZ NOT NULL,
          UNIQUE (session_id, sequence_index)
        );

        CREATE INDEX IF NOT EXISTS idx_memmix_sessions_provider_last
          ON "${this.schema}".memmix_sessions (provider, device_id, last_message_at DESC);
        CREATE INDEX IF NOT EXISTS idx_memmix_sessions_fts
          ON "${this.schema}".memmix_sessions USING GIN (to_tsvector('english', coalesce(title, '') || ' ' || coalesce(project_path, '')));
        CREATE INDEX IF NOT EXISTS idx_memmix_messages_fts
          ON "${this.schema}".memmix_messages USING GIN (to_tsvector('english', coalesce(content, '')));
      `);
    } finally {
      client.release();
    }
  }

  async upsertSession(session: NormalizedSession): Promise<void> {
    if (!this.pool) throw new Error('PostgresStorageAdapter not connected');
    await this.pool.query(
      `
      INSERT INTO "${this.schema}".memmix_sessions (
        id, external_id, provider, device_id, account_label, title, project_path, git_branch,
        model_primary, message_count, total_input_tokens, total_output_tokens, total_cache_read_tokens,
        started_at, last_message_at, source_file, content_hash, artifacts, updated_at
      ) VALUES (
        $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,NOW()
      )
      ON CONFLICT (id) DO UPDATE SET
        account_label = EXCLUDED.account_label,
        title = EXCLUDED.title,
        project_path = EXCLUDED.project_path,
        git_branch = EXCLUDED.git_branch,
        model_primary = EXCLUDED.model_primary,
        message_count = EXCLUDED.message_count,
        total_input_tokens = EXCLUDED.total_input_tokens,
        total_output_tokens = EXCLUDED.total_output_tokens,
        total_cache_read_tokens = EXCLUDED.total_cache_read_tokens,
        last_message_at = EXCLUDED.last_message_at,
        content_hash = EXCLUDED.content_hash,
        artifacts = EXCLUDED.artifacts,
        updated_at = NOW();
      `,
      [
        session.id,
        session.externalId,
        session.provider,
        session.deviceId,
        session.accountLabel,
        session.title,
        session.projectPath ?? null,
        session.gitBranch ?? null,
        session.modelPrimary ?? null,
        session.messageCount,
        session.totalInputTokens,
        session.totalOutputTokens,
        session.totalCacheReadTokens,
        session.startedAt,
        session.lastMessageAt,
        session.sourceFile,
        session.contentHash,
        session.artifacts ? JSON.stringify(session.artifacts) : null,
      ]
    );
  }

  async upsertMessages(sessionId: string, messages: NormalizedMessage[]): Promise<void> {
    if (!this.pool) throw new Error('PostgresStorageAdapter not connected');
    if (messages.length === 0) return;

    const client = await this.pool.connect();
    let releaseErr: Error | undefined;
    try {
      await client.query('BEGIN');
      // Replace the session's messages wholesale so re-numbered messages can never collide on
      // (session_id, sequence_index), and upsert on id so rows moved between sessions stay unique.
      await client.query(`DELETE FROM "${this.schema}".memmix_messages WHERE session_id = $1`, [sessionId]);
      for (const msg of messages) {
        await client.query(
          `
          INSERT INTO "${this.schema}".memmix_messages (
            id, session_id, sequence_index, parent_id, role, content, thinking, model,
            input_tokens, output_tokens, cache_read_tokens, tool_calls, created_at
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
          ON CONFLICT (id) DO UPDATE SET
            session_id = EXCLUDED.session_id,
            sequence_index = EXCLUDED.sequence_index,
            parent_id = EXCLUDED.parent_id,
            role = EXCLUDED.role,
            content = EXCLUDED.content,
            thinking = EXCLUDED.thinking,
            model = EXCLUDED.model,
            input_tokens = EXCLUDED.input_tokens,
            output_tokens = EXCLUDED.output_tokens,
            cache_read_tokens = EXCLUDED.cache_read_tokens,
            tool_calls = EXCLUDED.tool_calls,
            created_at = EXCLUDED.created_at;
          `,
          [
            msg.id,
            sessionId,
            msg.sequenceIndex,
            msg.parentId ?? null,
            msg.role,
            msg.content,
            msg.thinking ?? null,
            msg.model ?? null,
            msg.inputTokens ?? null,
            msg.outputTokens ?? null,
            msg.cacheReadTokens ?? null,
            msg.toolCalls ? JSON.stringify(msg.toolCalls) : null,
            msg.createdAt,
          ]
        );
      }
      await client.query('COMMIT');
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackErr) {
        // Connection is unusable: tell the pool to discard it instead of reusing it.
        releaseErr = rollbackErr instanceof Error ? rollbackErr : new Error(String(rollbackErr));
      }
      throw err;
    } finally {
      client.release(releaseErr);
    }
  }

  async getLastSyncState(): Promise<Partial<SyncState>> {
    return {};
  }

  async close(): Promise<void> {
    if (this.pool) {
      await this.pool.end();
      this.pool = null;
    }
  }
}
