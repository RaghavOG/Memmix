import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { loadConfig } from '../config.js';
import { getSecret } from '../credentials.js';
import { getProviderAdapter } from '../providers/index.js';
import { redactSecrets } from '../redact.js';
import type { NormalizedMessage, ProviderId, SessionBundle } from '../types.js';
import {
  chunkByLines,
  chunkMarkdown,
  findProjects,
  git,
  isWithin,
  listCodeFiles,
  listNoteFiles,
  projectKey,
  readText,
  remoteSlug,
  splitText,
} from './files.js';
import { getDeviceId, loadKnowledgeConfig, type KnowledgeConfig } from './sources.js';
import type { Chunk, KnowledgeStore, MemoryKind } from './store.js';

const execFileAsync = promisify(execFile);

const PROVIDERS: ProviderId[] = [
  'claude-code',
  'codex',
  'cursor',
  'antigravity',
  'gemini-cli',
  'copilot-cli',
  'chatgpt',
  'claude-web',
];

const MAX_SUGGESTIONS_PER_RUN = 30;

export interface IndexCounts {
  updated: number;
  unchanged: number;
  removed: number;
  failed: number;
}

export interface IndexReport {
  conversations: IndexCounts;
  projects: IndexCounts;
  notes: IndexCounts;
  github: IndexCounts;
  suggestedMemories: number;
  errors: string[];
}

export interface IndexOptions {
  config?: KnowledgeConfig;
  /** Parse everything again, even unchanged files. */
  full?: boolean;
  fetchImpl?: typeof fetch;
  githubToken?: string;
  onProgress?: (message: string) => void;
}

const counts = (): IndexCounts => ({ updated: 0, unchanged: 0, removed: 0, failed: 0 });
const shortHash = (text: string): string => crypto.createHash('sha256').update(text).digest('hex').slice(0, 20);
const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));

// -- conversations -------------------------------------------------------------

function conversationChunks(messages: NormalizedMessage[]): Chunk[] {
  const chunks: Chunk[] = [];
  messages.forEach((m, i) => {
    const isSummary = m.role === 'system' && m.content.startsWith('[Compaction Summary]');
    if (m.role !== 'user' && m.role !== 'assistant' && !isSummary) return;
    const text = m.content.trim();
    if (!text) return;
    const role = isSummary ? 'summary' : m.role;
    for (const part of splitText(text)) {
      chunks.push({ locator: `#${i + 1} ${role} ${m.createdAt.slice(0, 16)}`, text: part });
    }
  });
  return chunks;
}

/** Only what the user typed: pasted documents and harness blocks are not their preferences. */
function ownWords(text: string): string {
  return text
    .replace(/<(pasted_content|system-reminder|task-notification)\b[\s\S]*?<\/\1[^>]*>/g, ' ')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/<[^>\n]*>/g, ' ');
}

