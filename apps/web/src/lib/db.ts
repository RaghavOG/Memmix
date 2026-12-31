import { Pool } from 'pg';

const globalForDb = globalThis as typeof globalThis & {
  __memmixPool?: Pool;
  __memmixSchemaReady?: Promise<void>;
};

export function isPlatformDbConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL || process.env.POSTGRES_URL);
}

export function getPool(): Pool {
  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (!url) {
    throw new Error('DATABASE_URL is required for user accounts, saved connectors, and the admin dashboard.');
  }
  if (!globalForDb.__memmixPool) {
    globalForDb.__memmixPool = new Pool({
      connectionString: url,
      max: 10,
      connectionTimeoutMillis: 10_000,
    });
  }
  return globalForDb.__memmixPool;
}

export async function ensurePlatformSchema(): Promise<void> {
  if (!globalForDb.__memmixSchemaReady) {
    globalForDb.__memmixSchemaReady = (async () => {
      const pool = getPool();
      await pool.query(`
        CREATE TABLE IF NOT EXISTS platform_users (
          id TEXT PRIMARY KEY,
          email TEXT UNIQUE,
          name TEXT,
          password_hash TEXT,
          github_id TEXT UNIQUE,
          github_login TEXT,
          role TEXT NOT NULL DEFAULT 'user',
          is_disabled BOOLEAN NOT NULL DEFAULT FALSE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          last_login_at TIMESTAMPTZ
        );

        CREATE TABLE IF NOT EXISTS platform_sessions (
          token_hash TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
          expires_at TIMESTAMPTZ NOT NULL,
          user_agent TEXT,
          ip_address TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE INDEX IF NOT EXISTS idx_platform_sessions_user ON platform_sessions(user_id);
        CREATE INDEX IF NOT EXISTS idx_platform_sessions_expires ON platform_sessions(expires_at);

        CREATE TABLE IF NOT EXISTS platform_connections (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
          mode TEXT NOT NULL,
          label TEXT NOT NULL,
          masked_target TEXT NOT NULL,
          encrypted_payload TEXT NOT NULL,
          iv TEXT NOT NULL,
          auth_tag TEXT NOT NULL,
          key_salt TEXT NOT NULL,
          key_version INTEGER NOT NULL DEFAULT 1,
          is_active BOOLEAN NOT NULL DEFAULT TRUE,
          last_verified_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE INDEX IF NOT EXISTS idx_platform_connections_user ON platform_connections(user_id);

        CREATE TABLE IF NOT EXISTS platform_audit_logs (
          id TEXT PRIMARY KEY,
          user_id TEXT REFERENCES platform_users(id) ON DELETE SET NULL,
          action TEXT NOT NULL,
          metadata JSONB,
          ip_address TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE INDEX IF NOT EXISTS idx_platform_audit_created ON platform_audit_logs(created_at DESC);

        CREATE TABLE IF NOT EXISTS platform_github_installations (
          installation_id BIGINT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
          account_login TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE INDEX IF NOT EXISTS idx_platform_gh_install_user ON platform_github_installations(user_id);

        -- Set only after the user proved ownership. Older rows stay NULL and are ignored.
        ALTER TABLE platform_github_installations ADD COLUMN IF NOT EXISTS verified_at TIMESTAMPTZ;
      `);
    })().catch((err) => {
      globalForDb.__memmixSchemaReady = undefined;
      throw err;
    });
  }
  await globalForDb.__memmixSchemaReady;
}
