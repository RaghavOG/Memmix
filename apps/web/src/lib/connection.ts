import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cookies } from 'next/headers';

export type ConnectionConfig =
  | { mode: 'local' }
  | { mode: 'github'; repo: string; branch: string; token?: string }
  | { mode: 'mongodb'; uri: string; database: string; sessionsCollection: string; messagesCollection: string }
  | { mode: 'postgres'; uri: string; schema: string };

const COOKIE_NAME = 'memmix_conn';

const globalForSecret = globalThis as typeof globalThis & { __memmixCookieKey?: Buffer };

function getCookieKey(): Buffer {
  if (!globalForSecret.__memmixCookieKey) {
    let raw = process.env.MEMMIX_COOKIE_SECRET;
    if (!raw) {
      if (process.env.VERCEL) {
        throw new Error('MEMMIX_COOKIE_SECRET is required when running on Vercel.');
      }
      const secretFile = path.join(os.tmpdir(), '.memmix-web-cookie-secret');
      try {
        raw = fs.readFileSync(secretFile, 'utf8').trim();
      } catch {
        raw = crypto.randomBytes(32).toString('hex');
        try {
          fs.writeFileSync(secretFile, raw, { encoding: 'utf8', mode: 0o600 });
        } catch {
          // ignore if tmp is read-only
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
  return Buffer.from(JSON.stringify({ iv: iv.toString('base64'), tag: tag.toString('base64'), data: encrypted.toString('base64') })).toString('base64url');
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
  const jar = await cookies();
  const raw = jar.get(COOKIE_NAME)?.value;
  if (raw) {
    const parsed = decryptConnection(raw);
    if (parsed) return parsed;
  }

  // Optional env defaults for single-user self-hosting
  if (process.env.MEMMIX_MONGODB_URI) {
    return {
      mode: 'mongodb',
      uri: process.env.MEMMIX_MONGODB_URI,
      database: process.env.MEMMIX_MONGODB_DB || 'memmix',
      sessionsCollection: 'sessions',
      messagesCollection: 'messages',
    };
  }
  if (process.env.MEMMIX_POSTGRES_URI) {
    return {
      mode: 'postgres',
      uri: process.env.MEMMIX_POSTGRES_URI,
      schema: process.env.MEMMIX_POSTGRES_SCHEMA || 'public',
    };
  }
  if (process.env.MEMMIX_GITHUB_REPO) {
    return {
      mode: 'github',
      repo: process.env.MEMMIX_GITHUB_REPO,
      branch: process.env.MEMMIX_GITHUB_BRANCH || 'main',
      token: process.env.MEMMIX_GITHUB_TOKEN,
    };
  }

  return { mode: 'local' };
}

export function getPublicConnectionSummary(conn: ConnectionConfig): {
  mode: ConnectionConfig['mode'];
  label: string;
  repo?: string;
  branch?: string;
  database?: string;
  schema?: string;
} {
  switch (conn.mode) {
    case 'local':
      return { mode: 'local', label: 'Local Live Providers' };
    case 'github':
      return { mode: 'github', label: `GitHub · ${conn.repo}`, repo: conn.repo, branch: conn.branch };
    case 'mongodb':
      return { mode: 'mongodb', label: `MongoDB · ${conn.database}`, database: conn.database };
    case 'postgres':
      return { mode: 'postgres', label: `PostgreSQL · ${conn.schema}`, schema: conn.schema };
  }
}

export { COOKIE_NAME };
