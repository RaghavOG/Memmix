import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { ensureMemmixDirs, getMemmixHome } from './config.js';

const execFileAsync = promisify(execFile);

export type SecretKey = 'github_token' | 'mongodb_uri' | 'postgres_uri' | 'knowledge_admin_token';

const SERVICE_NAME = 'memmix-cli';

function getSafeSecretFilename(key: SecretKey): string {
  return key.replace(/[^a-z0-9_-]/gi, '_');
}

function getSecretsDir(): string {
  return path.join(getMemmixHome(), 'secrets');
}

function getFallbackVaultPath(): string {
  return path.join(getSecretsDir(), 'vault.enc.json');
}

function getVaultKeyPath(): string {
  return path.join(getSecretsDir(), 'vault.key');
}

/** Legacy (v1) key derived from public machine facts. Only used to migrate an existing vault once. */
function deriveLegacyMachineKey(): Buffer {
  const material = `${os.hostname()}::${os.userInfo().username}::${os.platform()}::memmix-vault-v1`;
  return crypto.scryptSync(material, 'memmix-salt-v1', 32);
}

async function ensureSecretsDir(): Promise<void> {
  await ensureMemmixDirs();
  const dir = getSecretsDir();
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  await fs.chmod(dir, 0o700).catch(() => undefined);
}