const PREFERENCE = /^(?:(?:please|also|and|ok|okay)[, ]+)?(?:always|never|don'?t|do not|do dont|i prefer|we always|we never)\b|\bfrom now on\b/i;
const CANDIDATES: Array<[MemoryKind, RegExp]> = [
  ['rejected', /\b(?:did(?:n't| not) work|ruled (?:it )?out|abandoned|rejected .{3,80} because)\b/i],
  ['fix', /\b(?:root cause|the (?:actual |real )?(?:bug|problem|cause) was|fixed by)\b/i],
  ['decision', /\b(?:we (?:decided|chose|picked)|decided to|switched (?:from .{2,40} )?to|instead of .{3,80} (?:because|since))\b/i],
];

/** Heuristic suggestions from a conversation. They stay pending until the user approves them. */
export function extractMemoryCandidates(messages: NormalizedMessage[]): Array<{ kind: MemoryKind; text: string }> {
  const out: Array<{ kind: MemoryKind; text: string }> = [];
  for (const m of messages) {
    if (out.length >= 4) break;
    if (m.role === 'user') {
      if (/^(?:This session is being continued|\[Compaction)/.test(m.content.trim())) continue;
      for (const line of ownWords(m.content).split(/\r?\n|(?<=[.!?])\s+/)) {
        const text = line.trim();
        if (text.length >= 14 && text.length <= 200 && PREFERENCE.test(text)) out.push({ kind: 'preference', text });
        if (out.length >= 4) break;
      }
    } else if (m.role === 'assistant') {
      for (const line of m.content.replace(/```[\s\S]*?```/g, ' ').split(/\r?\n/)) {
        if (/^\s*[|#]/.test(line)) continue;
        const text = line.replace(/^[\s>*-]+|\*\*|`/g, '').trim();
        if (text.length < 30 || text.length > 240 || text.endsWith('?')) continue;
        const match = CANDIDATES.find(([, re]) => re.test(text));
        if (match) out.push({ kind: match[0], text });
        if (out.length >= 4) break;
      }
    }
  }
  return out;
}

async function indexConversations(
  store: KnowledgeStore,
  config: KnowledgeConfig,
  device: string,
  opts: IndexOptions,
  report: IndexReport
): Promise<void> {
  const memmix = await loadConfig();
  const privateRoots = config.folders.filter((f) => f.localOnly).map((f) => f.path);
  const seen = new Set<string>();
  const stats = report.conversations;
  let complete = true;

  for (const provider of PROVIDERS) {
    if (memmix?.providers?.[provider]?.enabled === false) continue;
    const adapter = getProviderAdapter(provider, memmix);
    let files;
    try {
      files = await adapter.discover();
    } catch (err) {
      complete = false;
      report.errors.push(`${provider}: ${message(err)}`);
      continue;
    }
    opts.onProgress?.(`${provider}: ${files.length} session files`);

    for (const file of files) {
      const id = `conv:${device}:${provider}:${shortHash(file.filePath)}`;
      seen.add(id);
      const rule = privateRoots.join('|');
      const stamp = `${file.mtimeMs}:${file.size}:${shortHash(rule)}`;
      if (!opts.full && store.stampOf(id) === stamp) {
        stats.unchanged++;
        continue;
      }
      try {
        const bundle: SessionBundle | null = await adapter.parse(file, {
          deviceId: device,
          accountLabel: memmix?.providers?.[provider]?.accountLabel || 'default',
          redact: true,
        });
        if (!bundle) continue;
        const { session, messages } = bundle;
        const project = session.projectPath ? await projectKey(session.projectPath) : undefined;
        const isPrivate = Boolean(
          session.projectPath && privateRoots.some((root) => isWithin(session.projectPath!, root))
        );
        const changed = store.upsertDoc({
          id,
          kind: 'conversation',
          source: 'conversations',
          project,
          title: session.title,
          uri: `memmix://session/${session.externalId}`,
          isPrivate,
          device,
          stamp,
          updatedAt: session.lastMessageAt,
          meta: { provider, projectPath: session.projectPath, messages: messages.length, branch: session.gitBranch },
          chunks: conversationChunks(messages),
        });
        if (!changed) {
          stats.unchanged++;
          continue;
        }
        stats.updated++;
        if (config.conversations.suggestMemories && report.suggestedMemories < MAX_SUGGESTIONS_PER_RUN) {
          for (const candidate of extractMemoryCandidates(messages)) {
            const result = store.propose({
              ...candidate,
              project,
              origin: 'auto',
              evidence: `${provider} · ${session.title} · ${session.lastMessageAt.slice(0, 10)}`,
              isPrivate,
            });
            if (!result.duplicate) report.suggestedMemories++;
          }
        }
      } catch (err) {
        stats.failed++;
        report.errors.push(`${provider} ${path.basename(file.filePath)}: ${message(err)}`);
      }
    }
  }
  if (complete) stats.removed += store.deleteMissing('conversations', device, seen);
}

// -- local projects ------------------------------------------------------------

const FRAMEWORKS: Array<[string, string]> = [
  ['next', 'Next.js'],
  ['react', 'React'],
  ['vue', 'Vue'],
  ['svelte', 'Svelte'],
  ['express', 'Express'],
  ['fastify', 'Fastify'],
  ['@nestjs/core', 'NestJS'],
  ['typescript', 'TypeScript'],
  ['tailwindcss', 'Tailwind'],
  ['prisma', 'Prisma'],
  ['drizzle-orm', 'Drizzle'],
  ['mongodb', 'MongoDB'],
  ['pg', 'PostgreSQL'],
  ['redis', 'Redis'],
  ['fastapi', 'FastAPI'],
  ['django', 'Django'],
  ['flask', 'Flask'],
];

async function describeProject(dir: string): Promise<{ stack: string[]; description: string; dependencies: string }> {
  const stack = new Set<string>();
  let description = '';
  const names: string[] = [];

  const pkgText = await readText(path.join(dir, 'package.json'));
  if (pkgText) {
    stack.add('Node.js');
    try {
      const pkg = JSON.parse(pkgText) as {
        description?: string;
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
        scripts?: Record<string, string>;
      };
      description = pkg.description || '';
      const deps = { ...pkg.dependencies, ...pkg.devDependencies };
      names.push(...Object.keys(deps));
      for (const [dep, label] of FRAMEWORKS) if (deps[dep]) stack.add(label);
    } catch {
      // A half-written manifest is not a reason to skip the project.
    }
  }
  for (const [file, label] of [
    ['pyproject.toml', 'Python'],
    ['requirements.txt', 'Python'],
    ['go.mod', 'Go'],
    ['Cargo.toml', 'Rust'],
    ['pom.xml', 'Java'],
    ['build.gradle', 'Java'],
    ['Dockerfile', 'Docker'],
  ]) {
    const text = await readText(path.join(dir, file));
    if (!text) continue;
    stack.add(label);
    if (label === 'Python') {
      for (const [dep, name] of FRAMEWORKS) {
        if (new RegExp(`(^|["'\\s])${dep}([\\["'<>=~ ]|$)`, 'm').test(text)) stack.add(name);
      }
    }
  }
  return { stack: [...stack], description, dependencies: names.join(', ') };
}

async function indexProject(
  store: KnowledgeStore,
  dir: string,
  root: { path: string; localOnly: boolean },
  localOnlyRoots: string[],
  device: string,
  opts: IndexOptions,
  seen: Set<string>,
  stats: IndexCounts
): Promise<void> {
  const source = `folder:${root.path}`;
  const isPrivate = localOnlyRoots.some((r) => isWithin(dir, r));
  const key = await projectKey(dir);
  const { stack, description, dependencies } = await describeProject(dir);
  const remote = (await git(dir, ['config', '--get', 'remote.origin.url']))?.trim();
  const branch = (await git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']))?.trim();
  const commits = (await git(dir, ['log', '-20', '--date=short', '--pretty=%ad %h %s']))?.trim();
  const lastCommit = (await git(dir, ['log', '-1', '--pretty=%cI']))?.trim();
  const readmeName = (await fs.readdir(dir)).find((n) => /^readme(\.(md|markdown|txt))?$/i.test(n));
  const readme = readmeName ? await readText(path.join(dir, readmeName)) : null;

  const slug = remoteSlug(remote || '');
  const overview = [
    `Project ${key}`,
    description && `Description: ${description}`,
    stack.length && `Stack: ${stack.join(', ')}`,
    `Path: ${dir}`,
    slug && `Repository: ${slug}`,
    branch && `Branch: ${branch}`,
  ]
    .filter(Boolean)
    .join('\n');

  const chunks: Chunk[] = [{ locator: 'overview', text: overview }];
  if (commits) chunks.push({ locator: 'recent commits', text: redactSecrets(commits) });
  if (dependencies) chunks.push({ locator: 'dependencies', text: dependencies.slice(0, 4000) });
  if (readme) {
    for (const c of chunkMarkdown(redactSecrets(readme.slice(0, 30_000)))) {
      chunks.push({ locator: `readme: ${c.locator}`, text: c.text });
    }
  }

  const id = `project:${device}:${shortHash(dir)}`;
  seen.add(id);
  const changed = store.upsertDoc({
    id,
    kind: 'project',
    source,
    project: key,
    title: key,
    uri: dir,
    isPrivate,
    device,
    updatedAt: lastCommit || (await fs.stat(dir)).mtime.toISOString(),
    meta: { path: dir, stack, description, repository: slug ?? undefined, branch },
    chunks,
  });
  changed ? stats.updated++ : stats.unchanged++;

  for (const file of await listCodeFiles(dir)) {
    const stat = await fs.lstat(file).catch(() => null);
    if (!stat?.isFile()) continue;
    const fileId = `code:${device}:${shortHash(file)}`;
    seen.add(fileId);
    const stamp = `${stat.mtimeMs}:${stat.size}:${isPrivate ? 1 : 0}:${key}`;
    if (!opts.full && store.stampOf(fileId) === stamp) {
      stats.unchanged++;
      continue;
    }
    const text = await readText(file);
    if (text === null) {
      seen.delete(fileId);
      continue;
    }
    const relative = path.relative(dir, file).split(path.sep).join('/');
    const fileChanged = store.upsertDoc({
      id: fileId,
      kind: 'code',
      source,
      project: key,
      title: `${key}/${relative}`,
      uri: file,
      isPrivate,
      device,
      stamp,
      updatedAt: stat.mtime.toISOString(),
      chunks: chunkByLines(redactSecrets(text)),
    });
    fileChanged ? stats.updated++ : stats.unchanged++;
  }
}

// -- notes ---------------------------------------------------------------------

async function indexNotes(
  store: KnowledgeStore,
  root: { path: string; localOnly: boolean },
  localOnlyRoots: string[],
  device: string,
  opts: IndexOptions,
  seen: Set<string>,
  stats: IndexCounts
): Promise<void> {
  for (const file of await listNoteFiles(root.path)) {
    const stat = await fs.lstat(file).catch(() => null);
    if (!stat?.isFile()) continue;
    const isPrivate = localOnlyRoots.some((r) => isWithin(file, r));
    const id = `note:${device}:${shortHash(file)}`;
    seen.add(id);
    const stamp = `${stat.mtimeMs}:${stat.size}:${isPrivate ? 1 : 0}`;
    if (!opts.full && store.stampOf(id) === stamp) {
      stats.unchanged++;
      continue;
    }
    const raw = await readText(file, 1_000_000);
    if (raw === null) {
      seen.delete(id);
      continue;
    }
    const text = redactSecrets(raw);
    const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? '';
    const project = /^project:\s*["']?([^"'\r\n]+)/m.exec(frontmatter)?.[1]?.trim().toLowerCase();
    const title = /^#\s+(.+)$/m.exec(text)?.[1]?.trim() || path.basename(file).replace(/\.[^.]+$/, '');
    const changed = store.upsertDoc({
      id,
      kind: 'note',
      source: `folder:${root.path}`,
      project,
      title,
      uri: file,
      isPrivate,
      device,
      stamp,
      updatedAt: stat.mtime.toISOString(),
      chunks: chunkMarkdown(text),
    });
    changed ? stats.updated++ : stats.unchanged++;
  }
}

// -- GitHub --------------------------------------------------------------------

export async function resolveGithubToken(): Promise<string | null> {
  const stored = await getSecret('github_token').catch(() => null);
  if (stored) return stored;
  if (process.env.GITHUB_TOKEN || process.env.GH_TOKEN) return (process.env.GITHUB_TOKEN || process.env.GH_TOKEN)!;
  try {
    const { stdout } = await execFileAsync('gh', ['auth', 'token'], { timeout: 10_000, windowsHide: true });
    return stdout.trim() || null;
  } catch {
    return null;
  }
}

interface GithubRepo {
  full_name: string;
  html_url: string;
  description: string | null;
  language: string | null;
  topics?: string[];
  private: boolean;
  fork: boolean;
  archived: boolean;
  default_branch: string;
  pushed_at: string;
  updated_at: string;
  open_issues_count: number;
}

async function indexGithub(
  store: KnowledgeStore,
  config: KnowledgeConfig,
  device: string,
  opts: IndexOptions,
  report: IndexReport
): Promise<void> {
  const stats = report.github;
  const token = opts.githubToken || (await resolveGithubToken());
  if (!token) {
    report.errors.push('github: no token. Run `gh auth login` or set MEMMIX_GITHUB_TOKEN.');
    return;
  }
  const api = (process.env.MEMMIX_GITHUB_API || 'https://api.github.com').replace(/\/$/, '');
  const request = async (url: string, accept = 'application/vnd.github+json'): Promise<Response> => {
    const res = await (opts.fetchImpl || fetch)(`${api}${url}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: accept, 'User-Agent': 'node' },
      signal: AbortSignal.timeout(30_000),
    });
    // 404: no README. 410: issues are switched off.
    if (!res.ok && res.status !== 404 && res.status !== 410) throw new Error(`GitHub ${res.status} for ${url.split('?')[0]}`);
    return res;
  };

  const affiliation = config.github.includeOrgs ? 'owner,collaborator,organization_member' : 'owner';
  const repos: GithubRepo[] = [];
  for (let page = 1; repos.length < config.github.limit; page++) {
    const res = await request(`/user/repos?per_page=100&sort=pushed&affiliation=${affiliation}&page=${page}`);
    const batch = (await res.json()) as GithubRepo[];
    repos.push(...batch);
    if (batch.length < 100) break;
  }

  const seen = new Set<string>();
  const selected = repos.slice(0, config.github.limit);
  opts.onProgress?.(`github: ${selected.length} repositories`);
  for (const repo of selected) {
    const key = repo.full_name.toLowerCase();
    const id = `github:${key}`;
    seen.add(id);
    const stamp = `${repo.pushed_at}:${repo.updated_at}:${repo.open_issues_count}:${config.github.localOnly ? 1 : 0}`;
    if (!opts.full && store.stampOf(id) === stamp) {
      stats.unchanged++;
      continue;
    }
    try {
      const overview = [
        `GitHub repository ${repo.full_name}`,
        repo.description && `Description: ${repo.description}`,
        repo.language && `Language: ${repo.language}`,
        repo.topics?.length && `Topics: ${repo.topics.join(', ')}`,
        `Visibility: ${repo.private ? 'private' : 'public'}${repo.fork ? ', fork' : ''}${repo.archived ? ', archived' : ''}`,
        `Default branch: ${repo.default_branch}; last push ${repo.pushed_at?.slice(0, 10)}`,
      ]
        .filter(Boolean)
        .join('\n');
      const chunks: Chunk[] = [{ locator: 'overview', text: redactSecrets(overview) }];

      const readme = await request(`/repos/${repo.full_name}/readme`, 'application/vnd.github.raw+json');
      if (readme.ok) {
        for (const c of chunkMarkdown(redactSecrets((await readme.text()).slice(0, 30_000)))) {
          chunks.push({ locator: `readme: ${c.locator}`, text: c.text });
        }
      }
      if (repo.open_issues_count > 0) {
        const res = await request(`/repos/${repo.full_name}/issues?state=open&per_page=20`);
        if (res.ok) {
          const issues = (await res.json()) as Array<{ number: number; title: string; body: string | null; pull_request?: unknown }>;
          for (const issue of issues) {
            const label = `${issue.pull_request ? 'pull request' : 'issue'} #${issue.number}`;
            chunks.push({
              locator: label,
              text: redactSecrets(`Open ${label}: ${issue.title}\n${(issue.body || '').slice(0, 800)}`),
            });
          }
        }
      }
      const changed = store.upsertDoc({
        id,
        kind: 'github',
        source: 'github',
        project: key,
        title: repo.full_name,
        uri: repo.html_url,
        isPrivate: config.github.localOnly,
        device,
        stamp,
        updatedAt: repo.pushed_at || repo.updated_at,
        meta: { description: repo.description ?? undefined, language: repo.language ?? undefined, private: repo.private },
        chunks,
      });
      changed ? stats.updated++ : stats.unchanged++;
    } catch (err) {
      stats.failed++;
      report.errors.push(`github ${repo.full_name}: ${message(err)}`);
    }
  }
  stats.removed += store.deleteMissing('github', device, seen);
}

// -- everything ----------------------------------------------------------------

export async function indexKnowledge(store: KnowledgeStore, opts: IndexOptions = {}): Promise<IndexReport> {
  const config = opts.config ?? (await loadKnowledgeConfig());
  const device = await getDeviceId();
  const report: IndexReport = {
    conversations: counts(),
    projects: counts(),
    notes: counts(),
    github: counts(),
    suggestedMemories: 0,
    errors: [],
  };

  // Forget sources that were removed or switched off.
  const wanted = new Set<string>(config.folders.map((f) => `folder:${f.path}`));
  if (config.conversations.enabled) wanted.add('conversations');
  if (config.github.enabled) wanted.add('github');
  for (const source of store.sources(device)) {
    if (!wanted.has(source)) store.deleteMissing(source, device, new Set());
  }

  // Folders first, so a local-only flag is applied before anything else is read.
  const localOnlyRoots = config.folders.filter((f) => f.localOnly).map((f) => f.path);
  for (const folder of config.folders) {
    const stats = folder.type === 'notes' ? report.notes : report.projects;
    const seen = new Set<string>();
    try {
      await fs.access(folder.path); // an unplugged drive must not look like an empty folder
      opts.onProgress?.(`${folder.type}: ${folder.path}`);
      if (folder.type === 'notes') {
        await indexNotes(store, folder, localOnlyRoots, device, opts, seen, stats);
      } else {
        for (const dir of await findProjects(folder.path)) {
          await indexProject(store, dir, folder, localOnlyRoots, device, opts, seen, stats);
        }
      }
      stats.removed += store.deleteMissing(`folder:${folder.path}`, device, seen);
    } catch (err) {
      report.errors.push(`${folder.path}: ${message(err)}`);
    }
  }

  if (config.conversations.enabled) await indexConversations(store, config, device, opts, report);
  if (config.github.enabled) {
    await indexGithub(store, config, device, opts, report).catch((err) => {
      report.errors.push(`github: ${message(err)}`);
    });
  }

  store.setMeta('lastIndexedAt', new Date().toISOString());
  return report;
}

/** Background refresh for long-running servers: at most one indexer, at most every `maxAgeMs`. */
export async function refreshIfStale(store: KnowledgeStore, maxAgeMs = 10 * 60_000): Promise<IndexReport | null> {
  const now = Date.now();
  const age = (key: string) => now - Date.parse(store.getMeta(key) || '1970-01-01');
  if (age('lastIndexedAt') < maxAgeMs || age('indexingSince') < maxAgeMs) return null;
  store.setMeta('indexingSince', new Date(now).toISOString());
  try {
    return await indexKnowledge(store);
  } finally {
    store.setMeta('indexingSince', '1970-01-01T00:00:00.000Z');
  }
}
