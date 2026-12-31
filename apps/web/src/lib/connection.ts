import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cookies } from 'next/headers';
import { getCurrentUser } from './auth';
import { getActiveUserConnection, userHasGitHubInstallation } from './user-connections';

export type ConnectionConfig =
  | { mode: 'local' }
  | { mode: 'github'; repo: string; branch: string; token?: string; installationId?: number }
  | { mode: 'mongodb'; uri: string; database: string; sessionsCollection: string; messagesCollection: string }
  | { mode: 'postgres'; uri: string; schema: string };

const COOKIE_NAME = 'memmix_conn';

const globalForSecret = globalThis as typeof globalThis & { __memmixCookieKey?: Buffer };

function getCookieKey(): Buffer {
  if (!globalForSecret.__memmixCookieKey) {
    let raw = process.env.MEMMIX_COOKIE_SECRET || process.env.MEMMIX_MASTER_KEY;
    if (!raw) {
      if (process.env.VERCEL || process.env.NODE_ENV === 'production') {
        throw new Error('MEMMIX_COOKIE_SECRET or MEMMIX_MASTER_KEY is required in production.');
      }
      const secretFile = path.join(os.tmpdir(), '.memmix-web-cookie-secret');
      try {
        raw = fs.readFileSync(secretFile, 'utf8').trim();
      } catch {
        raw = crypto.randomBytes(32).toString('hex');
        try {
          fs.writeFileSync(secretFile, raw, { encoding: 'utf8', mode: 0o600 });
        } catch {
          // ignore
        }
      }
    }
    globalForSecret.__memmixCookieKey = crypto.scryptSync(raw, 'memmix-web-cookie-v1', 32);
  }
  return globalForSecret.__memmixCookieKey;
}

export function encryptConnection(conn: ConnectionConfig): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getCookieKey(), iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(conn), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.from(
    JSON.stringify({ iv: iv.toString('base64'), tag: tag.toString('base64'), data: encrypted.toString('base64') })
  ).toString('base64url');
}

export function decryptConnection(token: string): ConnectionConfig | null {
  try {
    const raw = JSON.parse(Buffer.from(token, 'base64url').toString('utf8')) as {
      iv: string;
      tag: string;
      data: string;
    };
    const decipher = crypto.createDecipheriv('aes-256-gcm', getCookieKey(), Buffer.from(raw.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(raw.tag, 'base64'));
    const dec = Buffer.concat([decipher.update(Buffer.from(raw.data, 'base64')), decipher.final()]);
    return JSON.parse(dec.toString('utf8')) as ConnectionConfig;
  } catch {
    return null;
  }
}

export async function getActiveConnection(): Promise<ConnectionConfig> {
  // 1. Prefer authenticated user's encrypted connector in platform DB
  const user = await getCurrentUser().catch(() => null);
  if (user) {
    const dbConn = await getActiveUserConnection(user.id).catch(() => null);
    if (dbConn?.mode === 'github' && dbConn.installationId) {
      // A saved connection must not outlive the user's verified link to the installation.
      const owned = await userHasGitHubInstallation(user.id, dbConn.installationId).catch(() => false);
      if (!owned) return { ...dbConn, installationId: undefined };
    }
    if (dbConn) return dbConn;
  }

  // 2. Fallback to encrypted httpOnly cookie (useful for local CLI preview)
  const jar = await cookies();
  const raw = jar.get(COOKIE_NAME)?.value;
  if (raw) {
    const parsed = decryptConnection(raw);
    if (parsed) return parsed;
  }

  return { mode: 'local' };
}

export function getPublicConnectionSummary(conn: ConnectionConfig): {
  mode: ConnectionConfig['mode'];
  label: string;
  repo?: string;
  branch?: string;
  installationId?: number;
  database?: string;
  schema?: string;
} {
  switch (conn.mode) {
    case 'local':
      return { mode: 'local', label: 'Local Live Providers' };
    case 'github':
      return {
        mode: 'github',
        label: `GitHub · ${conn.repo}`,
        repo: conn.repo,
        branch: conn.branch,
        installationId: conn.installationId,
      };
    case 'mongodb':
      return { mode: 'mongodb', label: `MongoDB · ${conn.database}`, database: conn.database };
    case 'postgres':
      return { mode: 'postgres', label: `PostgreSQL · ${conn.schema}`, schema: conn.schema };
  }
}

export { COOKIE_NAME };