/** Write a file readable only by the owner: create with 0600, chmod to be sure, then atomically rename. */
async function writePrivateFile(target: string, data: string): Promise<void> {
  const tmp = `${target}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  const handle = await fs.open(tmp, 'w', 0o600);
  try {
    await handle.writeFile(data, 'utf8');
  } finally {
    await handle.close();
  }
  await fs.chmod(tmp, 0o600).catch(() => undefined);
  await fs.rename(tmp, target);
  await fs.chmod(target, 0o600).catch(() => undefined);
}

function isNotFound(err: unknown): boolean {
  return Boolean(err && typeof err === 'object' && (err as NodeJS.ErrnoException).code === 'ENOENT');
}

async function readVaultKey(): Promise<Buffer | null> {
  try {
    const raw = (await fs.readFile(getVaultKeyPath(), 'utf8')).trim();
    const key = Buffer.from(raw, 'hex');
    if (key.length !== 32 || !/^[0-9a-f]{64}$/i.test(raw)) {
      throw new Error(`Memmix vault key at ${getVaultKeyPath()} is malformed (expected 32 random bytes as hex).`);
    }
    return key;
  } catch (err) {
    if (isNotFound(err)) return null;
    throw err;
  }
}

/** Load the random 32-byte vault key, creating it (0600) on first use. */
async function getOrCreateVaultKey(): Promise<Buffer> {
  const existing = await readVaultKey();
  if (existing) return existing;
  await ensureSecretsDir();
  const key = crypto.randomBytes(32);
  try {
    const handle = await fs.open(getVaultKeyPath(), 'wx', 0o600);
    try {
      await handle.writeFile(key.toString('hex'), 'utf8');
    } finally {
      await handle.close();
    }
    await fs.chmod(getVaultKeyPath(), 0o600).catch(() => undefined);
    return key;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') {
      const raced = await readVaultKey();
      if (raced) return raced;
    }
    throw err;
  }
}

interface VaultPayload {
  v?: number;
  iv: string;
  tag: string;
  data: string;
}

function decryptVault(parsed: VaultPayload, key: Buffer): Record<string, string> {
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(parsed.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(parsed.tag, 'base64'));
  const decrypted = Buffer.concat([decipher.update(Buffer.from(parsed.data, 'base64')), decipher.final()]);
  return JSON.parse(decrypted.toString('utf8')) as Record<string, string>;
}

export class VaultDecryptError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VaultDecryptError';
  }
}

/**
 * Read the file vault. Returns {} only when no vault exists. If a vault exists but cannot be
 * decrypted this throws, so callers never overwrite (and destroy) secrets they couldn't read.
 */
async function readFallbackVault(): Promise<Record<string, string>> {
  let raw: string;
  try {
    raw = await fs.readFile(getFallbackVaultPath(), 'utf8');
  } catch (err) {
    if (isNotFound(err)) return {};
    throw err;
  }

  let parsed: VaultPayload;
  try {
    parsed = JSON.parse(raw) as VaultPayload;
    if (!parsed || typeof parsed.iv !== 'string' || typeof parsed.tag !== 'string' || typeof parsed.data !== 'string') {
      throw new Error('missing fields');
    }
  } catch {
    throw new VaultDecryptError(
      `Memmix credential vault at ${getFallbackVaultPath()} is corrupted and cannot be read. ` +
        'Move it aside and re-run `memmix init` to store your credentials again.'
    );
  }

  const key = await readVaultKey();
  if (key) {
    try {
      return decryptVault(parsed, key);
    } catch {
      // Fall through to the legacy key for a vault written before the random key existed.
    }
  }

  if (parsed.v === undefined || parsed.v < 2) {
    try {
      const entries = decryptVault(parsed, deriveLegacyMachineKey());
      // One-time migration: re-encrypt with the random per-install key.
      await writeFallbackVault(entries);
      return entries;
    } catch {
      // fall through to error
    }
  }

  throw new VaultDecryptError(
    `Memmix credential vault at ${getFallbackVaultPath()} could not be decrypted ` +
      `(key ${getVaultKeyPath()} missing or does not match). Refusing to continue so the vault is not overwritten. ` +
      'Restore the key file, or move the vault aside and re-run `memmix init`.'
  );
}

async function writeFallbackVault(entries: Record<string, string>): Promise<void> {
  await ensureSecretsDir();
  const key = await getOrCreateVaultKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(entries), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  const payload: VaultPayload = {
    v: 2,
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    data: encrypted.toString('base64'),
  };
  await writePrivateFile(getFallbackVaultPath(), JSON.stringify(payload));
}

/** Run secret-tool with the secret on stdin. Resolves true on exit 0, false if missing or failed. */
function runSecretToolStore(key: SecretKey, value: string): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    let settled = false;
    const done = (ok: boolean) => {
      if (!settled) {
        settled = true;
        resolve(ok);
      }
    };
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn('secret-tool', ['store', '--label', `Memmix ${key}`, 'service', SERVICE_NAME, 'key', key], {
        stdio: ['pipe', 'ignore', 'ignore'],
      });
    } catch {
      done(false);
      return;
    }
    child.on('error', () => done(false)); // ENOENT when the binary is missing
    child.on('close', (code) => done(code === 0));
    child.stdin?.on('error', () => done(false));
    child.stdin?.end(value, 'utf8');
  });
}

export interface CredentialBackendInfo {
  backend: 'windows-dpapi' | 'macos-keychain' | 'linux-secret-service' | 'encrypted-vault';
}

export function detectCredentialBackend(): CredentialBackendInfo {
  const platform = os.platform();
  if (platform === 'win32') return { backend: 'windows-dpapi' };
  if (platform === 'darwin') return { backend: 'macos-keychain' };
  if (platform === 'linux') return { backend: 'linux-secret-service' };
  return { backend: 'encrypted-vault' };
}

export async function setSecret(key: SecretKey, value: string): Promise<CredentialBackendInfo> {
  await ensureMemmixDirs();
  const platform = os.platform();

  if (platform === 'win32') {
    const dpapiPath = path.join(getMemmixHome(), 'secrets', `${getSafeSecretFilename(key)}.dpapi`);
    const b64Plain = Buffer.from(value, 'utf8').toString('base64');
    try {
      await execFileAsync('powershell.exe', [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `Add-Type -AssemblyName System.Security; $bytes = [Convert]::FromBase64String('${b64Plain}'); $enc = [System.Security.Cryptography.ProtectedData]::Protect($bytes, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser); [IO.File]::WriteAllText('${dpapiPath.replace(/'/g, "''")}', [Convert]::ToBase64String($enc))`,
      ]);
      return { backend: 'windows-dpapi' };
    } catch {
      // Fall back to AES-256-GCM vault
    }
  } else if (platform === 'darwin') {
    try {
      await execFileAsync('security', [
        'add-generic-password',
        '-U',
        '-a',
        os.userInfo().username,
        '-s',
        `${SERVICE_NAME}:${key}`,
        '-w',
        value,
      ]);
      return { backend: 'macos-keychain' };
    } catch {
      // Fall back
    }
  } else if (platform === 'linux') {
    // secret-tool reads the secret from stdin (never argv). Fall back cleanly on headless Linux without D-Bus.
    if (await runSecretToolStore(key, value)) {
      return { backend: 'linux-secret-service' };
    }
  }

  const vault = await readFallbackVault();
  vault[key] = value;
  await writeFallbackVault(vault);
  return { backend: 'encrypted-vault' };
}

