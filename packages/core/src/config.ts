import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { MemmixConfig, SyncState } from './types.js';

export function getMemmixHome(): string {
  return process.env.MEMMIX_HOME || path.join(os.homedir(), '.memmix');
}

export function getConfigPath(): string {
  return path.join(getMemmixHome(), 'config.json');
}

export function getStatePath(): string {
  return path.join(getMemmixHome(), 'state.json');
}

export function getLogsDir(): string {
  return path.join(getMemmixHome(), 'logs');
}

export function getRepoCacheDir(): string {
  return path.join(getMemmixHome(), 'repos');
}

export function getVaultDir(): string {
  return path.join(getMemmixHome(), 'vault');
}

export function getImportsDir(): string {
  return path.join(getMemmixHome(), 'imports');
}

export function getFtsDbPath(): string {
  return path.join(getMemmixHome(), 'index.db');
}

export async function ensureMemmixDirs(): Promise<void> {
  const home = getMemmixHome();
  await fs.mkdir(home, { recursive: true, mode: 0o700 });
  await fs.mkdir(getLogsDir(), { recursive: true, mode: 0o700 });
  await fs.mkdir(path.join(home, 'secrets'), { recursive: true, mode: 0o700 });
  await fs.mkdir(path.join(getVaultDir(), 'blobs'), { recursive: true, mode: 0o700 });
  await fs.mkdir(getImportsDir(), { recursive: true, mode: 0o700 });
}

export function createDefaultConfig(deviceId = os.hostname().toLowerCase().replace(/[^a-z0-9-_]/g, '-')): MemmixConfig {
  return {
    version: 1,
    deviceId: deviceId || 'local-device',
    storage: 'github',
    redactSecrets: true,
    maxToolOutputBytes: 65_536,
    providers: {
      antigravity: { enabled: true, accountLabel: 'default' },
      'claude-code': { enabled: true, accountLabel: 'default' },
      codex: { enabled: true, accountLabel: 'default' },
      cursor: { enabled: true, accountLabel: 'default' },
      'gemini-cli': { enabled: true, accountLabel: 'default' },
      'copilot-cli': { enabled: true, accountLabel: 'default' },
      chatgpt: { enabled: true, accountLabel: 'default' },
      'claude-web': { enabled: true, accountLabel: 'default' },
    },
    github: {
      repo: '',
      branch: 'main',
    },
    mongodb: {
      database: 'memmix',
      sessionsCollection: 'sessions',
      messagesCollection: 'messages',
    },
    postgres: {
      schema: 'public',
    },
  };
}

export async function loadConfig(): Promise<MemmixConfig | null> {
  try {
    const raw = await fs.readFile(getConfigPath(), 'utf8');
    return JSON.parse(raw) as MemmixConfig;
  } catch {
    return null;
  }
}

export async function saveConfig(config: MemmixConfig): Promise<void> {
  await ensureMemmixDirs();
  await fs.writeFile(getConfigPath(), JSON.stringify(config, null, 2), { encoding: 'utf8', mode: 0o600 });
}

export async function loadSyncState(): Promise<SyncState> {
  try {
    const raw = await fs.readFile(getStatePath(), 'utf8');
    return JSON.parse(raw) as SyncState;
  } catch {
    return {
      version: 1,
      files: {},
      destinations: {},
    };
  }
}

export async function saveSyncState(state: SyncState): Promise<void> {
  await ensureMemmixDirs();
  await fs.writeFile(getStatePath(), JSON.stringify(state, null, 2), { encoding: 'utf8', mode: 0o600 });
}
