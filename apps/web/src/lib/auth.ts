import crypto from 'node:crypto';
import { cookies } from 'next/headers';
import { sha256Hex } from './crypto';
import { ensurePlatformSchema, getPool, isPlatformDbConfigured } from './db';

export const SESSION_COOKIE = 'memmix_session';
const SESSION_TTL_DAYS = 14;

export interface AuthUser {
  id: string;
  email: string | null;
  name: string | null;
  githubLogin: string | null;
  role: 'user' | 'admin';
  createdAt: string;
  lastLoginAt: string | null;
}

export function isConfiguredAdmin(email: string | null, githubLogin: string | null): boolean {
  const adminEmails = (process.env.MEMMIX_ADMIN_EMAILS || '04raghavsingla28@gmail.com')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const adminGithubs = (process.env.MEMMIX_ADMIN_GITHUB || 'RaghavOG')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  if (email && adminEmails.includes(email.toLowerCase())) return true;
  if (githubLogin && adminGithubs.includes(githubLogin.toLowerCase())) return true;
  return false;
}

export async function recordAuditLog(
  userId: string | null,
  action: string,
  metadata?: Record<string, unknown>,
  ipAddress?: string | null
): Promise<void> {
  if (!isPlatformDbConfigured()) return;
  await ensurePlatformSchema();
  const pool = getPool();
  await pool.query(
    `INSERT INTO platform_audit_logs (id, user_id, action, metadata, ip_address) VALUES ($1, $2, $3, $4, $5)`,
    [crypto.randomUUID(), userId, action, metadata ? JSON.stringify(metadata) : null, ipAddress ?? null]
  );
}

export async function createSessionForUser(
  userId: string,
  meta?: { userAgent?: string | null; ipAddress?: string | null }
): Promise<{ rawToken: string; expiresAt: Date }> {
  await ensurePlatformSchema();
  const pool = getPool();
  const rawToken = crypto.randomBytes(32).toString('base64url');
  const tokenHash = sha256Hex(rawToken);
  const expiresAt = new Date(Date.now() + SESSION_TTL_DAYS * 24 * 60 * 60 * 1000);

  await pool.query(
    `INSERT INTO platform_sessions (token_hash, user_id, expires_at, user_agent, ip_address) VALUES ($1, $2, $3, $4, $5)`,
    [tokenHash, userId, expiresAt.toISOString(), meta?.userAgent ?? null, meta?.ipAddress ?? null]
  );
  await pool.query(`UPDATE platform_users SET last_login_at = NOW() WHERE id = $1`, [userId]);

  return { rawToken, expiresAt };
}

export async function getCurrentUser(): Promise<AuthUser | null> {
  if (!isPlatformDbConfigured()) return null;
  const jar = await cookies();
  const rawToken = jar.get(SESSION_COOKIE)?.value;
  if (!rawToken) return null;

  await ensurePlatformSchema();
  const pool = getPool();
  const tokenHash = sha256Hex(rawToken);

  const { rows } = await pool.query(
    `SELECT u.id, u.email, u.name, u.github_login, u.role, u.is_disabled, u.created_at, u.last_login_at
     FROM platform_sessions s
     JOIN platform_users u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.expires_at > NOW()`,
    [tokenHash]
  );
  if (rows.length === 0) return null;
  const r = rows[0];
  if (r.is_disabled) return null;

  return {
    id: r.id,
    email: r.email,
    name: r.name,
    githubLogin: r.github_login,
    role: r.role === 'admin' ? 'admin' : 'user',
    createdAt: new Date(r.created_at).toISOString(),
    lastLoginAt: r.last_login_at ? new Date(r.last_login_at).toISOString() : null,
  };
}

export async function revokeCurrentSession(): Promise<void> {
  if (!isPlatformDbConfigured()) return;
  const jar = await cookies();
  const rawToken = jar.get(SESSION_COOKIE)?.value;
  if (!rawToken) return;
  await ensurePlatformSchema();
  await getPool().query(`DELETE FROM platform_sessions WHERE token_hash = $1`, [sha256Hex(rawToken)]);
}
