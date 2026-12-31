import crypto from 'node:crypto';
import type { ConnectionConfig } from './connection';
import { decryptUserCredential, encryptUserCredential, maskSecretUri } from './crypto';
import { ensurePlatformSchema, getPool, isPlatformDbConfigured } from './db';

export interface SavedConnectionSummary {
  id: string;
  mode: ConnectionConfig['mode'];
  label: string;
  maskedTarget: string;
  isActive: boolean;
  lastVerifiedAt: string | null;
  createdAt: string;
}

function buildMaskedTarget(conn: ConnectionConfig): { label: string; maskedTarget: string } {
  switch (conn.mode) {
    case 'local':
      return { label: 'Local Live Providers', maskedTarget: 'local://~/.gemini,~/.claude,~/.codex' };
    case 'github':
      return {
        label: `GitHub · ${conn.repo}`,
        maskedTarget: conn.installationId ? `${conn.repo}@${conn.branch} (GitHub App)` : `${conn.repo}@${conn.branch}`,
      };
    case 'mongodb':
      return { label: `MongoDB · ${conn.database}`, maskedTarget: maskSecretUri(conn.uri) };
    case 'postgres':
      return { label: `PostgreSQL · ${conn.schema}`, maskedTarget: maskSecretUri(conn.uri) };
  }
}

export async function saveEncryptedUserConnection(userId: string, conn: ConnectionConfig): Promise<SavedConnectionSummary> {
  await ensurePlatformSchema();
  const pool = getPool();
  const id = crypto.randomUUID();
  const { label, maskedTarget } = buildMaskedTarget(conn);
  const blob = encryptUserCredential(JSON.stringify(conn), userId, id);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`UPDATE platform_connections SET is_active = FALSE WHERE user_id = $1`, [userId]);
    await client.query(
      `INSERT INTO platform_connections (
        id, user_id, mode, label, masked_target, encrypted_payload, iv, auth_tag, key_salt, key_version, is_active, last_verified_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,TRUE,NOW())`,
      [
        id,
        userId,
        conn.mode,
        label,
        maskedTarget,
        blob.encryptedPayload,
        blob.iv,
        blob.authTag,
        blob.keySalt,
        blob.keyVersion,
      ]
    );
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  return {
    id,
    mode: conn.mode,
    label,
    maskedTarget,
    isActive: true,
    lastVerifiedAt: new Date().toISOString(),
    createdAt: new Date().toISOString(),
  };
}

export async function getActiveUserConnection(userId: string): Promise<ConnectionConfig | null> {
  if (!isPlatformDbConfigured()) return null;
  await ensurePlatformSchema();
  const pool = getPool();
  const { rows } = await pool.query(
    `SELECT id, encrypted_payload, iv, auth_tag, key_salt, key_version
     FROM platform_connections
     WHERE user_id = $1 AND is_active = TRUE
     ORDER BY created_at DESC
     LIMIT 1`,
    [userId]
  );
  if (rows.length === 0) return null;
  const r = rows[0];
  const json = decryptUserCredential(
    {
      encryptedPayload: r.encrypted_payload,
      iv: r.iv,
      authTag: r.auth_tag,
      keySalt: r.key_salt,
      keyVersion: r.key_version,
    },
    userId,
    r.id
  );
  return JSON.parse(json) as ConnectionConfig;
}

export async function listUserConnections(userId: string): Promise<SavedConnectionSummary[]> {
  if (!isPlatformDbConfigured()) return [];
  await ensurePlatformSchema();
  const { rows } = await getPool().query(
    `SELECT id, mode, label, masked_target, is_active, last_verified_at, created_at
     FROM platform_connections
     WHERE user_id = $1
     ORDER BY is_active DESC, created_at DESC`,
    [userId]
  );
  return rows.map((r) => ({
    id: r.id,
    mode: r.mode,
    label: r.label,
    maskedTarget: r.masked_target,
    isActive: Boolean(r.is_active),
    lastVerifiedAt: r.last_verified_at ? new Date(r.last_verified_at).toISOString() : null,
    createdAt: new Date(r.created_at).toISOString(),
  }));
}

export async function activateUserConnection(userId: string, connectionId: string): Promise<boolean> {
  await ensurePlatformSchema();
  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const check = await client.query(`SELECT id FROM platform_connections WHERE id = $1 AND user_id = $2`, [
      connectionId,
      userId,
    ]);
    if (check.rows.length === 0) {
      await client.query('ROLLBACK');
      return false;
    }
    await client.query(`UPDATE platform_connections SET is_active = FALSE WHERE user_id = $1`, [userId]);
    await client.query(`UPDATE platform_connections SET is_active = TRUE WHERE id = $1 AND user_id = $2`, [
      connectionId,
      userId,
    ]);
    await client.query('COMMIT');
    return true;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function deleteUserConnection(userId: string, connectionId: string): Promise<void> {
  await ensurePlatformSchema();
  await getPool().query(`DELETE FROM platform_connections WHERE id = $1 AND user_id = $2`, [connectionId, userId]);
}

/** Call only after `userOwnsInstallation` returned true. */
export async function saveUserGitHubInstallation(
  userId: string,
  installationId: number,
  accountLogin?: string | null
): Promise<void> {
  await ensurePlatformSchema();
  await getPool().query(
    `INSERT INTO platform_github_installations (installation_id, user_id, account_login, updated_at, verified_at)
     VALUES ($1, $2, $3, NOW(), NOW())
     ON CONFLICT (installation_id)
     DO UPDATE SET user_id = EXCLUDED.user_id, account_login = COALESCE(EXCLUDED.account_login, platform_github_installations.account_login), updated_at = NOW(), verified_at = NOW()`,
    [installationId, userId, accountLogin ?? null]
  );
}

export async function listUserGitHubInstallations(
  userId: string
): Promise<Array<{ installationId: number; accountLogin: string | null }>> {
  if (!isPlatformDbConfigured()) return [];
  await ensurePlatformSchema();
  const { rows } = await getPool().query(
    `SELECT installation_id, account_login
     FROM platform_github_installations
     WHERE user_id = $1 AND verified_at IS NOT NULL
     ORDER BY updated_at DESC`,
    [userId]
  );
  return rows.map((r) => ({
    installationId: Number(r.installation_id),
    accountLogin: r.account_login ? String(r.account_login) : null,
  }));
}

export async function userHasGitHubInstallation(userId: string, installationId: number): Promise<boolean> {
  if (!isPlatformDbConfigured()) return false;
  await ensurePlatformSchema();
  const { rows } = await getPool().query(
    `SELECT 1 FROM platform_github_installations WHERE user_id = $1 AND installation_id = $2 AND verified_at IS NOT NULL LIMIT 1`,
    [userId, installationId]
  );
  return rows.length > 0;
}
