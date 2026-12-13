import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { ensureMemmixDirs, getMemmixHome } from './config.js';

const execFileAsync = promisify(execFile);

export type SecretKey = 'github_token' | 'mongodb_uri' | 'postgres_uri';

const SERVICE_NAME = 'memmix-cli';

function getSafeSecretFilename(key: SecretKey): string {
  return key.replace(/[^a-z0-9_-]/gi, '_');
}

function getFallbackVaultPath(): string {
  return path.join(getMemmixHome(), 'secrets', 'vault.enc.json');
}

function deriveMachineKey(): Buffer {
  const material = `${os.hostname()}::${os.userInfo().username}::${os.platform()}::memmix-vault-v1`;
  return crypto.scryptSync(material, 'memmix-salt-v1', 32);
}

async function readFallbackVault(): Promise<Record<string, string>> {
  try {
    const raw = await fs.readFile(getFallbackVaultPath(), 'utf8');
    const parsed = JSON.parse(raw) as { iv: string; tag: string; data: string };
    const key = deriveMachineKey();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(parsed.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(parsed.tag, 'base64'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(parsed.data, 'base64')),
      decipher.final(),
    ]);
    return JSON.parse(decrypted.toString('utf8')) as Record<string, string>;
  } catch {
    return {};
  }
}

async function writeFallbackVault(entries: Record<string, string>): Promise<void> {
  await ensureMemmixDirs();
  const key = deriveMachineKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(entries), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  const payload = {
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    data: encrypted.toString('base64'),
  };
  await fs.writeFile(getFallbackVaultPath(), JSON.stringify(payload), { encoding: 'utf8', mode: 0o600 });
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
    try {
      await execFileAsync('secret-tool', ['store', '--label', `Memmix ${key}`, 'service', SERVICE_NAME, 'key', key], {
        // secret-tool reads password from stdin, fallback if unavailable
      });
    } catch {
      // Fall back cleanly on headless Linux without D-Bus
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
  }
  const vault = await readFallbackVault();
  if (key in vault) {
    delete vault[key];
    await writeFallbackVault(vault);
  }
}