export async function getSecret(key: SecretKey): Promise<string | null> {
  const envMap: Record<SecretKey, string> = {
    github_token: 'MEMMIX_GITHUB_TOKEN',
    mongodb_uri: 'MEMMIX_MONGODB_URI',
    postgres_uri: 'MEMMIX_POSTGRES_URI',
    knowledge_admin_token: 'MEMMIX_ADMIN_TOKEN',
  };
  const fromEnv = process.env[envMap[key]];
  if (fromEnv) return fromEnv;

  const platform = os.platform();

  if (platform === 'win32') {
    const dpapiPath = path.join(getMemmixHome(), 'secrets', `${getSafeSecretFilename(key)}.dpapi`);
    try {
      await fs.access(dpapiPath);
      const { stdout } = await execFileAsync('powershell.exe', [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `Add-Type -AssemblyName System.Security; $enc = [Convert]::FromBase64String((Get-Content -Raw '${dpapiPath.replace(/'/g, "''")}')); $dec = [System.Security.Cryptography.ProtectedData]::Unprotect($enc, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser); [Convert]::ToBase64String($dec)`,
      ]);
      const decoded = Buffer.from(stdout.trim(), 'base64').toString('utf8');
      if (decoded) return decoded;
    } catch {
      // Try fallback vault
    }
  } else if (platform === 'darwin') {
    try {
      const { stdout } = await execFileAsync('security', [
        'find-generic-password',
        '-a',
        os.userInfo().username,
        '-s',
        `${SERVICE_NAME}:${key}`,
        '-w',
      ]);
      const trimmed = stdout.trim();
      if (trimmed) return trimmed;
    } catch {
      // Try fallback vault
    }
  } else if (platform === 'linux') {
    try {
      const { stdout } = await execFileAsync('secret-tool', ['lookup', 'service', SERVICE_NAME, 'key', key]);
      const trimmed = stdout.trim();
      if (trimmed) return trimmed;
    } catch {
      // Try fallback vault
    }
  }

  const vault = await readFallbackVault();
  return vault[key] ?? null;
}

export async function deleteSecret(key: SecretKey): Promise<void> {
  const platform = os.platform();
  if (platform === 'win32') {
    const dpapiPath = path.join(getMemmixHome(), 'secrets', `${getSafeSecretFilename(key)}.dpapi`);
    await fs.rm(dpapiPath, { force: true });
  } else if (platform === 'darwin') {
    await execFileAsync('security', [
      'delete-generic-password',
      '-a',
      os.userInfo().username,
      '-s',
      `${SERVICE_NAME}:${key}`,
    ]).catch(() => undefined);
  } else if (platform === 'linux') {
    await execFileAsync('secret-tool', ['clear', 'service', SERVICE_NAME, 'key', key]).catch(() => undefined);
  }
  const vault = await readFallbackVault();
  if (key in vault) {
    delete vault[key];
    await writeFallbackVault(vault);
  }
}
