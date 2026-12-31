import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { getMemmixHome, loadConfig } from '../config.js';

export interface FolderSource {
  path: string;
  /** `projects` holds code (one project or a folder of them); `notes` holds Markdown. */
  type: 'projects' | 'notes';
  /** Indexed here, never pushed to a server. */
  localOnly: boolean;
}

export interface KnowledgeConfig {
  folders: FolderSource[];
  conversations: { enabled: boolean; suggestMemories: boolean };
  github: {
    enabled: boolean;
    limit: number;
    /** Off by default so an employer's organisation is never pulled in by accident. */
    includeOrgs: boolean;
    localOnly: boolean;
  };
  server?: { url: string };
}

export function getKnowledgeConfigPath(): string {
  return path.join(getMemmixHome(), 'knowledge.json');
}

export function defaultKnowledgeConfig(): KnowledgeConfig {
  return {
    folders: [],
    conversations: { enabled: true, suggestMemories: true },
    github: { enabled: false, limit: 100, includeOrgs: false, localOnly: false },
  };
}

export async function loadKnowledgeConfig(): Promise<KnowledgeConfig> {
  const base = defaultKnowledgeConfig();
  let raw: string;
  try {
    raw = await fs.readFile(getKnowledgeConfigPath(), 'utf8');
  } catch {
    return base;
  }
  // A broken file must not silently drop `localOnly` flags, so let the parse error surface.
  const saved = JSON.parse(raw) as Partial<KnowledgeConfig>;
  return {
    folders: saved.folders ?? [],
    conversations: { ...base.conversations, ...saved.conversations },
    github: { ...base.github, ...saved.github },
    server: saved.server,
  };
}

export async function saveKnowledgeConfig(config: KnowledgeConfig): Promise<void> {
  await fs.mkdir(getMemmixHome(), { recursive: true, mode: 0o700 });
  await fs.writeFile(getKnowledgeConfigPath(), `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
}

export async function addFolder(folder: string, type: FolderSource['type'], localOnly: boolean): Promise<FolderSource> {
  const resolved = path.resolve(folder);
  const stat = await fs.stat(resolved).catch(() => null);
  if (!stat?.isDirectory()) throw new Error(`Not a folder: ${resolved}`);
  if (resolved === path.parse(resolved).root || resolved === path.resolve(os.homedir())) {
    throw new Error('Refusing to index a whole drive or home folder. Pick a narrower folder.');
  }
  const config = await loadKnowledgeConfig();
  const source: FolderSource = { path: resolved, type, localOnly };
  config.folders = [...config.folders.filter((f) => f.path !== resolved), source];
  await saveKnowledgeConfig(config);
  return source;
}

export async function removeFolder(folder: string): Promise<boolean> {
  const resolved = path.resolve(folder);
  const config = await loadKnowledgeConfig();
  const before = config.folders.length;
  config.folders = config.folders.filter((f) => f.path !== resolved);
  await saveKnowledgeConfig(config);
  return config.folders.length < before;
}

export async function getDeviceId(): Promise<string> {
  const config = await loadConfig();
  return config?.deviceId || os.hostname().toLowerCase().replace(/[^a-z0-9-_]/g, '-') || 'local-device';
}
