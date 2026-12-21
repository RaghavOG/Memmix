import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { getRepoCacheDir } from '../config.js';
import type {
  NormalizedMessage,
  NormalizedSession,
  SessionIndexEntry,
  StorageAdapter,
  SyncState,
} from '../types.js';
import { renderSessionMarkdown } from './markdown.js';

const execFileAsync = promisify(execFile);

const SAFE_DEVICE_ID_RE = /^[A-Za-z0-9._-]{1,64}$/;

/** Make a deviceId safe to use as a single path segment inside the backup repo. */
export function sanitizeDeviceIdForPath(deviceId: string): string {
  if (SAFE_DEVICE_ID_RE.test(deviceId) && deviceId !== '.' && deviceId !== '..') return deviceId;
  let safe = String(deviceId ?? '')
    .replace(/[^A-Za-z0-9._-]/g, '_')
    .slice(0, 64);
  if (!safe || safe === '.' || safe === '..') safe = safe.replace(/\./g, '_') || '_';
  return safe;
}

/** Build env vars that inject git config without exposing values in argv (visible via ps). */
function gitConfigEnv(entries: Array<[string, string]>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  if (entries.length === 0) return env;
  const existing = Number.parseInt(env.GIT_CONFIG_COUNT || '0', 10);
  let count = Number.isFinite(existing) && existing > 0 ? existing : 0;
  for (const [key, value] of entries) {
    env[`GIT_CONFIG_KEY_${count}`] = key;
    env[`GIT_CONFIG_VALUE_${count}`] = value;
    count += 1;
  }
  env.GIT_CONFIG_COUNT = String(count);
  return env;
}

export interface GitHubStorageOptions {
  repo: string; // e.g. "RaghavOG/memmix-backup"
  branch?: string;
  token?: string | null;
  deviceId: string;
}

export class GitHubStorageAdapter implements StorageAdapter {
  readonly name = 'github';
  private readonly repoDir: string;
  private readonly branch: string;
  private readonly messageBuffer = new Map<string, NormalizedMessage[]>();
  private readonly sessionBuffer = new Map<string, NormalizedSession>();
  private syncedCount = 0;

  constructor(private readonly options: GitHubStorageOptions) {
    const safeName = options.repo.replace(/[^a-z0-9._-]/gi, '__');
    this.repoDir = path.join(getRepoCacheDir(), safeName);
    this.branch = options.branch || 'main';
  }

  private getRemoteUrl(): string {
    if (
      this.options.repo.startsWith('http://') ||
      this.options.repo.startsWith('https://') ||
      this.options.repo.startsWith('file://')
    ) {
      return this.options.repo.endsWith('.git') ? this.options.repo : `${this.options.repo}.git`;
    }
    return `https://github.com/${this.options.repo}.git`;
  }

  private async runGit(args: string[], cwd = this.repoDir): Promise<string> {
    const configEntries: Array<[string, string]> = [];
    if (this.options.token) {
      const basic = Buffer.from(`x-access-token:${this.options.token}`, 'utf8').toString('base64');
      configEntries.push(['http.https://github.com/.extraheader', `AUTHORIZATION: basic ${basic}`]);
    }
    const { stdout } = await execFileAsync('git', args, {
      cwd,
      env: gitConfigEnv(configEntries),
      maxBuffer: 10 * 1024 * 1024,
    });
    return stdout.trim();
  }

  async connect(): Promise<void> {
    await fs.mkdir(getRepoCacheDir(), { recursive: true });
    const gitDir = path.join(this.repoDir, '.git');
    let hasClone = false;
    try {
      await fs.access(gitDir);
      hasClone = true;
    } catch {
      hasClone = false;
    }

    const remoteUrl = this.getRemoteUrl();

    if (!hasClone) {
      await fs.mkdir(this.repoDir, { recursive: true });
      try {
        await this.runGit(['clone', '--branch', this.branch, '--single-branch', remoteUrl, this.repoDir], getRepoCacheDir());
      } catch {
        // Repo might be empty (no commits yet)
        await this.runGit(['clone', remoteUrl, this.repoDir], getRepoCacheDir()).catch(async () => {
          await this.runGit(['init']);
          await this.runGit(['remote', 'add', 'origin', remoteUrl]);
        });
      }
    } else {
      await this.runGit(['remote', 'set-url', 'origin', remoteUrl]);
      await this.runGit(['fetch', 'origin']).catch((err) => {
        console.warn(`[memmix] git fetch failed for ${this.options.repo}: ${errorMessage(err)}`);
      });
      const hasRemoteBranch = await this.runGit(['rev-parse', '--verify', `origin/${this.branch}`])
        .then(() => true)
        .catch(() => false);
      if (hasRemoteBranch) {
        await this.runGit(['checkout', this.branch]).catch(async () => {
          await this.runGit(['checkout', '-b', this.branch, `origin/${this.branch}`]);
        });
        await this.runGit(['pull', '--rebase', 'origin', this.branch]).catch((err) => {
          console.warn(`[memmix] git pull --rebase failed for ${this.options.repo}: ${errorMessage(err)}`);
        });
      }
    }

    // Ensure repo has git identity locally if global isn't set
    const hasName = await this.runGit(['config', 'user.name']).catch(() => '');
    if (!hasName) {
      await this.runGit(['config', 'user.name', 'Memmix Sync']);
      await this.runGit(['config', 'user.email', 'memmix-sync@users.noreply.github.com']);
    }

    await this.ensureReadme();
  }

  private async ensureReadme(): Promise<void> {
    const readmePath = path.join(this.repoDir, 'README.md');
    try {
      await fs.access(readmePath);
    } catch {
      const content = `# Memmix Backup Repository\n\nAutomated, version-controlled backup of AI coding conversations managed by [Memmix](https://github.com/RaghavOG/Memmix).\n\n- \`devices/<device>/<provider>/<session-id>/\` — Per-session JSON, JSONL, Markdown transcript, and artifacts\n- \`index/devices/<device>.json\` — Partitioned per-device session index (conflict-free multi-laptop sync)\n`;
      await fs.writeFile(readmePath, content, 'utf8');
    }
  }

  async upsertSession(session: NormalizedSession): Promise<void> {
    this.sessionBuffer.set(session.id, session);
    await this.flushIfPaired(session.id);
  }

  async upsertMessages(sessionId: string, messages: NormalizedMessage[]): Promise<void> {
    this.messageBuffer.set(sessionId, messages);
    await this.flushIfPaired(sessionId);
  }

  private async flushIfPaired(sessionId: string): Promise<void> {
    const session = this.sessionBuffer.get(sessionId);
    const messages = this.messageBuffer.get(sessionId);
    if (!session || !messages) return;

    const safeExternal = session.externalId.replace(/[^a-z0-9._-]/gi, '_');
    const relDir = path.posix.join('devices', sanitizeDeviceIdForPath(session.deviceId), session.provider, safeExternal);
    const sessionDir = path.join(this.repoDir, relDir);
    await fs.mkdir(sessionDir, { recursive: true });

    const { artifacts, ...sessionWithoutArtifactBodies } = session;
    await fs.writeFile(
      path.join(sessionDir, 'session.json'),
      JSON.stringify(
        {
          ...sessionWithoutArtifactBodies,
          artifactFiles: artifacts?.map((a) => a.filename) ?? [],
        },
        null,
        2
      ),
      'utf8'
    );

    const jsonl = messages.map((m) => JSON.stringify(m)).join('\n') + (messages.length ? '\n' : '');
    await fs.writeFile(path.join(sessionDir, 'messages.jsonl'), jsonl, 'utf8');
    await fs.writeFile(path.join(sessionDir, 'transcript.md'), renderSessionMarkdown(session, messages), 'utf8');

    if (artifacts && artifacts.length > 0) {
      const artifactsDir = path.join(sessionDir, 'artifacts');
      await fs.mkdir(artifactsDir, { recursive: true });
      for (const art of artifacts) {
        const safeFile = path.basename(art.filename);
        await fs.writeFile(path.join(artifactsDir, safeFile), art.content, 'utf8');
      }
    }

    await this.updateDeviceIndex(session, relDir);
    this.syncedCount += 1;
  }

  private async updateDeviceIndex(session: NormalizedSession, relativePath: string): Promise<void> {
    const indexDir = path.join(this.repoDir, 'index', 'devices');
    await fs.mkdir(indexDir, { recursive: true });
    const indexPath = path.join(indexDir, `${sanitizeDeviceIdForPath(session.deviceId)}.json`);

    let existing: SessionIndexEntry[] = [];
    try {
      const raw = await fs.readFile(indexPath, 'utf8');
      existing = JSON.parse(raw) as SessionIndexEntry[];
    } catch {
      existing = [];
    }

    const entry: SessionIndexEntry = {
      id: session.id,
      externalId: session.externalId,
      provider: session.provider,
      deviceId: session.deviceId,
      accountLabel: session.accountLabel,
      title: session.title,
      projectPath: session.projectPath,
      gitBranch: session.gitBranch,
      modelPrimary: session.modelPrimary,
      messageCount: session.messageCount,
      totalInputTokens: session.totalInputTokens,
      totalOutputTokens: session.totalOutputTokens,
      startedAt: session.startedAt,
      lastMessageAt: session.lastMessageAt,
      contentHash: session.contentHash,
      relativePath,
    };

    const byId = new Map<string, SessionIndexEntry>(existing.map((e) => [e.id, e]));
    byId.set(entry.id, entry);

    const sorted = Array.from(byId.values()).sort(
      (a, b) => new Date(b.lastMessageAt).getTime() - new Date(a.lastMessageAt).getTime()
    );
    await fs.writeFile(indexPath, JSON.stringify(sorted, null, 2), 'utf8');
  }

  async getLastSyncState(): Promise<Partial<SyncState>> {
    return {};
  }

  async close(): Promise<void> {
    const status = await this.runGit(['status', '--porcelain']);
    if (!status) return;

    await this.runGit(['add', '-A']);
    const msg = `memmix sync: ${this.options.deviceId} (${this.syncedCount} session${this.syncedCount === 1 ? '' : 's'})`;
    await this.runGit(['commit', '-m', msg]);
    await this.runGit(['branch', '-M', this.branch]).catch(() => undefined);
    await this.runGit(['push', '-u', 'origin', this.branch]);
  }
}

function errorMessage(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  // Never echo an auth header if git included it in an error message.
  return msg.replace(/AUTHORIZATION: basic [A-Za-z0-9+/=]+/gi, 'AUTHORIZATION: basic [REDACTED]');
}
