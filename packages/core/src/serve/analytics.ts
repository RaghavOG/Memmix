import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  createDefaultConfig,
  getConfigPath,
  getMemmixHome,
  getStatePath,
  getVaultDir,
  loadConfig,
  loadSyncState,
  saveConfig,
} from '../config.js';
import { detectCredentialBackend } from '../credentials.js';
import { buildHandoffMarkdown } from '../handoff.js';
import { ALL_PROVIDER_IDS, detectAllProviders, getProviderAdapter } from '../providers/index.js';
import type {
  DiscoveredSessionFile,
  MemmixConfig,
  ModelRateConfig,
  NormalizedMessage,
  ProviderId,
  SessionBundle,
} from '../types.js';
import { archiveBundlesToVault, loadVaultManifest, verifyVaultIntegrity } from '../vault/archive.js';
import { FtsSearchEngine } from '../vault/fts.js';

interface ModelRate {
  inputPer1M: number;
  outputPer1M: number;
  cacheReadPer1M: number;
}

const MODEL_RATES: Array<{ match: RegExp; rate: ModelRate }> = [
  { match: /opus/i, rate: { inputPer1M: 15, outputPer1M: 75, cacheReadPer1M: 1.5 } },
  { match: /sonnet/i, rate: { inputPer1M: 3, outputPer1M: 15, cacheReadPer1M: 0.3 } },
  { match: /haiku/i, rate: { inputPer1M: 0.8, outputPer1M: 4, cacheReadPer1M: 0.08 } },
  { match: /gpt-5|codex/i, rate: { inputPer1M: 2.5, outputPer1M: 10, cacheReadPer1M: 0.625 } },
  { match: /gpt-4o/i, rate: { inputPer1M: 2.5, outputPer1M: 10, cacheReadPer1M: 1.25 } },
  { match: /o3|o4/i, rate: { inputPer1M: 2, outputPer1M: 8, cacheReadPer1M: 0.5 } },
  { match: /gemini.*flash/i, rate: { inputPer1M: 0.15, outputPer1M: 0.6, cacheReadPer1M: 0.04 } },
  { match: /gemini/i, rate: { inputPer1M: 1.25, outputPer1M: 10, cacheReadPer1M: 0.31 } },
];

export function estimateCostUsd(
  model: string | undefined,
  inputTokens: number,
  outputTokens: number,
  cacheReadTokens = 0,
  customRates?: Record<string, ModelRateConfig>
): number {
  let rate: ModelRate | undefined;
  if (model && customRates && customRates[model]) {
    const cr = customRates[model];
    rate = {
      inputPer1M: cr.inputPer1M,
      outputPer1M: cr.outputPer1M,
      cacheReadPer1M: cr.cacheReadPer1M ?? 0,
    };
  }
  if (!rate) {
    rate = MODEL_RATES.find((r) => model && r.match.test(model))?.rate ?? {
      inputPer1M: 2.5,
      outputPer1M: 10,
      cacheReadPer1M: 0.5,
    };
  }
  const cost =
    (Math.max(0, inputTokens) / 1_000_000) * rate.inputPer1M +
    (Math.max(0, outputTokens) / 1_000_000) * rate.outputPer1M +
    (Math.max(0, cacheReadTokens) / 1_000_000) * rate.cacheReadPer1M;
  return Number(cost.toFixed(4));
}

export interface IndexedSessionSummary {
  id: string;
  externalId: string;
  provider: ProviderId;
  deviceId: string;
  accountLabel: string;
  title: string;
  projectPath?: string;
  gitBranch?: string;
  modelPrimary?: string;
  messageCount: number;
  userPromptCount: number;
  toolCallCount: number;
  failedToolCount: number;
  compactionCount: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCacheReadTokens: number;
  estimatedCostUsd: number;
  startedAt: string;
  lastMessageAt: string;
  lastRole: string;
  elapsedSec: number;
  mtimeMs: number;
  filePath: string;
  artifactCount: number;
}

export interface ExtractedFact {
  id: string;
  kind: 'fix' | 'compaction' | 'command';
  text: string;
  provider: ProviderId;
  sessionId: string;
  sessionTitle: string;
  projectPath?: string;
  createdAt: string;
}

export interface GalleryArtifactItem {
  id: string;
  sessionId: string;
  provider: ProviderId;
  sessionTitle: string;
  filename: string;
  kind: 'image' | 'markdown';
  filePath?: string;
  previewText?: string;
  createdAt: string;
}

interface CachedEntry {
  file: DiscoveredSessionFile;
  mtimeMs: number;
  size: number;
  bundle: SessionBundle;
  summary: IndexedSessionSummary;
  searchBlob: string;
}

function isToolFailure(text: string | undefined, status: string | undefined): boolean {
  if (status && /error|fail|canceled/i.test(status)) return true;
  if (!text) return false;
  return /\b(exit code [1-9]|command failed|traceback \(most recent call last\)|err_pnpm|syntaxerror|typeerror:)\b/i.test(
    text.slice(0, 600)
  );
}

function summarizeBundle(
  file: DiscoveredSessionFile,
  bundle: SessionBundle,
  customRates?: Record<string, ModelRateConfig>
): IndexedSessionSummary {
  const s = bundle.session;
  let userPromptCount = 0;
  let toolCallCount = 0;
  let failedToolCount = 0;
  let compactionCount = 0;

  for (const m of bundle.messages) {
    if (m.role === 'user' && m.content.trim()) userPromptCount++;
    if (m.role === 'system' && m.content.startsWith('[Compaction Summary]')) compactionCount++;
    if (m.toolCalls) {
      for (const tc of m.toolCalls) {
        if (tc.name !== 'tool_result' && tc.name !== 'function_call_output') toolCallCount++;
        if (isToolFailure(tc.output, tc.status)) failedToolCount++;
      }
    }
    if (m.role === 'tool' && !m.toolCalls?.length && isToolFailure(m.content, undefined)) {
      failedToolCount++;
    }
  }

  const lastRole = bundle.messages.length > 0 ? bundle.messages[bundle.messages.length - 1].role : 'assistant';
  const startMs = new Date(s.startedAt).getTime();
  const endMs = new Date(s.lastMessageAt).getTime();
  const elapsedSec = !Number.isNaN(startMs) && !Number.isNaN(endMs) && endMs >= startMs
    ? Math.round((endMs - startMs) / 1000)
    : 0;

  return {
    id: s.id,
    externalId: s.externalId,
    provider: s.provider,
    deviceId: s.deviceId,
    accountLabel: s.accountLabel,
    title: s.title,
    projectPath: s.projectPath,
    gitBranch: s.gitBranch,
    modelPrimary: s.modelPrimary,
    messageCount: bundle.messages.length,
    userPromptCount,
    toolCallCount,
    failedToolCount,
    compactionCount,
    totalInputTokens: s.totalInputTokens,
    totalOutputTokens: s.totalOutputTokens,
    totalCacheReadTokens: s.totalCacheReadTokens,
    estimatedCostUsd: estimateCostUsd(
      s.modelPrimary,
      s.totalInputTokens,
      s.totalOutputTokens,
      s.totalCacheReadTokens,
      customRates
    ),
    startedAt: s.startedAt,
    lastMessageAt: s.lastMessageAt,
    lastRole,
    elapsedSec,
    mtimeMs: file.mtimeMs,
    filePath: file.filePath,
    artifactCount: s.artifacts?.length ?? 0,
  };
}

function buildSearchBlob(summary: IndexedSessionSummary, messages: NormalizedMessage[]): string {
  const chunks = [
    summary.title,
    summary.projectPath || '',
    summary.gitBranch || '',
    summary.modelPrimary || '',
    summary.provider,
    summary.externalId,
  ];
  for (const m of messages) {
    if (m.content) chunks.push(m.content);
    if (m.toolCalls) {
      for (const tc of m.toolCalls) {
        chunks.push(tc.name);
        if (tc.output) chunks.push(tc.output.slice(0, 1024));
      }
    }
  }
  return chunks.join('\n').toLowerCase();
}

function pctDelta(current: number, previous: number): number | null {
  if (previous <= 0) return current > 0 ? 100 : null;
  return Math.round(((current - previous) / previous) * 100);
}

const IMAGE_EXT_RE = /\.(png|jpg|jpeg|webp|gif)$/i;

/** Only raster images may be served from /api/artifact (no SVG: it can carry script). */
export const ARTIFACT_IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.gif', '.webp'] as const;

const DEVICE_ID_RE = /^[A-Za-z0-9._-]{1,64}$/;

export function isValidDeviceId(id: string): boolean {
  return DEVICE_ID_RE.test(id) && id !== '.' && id !== '..';
}

export class ConfigValidationError extends Error {
  readonly status = 400;
  constructor(message: string) {
    super(message);
    this.name = 'ConfigValidationError';
  }
}

function pathsCaseInsensitive(): boolean {
  return process.platform === 'win32' || process.platform === 'darwin';
}

/** True when `child` is strictly inside `parent` (both already resolved/realpath'd). */
export function isPathInside(child: string, parent: string): boolean {
  const norm = (p: string) => (pathsCaseInsensitive() ? p.toLowerCase() : p);
  const c = norm(child);
  const root = norm(parent.endsWith(path.sep) ? parent : `${parent}${path.sep}`);
  return c.startsWith(root);
}

async function realpathOrNull(p: string): Promise<string | null> {
  try {
    return await fs.realpath(p);
  } catch {
    return null;
  }
}

/**
 * Validate a provider customPath from the settings UI: absolute, an existing directory, not a
 * filesystem root and not the user's home directory itself. Returns an error message or null.
 */
export function validateCustomPath(raw: unknown): string | null {
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw !== 'string') return 'customPath must be a string';
  if (!path.isAbsolute(raw)) return `customPath must be an absolute path: ${raw}`;
  let real: string;
  try {
    real = fsSync.realpathSync(raw);
    if (!fsSync.statSync(real).isDirectory()) return `customPath is not a directory: ${raw}`;
  } catch {
    return `customPath does not exist: ${raw}`;
  }
  if (path.parse(real).root === real) return `customPath cannot be a filesystem root: ${raw}`;
  let home = os.homedir();
  try {
    home = fsSync.realpathSync(home);
  } catch {
    // keep unresolved home
  }
  const same = pathsCaseInsensitive() ? real.toLowerCase() === home.toLowerCase() : real === home;
  if (same) return `customPath cannot be your home directory: ${raw}`;
  return null;
}

/** Validate the fields of a settings patch that the local server accepts. */
export function validateEditableConfigPatch(patch: Partial<MemmixConfig>): void {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    throw new ConfigValidationError('Config body must be a JSON object');
  }
  if (patch.deviceId !== undefined) {
    if (typeof patch.deviceId !== 'string') throw new ConfigValidationError('deviceId must be a string');
    const trimmed = patch.deviceId.trim();
    if (trimmed && !isValidDeviceId(trimmed)) {
      throw new ConfigValidationError('deviceId must match ^[A-Za-z0-9._-]{1,64}$ and not be "." or ".."');
    }
  }
  if (patch.providers !== undefined) {
    if (!patch.providers || typeof patch.providers !== 'object' || Array.isArray(patch.providers)) {
      throw new ConfigValidationError('providers must be an object');
    }
    for (const [pid, pc] of Object.entries(patch.providers)) {
      if (!pc || typeof pc !== 'object') throw new ConfigValidationError(`providers.${pid} must be an object`);
      const err = validateCustomPath((pc as { customPath?: unknown }).customPath);
      if (err) throw new ConfigValidationError(`providers.${pid}.${err}`);
    }
  }
}

export class LocalSessionIndex {
  private readonly cache = new Map<string, CachedEntry>();
  private readonly fts = new FtsSearchEngine();
  private lastRefreshMs = 0;
  private lastFtsEngine: 'sqlite-fts5' | 'memory' = 'memory';

  close(): void {
    this.fts.close();
  }

  async refresh(force = false): Promise<void> {
    if (!force && Date.now() - this.lastRefreshMs < 2500 && this.cache.size > 0) {
      return;
    }

    const config = await loadConfig();
    const deviceId = config?.deviceId || os.hostname().toLowerCase().replace(/[^a-z0-9-_]/g, '-');
    const activePaths = new Set<string>();
    const changedBundles: SessionBundle[] = [];

    for (const pid of ALL_PROVIDER_IDS) {
      if (config && config.providers?.[pid]?.enabled === false) continue;
      const adapter = getProviderAdapter(pid, config);
      const files = await adapter.discover();
      const accountLabel = config?.providers?.[pid]?.accountLabel || 'default';

      for (const f of files) {
        activePaths.add(f.filePath);
        const existing = this.cache.get(f.filePath);
        if (existing && existing.mtimeMs === f.mtimeMs && existing.size === f.size) {
          continue;
        }
        const parsed = await adapter
          .parse(f, { deviceId, accountLabel, redact: config?.redactSecrets ?? true })
          .catch(() => null);
        if (!parsed) continue;
        const summary = summarizeBundle(f, parsed, config?.modelRates);
        this.cache.set(f.filePath, {
          file: f,
          mtimeMs: f.mtimeMs,
          size: f.size,
          bundle: parsed,
          summary,
          searchBlob: buildSearchBlob(summary, parsed.messages),
        });
        changedBundles.push(parsed);
      }
    }

    for (const key of this.cache.keys()) {
      if (!activePaths.has(key)) this.cache.delete(key);
    }

    if (changedBundles.length > 0) {
      await archiveBundlesToVault(changedBundles).catch(() => undefined);
    }

    try {
      const allBundles = Array.from(this.cache.values()).map((e) => e.bundle);
      await this.fts.indexBundles(allBundles);
      this.lastFtsEngine = 'sqlite-fts5';
    } catch {
      this.lastFtsEngine = 'memory';
    }

    this.lastRefreshMs = Date.now();
  }

  private getSortedEntries(): CachedEntry[] {
    return Array.from(this.cache.values()).sort(
      (a, b) => new Date(b.summary.lastMessageAt).getTime() - new Date(a.summary.lastMessageAt).getTime()
    );
  }

  async getWatchRoots(): Promise<string[]> {
    const config = await loadConfig();
    return ALL_PROVIDER_IDS.map((pid) => getProviderAdapter(pid, config).getBaseDir());
  }

  /**
   * Resolve an artifact request to a real file path that is safe to serve, or null.
   * Only raster images; symlinks are resolved before the containment check; never anything
   * under MEMMIX_HOME/secrets.
   */
  async resolveAllowedArtifactPath(targetPath: string): Promise<string | null> {
    if (!targetPath || typeof targetPath !== 'string' || targetPath.includes('\0')) return null;
    const lexicalExt = path.extname(targetPath).toLowerCase();
    if (!(ARTIFACT_IMAGE_EXTENSIONS as readonly string[]).includes(lexicalExt)) return null;
    const real = await realpathOrNull(path.resolve(targetPath));
    if (!real) return null;
    const realExt = path.extname(real).toLowerCase();
    if (!(ARTIFACT_IMAGE_EXTENSIONS as readonly string[]).includes(realExt)) return null;
    try {
      if (!(await fs.stat(real)).isFile()) return null;
    } catch {
      return null;
    }

    const home = getMemmixHome();
    const secretsDirs = [path.resolve(home, 'secrets')];
    const realSecrets = await realpathOrNull(secretsDirs[0]);
    if (realSecrets) secretsDirs.push(realSecrets);
    if (secretsDirs.some((d) => isPathInside(real, d))) return null;

    const rawRoots = [home, ...(await this.getWatchRoots())];
    const roots: string[] = [];
    for (const r of rawRoots) {
      const rr = await realpathOrNull(path.resolve(r));
      if (rr && path.parse(rr).root !== rr) roots.push(rr);
    }
    return roots.some((root) => isPathInside(real, root)) ? real : null;
  }

  async isAllowedArtifactPath(targetPath: string): Promise<boolean> {
    return (await this.resolveAllowedArtifactPath(targetPath)) !== null;
  }

  async listSessions(filters: { provider?: string; project?: string; q?: string } = {}): Promise<IndexedSessionSummary[]> {
    await this.refresh();
    const q = filters.q?.trim().toLowerCase() || '';
    return this.getSortedEntries()
      .filter((e) => {
        if (filters.provider && filters.provider !== 'all' && e.summary.provider !== filters.provider) return false;
        if (filters.project && (e.summary.projectPath || 'Global / Workspace Unassigned') !== filters.project) return false;
        if (q && !e.searchBlob.includes(q)) return false;
        return true;
      })
      .map((e) => e.summary);
  }

  async getSessionDetail(id: string): Promise<(SessionBundle & { summary: IndexedSessionSummary; handoffMarkdown: string }) | null> {
    await this.refresh();
    const entry = this.getSortedEntries().find(
      (e) => e.summary.id === id || e.summary.externalId === id
    );
    if (!entry) return null;
    const handoffMarkdown = buildHandoffMarkdown(entry.bundle.session, entry.bundle.messages, 80);
    return {
      ...entry.bundle,
      summary: entry.summary,
      handoffMarkdown,
    };
  }

  async searchMessages(query: string, limit = 60): Promise<{
    query: string;
    engine: 'sqlite-fts5' | 'memory';
    totalSessionsSearched: number;
    totalMessagesSearched: number;
    elapsedMs: number;
    matches: Array<{
      sessionId: string;
      externalId: string;
      provider: ProviderId;
      title: string;
      projectPath?: string;
      messageId: string;
      role: string;
      createdAt: string;
      snippet: string;
    }>;
  }> {
    await this.refresh();
    const entries = this.getSortedEntries();
    let totalMessagesSearched = 0;
    for (const entry of entries) {
      totalMessagesSearched += entry.bundle.messages.length;
    }

    const q = query.trim().toLowerCase();
    if (!q) {
      return {
        query,
        engine: this.lastFtsEngine,
        totalSessionsSearched: entries.length,
        totalMessagesSearched,
        elapsedMs: 0,
        matches: [],
      };
    }

    const ftsRes = await this.fts.search(query, limit);
    if (ftsRes && ftsRes.matches.length > 0) {
      return {
        query,
        engine: ftsRes.engine,
        totalSessionsSearched: entries.length,
        totalMessagesSearched,
        elapsedMs: ftsRes.elapsedMs,
        matches: ftsRes.matches,
      };
    }

    // Fallback linear scan for partial punctuation substrings not matched as FTS tokens
    const t0 = performance.now();
    const matches: Array<{
      sessionId: string;
      externalId: string;
      provider: ProviderId;
      title: string;
      projectPath?: string;
      messageId: string;
      role: string;
      createdAt: string;
      snippet: string;
    }> = [];

    for (const entry of entries) {
      if (!entry.searchBlob.includes(q)) continue;
      for (const m of entry.bundle.messages) {
        const text = m.content || '';
        const idx = text.toLowerCase().indexOf(q);
        if (idx !== -1) {
          const start = Math.max(0, idx - 70);
          const end = Math.min(text.length, idx + q.length + 130);
          const snippet = `${start > 0 ? '...' : ''}${text.slice(start, end)}${end < text.length ? '...' : ''}`;
          matches.push({
            sessionId: entry.summary.id,
            externalId: entry.summary.externalId,
            provider: entry.summary.provider,
            title: entry.summary.title,
            projectPath: entry.summary.projectPath,
            messageId: m.id,
            role: m.role,
            createdAt: m.createdAt,
            snippet,
          });
          if (matches.length >= limit) break;
        }
      }
      if (matches.length >= limit) break;
    }

    return {
      query,
      engine: ftsRes ? ftsRes.engine : 'memory',
      totalSessionsSearched: entries.length,
      totalMessagesSearched,
      elapsedMs: Number((performance.now() - t0).toFixed(2)),
      matches,
    };
  }

  async getProjects(): Promise<Array<{
    projectPath: string;
    name: string;
    sessionCount: number;
    messageCount: number;
    totalTokens: number;
    estimatedCostUsd: number;
    providers: ProviderId[];
    lastActiveAt: string;
    latestSessionId: string;
  }>> {
    await this.refresh();
    const map = new Map<
      string,
      {
        projectPath: string;
        name: string;
        sessionCount: number;
        messageCount: number;
        totalTokens: number;
        estimatedCostUsd: number;
        providers: Set<ProviderId>;
        lastActiveAt: string;
        latestSessionId: string;
      }
    >();

    for (const entry of this.getSortedEntries()) {
      const s = entry.summary;
      const key = s.projectPath || 'Global / Workspace Unassigned';
      const existing = map.get(key);
      const parts = key.split(/[\\/]/).filter(Boolean);
      const name = parts[parts.length - 1] || key;
      if (!existing) {
        map.set(key, {
          projectPath: key,
          name,
          sessionCount: 1,
          messageCount: s.messageCount,
          totalTokens: s.totalInputTokens + s.totalOutputTokens,
          estimatedCostUsd: s.estimatedCostUsd,
          providers: new Set([s.provider]),
          lastActiveAt: s.lastMessageAt,
          latestSessionId: s.id,
        });
      } else {
        existing.sessionCount += 1;
        existing.messageCount += s.messageCount;
        existing.totalTokens += s.totalInputTokens + s.totalOutputTokens;
        existing.estimatedCostUsd = Number((existing.estimatedCostUsd + s.estimatedCostUsd).toFixed(4));
        existing.providers.add(s.provider);
      }
    }

    return Array.from(map.values()).map((p) => ({
      ...p,
      providers: Array.from(p.providers),
    }));
  }

  async getFacts(limit = 120): Promise<ExtractedFact[]> {
    await this.refresh();
    const facts: ExtractedFact[] = [];
    const seen = new Set<string>();
    const fixRe = /\b(fixed|resolved|root cause|switched to|migrated|upgraded|workaround|solution|because|fixed by|note:|important:)\b/i;

    for (const entry of this.getSortedEntries()) {
      const s = entry.summary;
      for (const m of entry.bundle.messages) {
        if (m.role === 'system' && m.content.startsWith('[Compaction Summary]')) {
          const clean = m.content.replace(/^\[Compaction Summary\]\s*/i, '').trim();
          const lines = clean.split(/\r?\n/).filter((l) => l.trim().length > 18).slice(0, 4);
          for (const line of lines) {
            const text = line.replace(/^[-*#>\s]+/, '').trim();
            const key = text.toLowerCase().slice(0, 100);
            if (text.length < 18 || seen.has(key)) continue;
            seen.add(key);
            facts.push({
              id: `${s.id}:comp:${facts.length}`,
              kind: 'compaction',
              text: text.slice(0, 260),
              provider: s.provider,
              sessionId: s.id,
              sessionTitle: s.title,
              projectPath: s.projectPath,
              createdAt: m.createdAt,
            });
          }
        } else if (m.role === 'assistant' && m.content) {
          const lines = m.content.split(/\r?\n/);
          for (const line of lines) {
            const trimmed = line.replace(/^[-*>\s]+/, '').trim();
            if (trimmed.length < 24 || trimmed.length > 280) continue;
            if (!fixRe.test(trimmed)) continue;
            const key = trimmed.toLowerCase().slice(0, 100);
            if (seen.has(key)) continue;
            seen.add(key);
            facts.push({
              id: `${s.id}:fix:${facts.length}`,
              kind: 'fix',
              text: trimmed,
              provider: s.provider,
              sessionId: s.id,
              sessionTitle: s.title,
              projectPath: s.projectPath,
              createdAt: m.createdAt,
            });
            if (facts.length >= limit) return facts;
          }
        }

        if (m.toolCalls) {
          for (const tc of m.toolCalls) {
            if (!/bash|run_command|shell|exec/i.test(tc.name)) continue;
            const cmd =
              typeof tc.input === 'string'
                ? tc.input
                : tc.input && typeof tc.input === 'object'
                  ? String(
                      (tc.input as { command?: string; CommandLine?: string; cmd?: string }).command ||
                        (tc.input as { CommandLine?: string }).CommandLine ||
                        (tc.input as { cmd?: string }).cmd ||
                        ''
                    )
                  : '';
            const trimmedCmd = cmd.trim();
            if (trimmedCmd.length < 6 || isToolFailure(tc.output, tc.status)) continue;
            const key = `cmd:${trimmedCmd.toLowerCase().slice(0, 90)}`;
            if (seen.has(key)) continue;
            seen.add(key);
            facts.push({
              id: `${s.id}:cmd:${facts.length}`,
              kind: 'command',
              text: trimmedCmd.slice(0, 220),
              provider: s.provider,
              sessionId: s.id,
              sessionTitle: s.title,
              projectPath: s.projectPath,
              createdAt: m.createdAt,
            });
            if (facts.length >= limit) return facts;
          }
        }
      }
      if (facts.length >= limit) break;
    }

    return facts;
  }

  async getGallery(limit = 80): Promise<GalleryArtifactItem[]> {
    await this.refresh();
    const items: GalleryArtifactItem[] = [];
    const seenPaths = new Set<string>();

    for (const entry of this.getSortedEntries()) {
      const s = entry.summary;
      const artDir = entry.file.artifactsDir;
      if (artDir) {
        try {
          const entries = await fs.readdir(artDir, { withFileTypes: true });
          for (const e of entries) {
            if (!e.isFile()) continue;
            const full = path.join(artDir, e.name);
            if (seenPaths.has(full)) continue;
            if (IMAGE_EXT_RE.test(e.name)) {
              seenPaths.add(full);
              items.push({
                id: `img:${s.id}:${e.name}`,
                sessionId: s.id,
                provider: s.provider,
                sessionTitle: s.title,
                filename: e.name,
                kind: 'image',
                filePath: full,
                createdAt: s.lastMessageAt,
              });
            }
          }
        } catch {
          // ignore unreadable artifact dir
        }
      }

      if (entry.bundle.session.artifacts) {
        for (const art of entry.bundle.session.artifacts) {
          items.push({
            id: `md:${s.id}:${art.filename}`,
            sessionId: s.id,
            provider: s.provider,
            sessionTitle: s.title,
            filename: art.filename,
            kind: 'markdown',
            previewText: art.content.slice(0, 500),
            createdAt: art.updatedAt || s.lastMessageAt,
          });
        }
      }
      if (items.length >= limit) break;
    }

    return items.slice(0, limit);
  }

  async getOverview(range: '1' | '7' | '30' | 'all' = '7') {
    await this.refresh();
    const [config, state, detectedProviders, vaultManifest] = await Promise.all([
      loadConfig(),
      loadSyncState(),
      detectAllProviders(configOrNull(await loadConfig())),
      loadVaultManifest(),
    ]);

    const entries = this.getSortedEntries();
    const nowMs = Date.now();
    const windowMs = (range === 'all' ? 36500 : Number(range)) * 86_400_000;
    const cutoffMs = nowMs - windowMs;
    const prevCutoffMs = cutoffMs - windowMs;

    const inRange = entries.filter((e) => new Date(e.summary.lastMessageAt).getTime() >= cutoffMs);
    const inPrevRange =
      range === 'all'
        ? []
        : entries.filter((e) => {
            const t = new Date(e.summary.lastMessageAt).getTime();
            return t >= prevCutoffMs && t < cutoffMs;
          });

    const sumWindow = (list: CachedEntry[]) => {
      let turns = 0;
      let input = 0;
      let output = 0;
      let cache = 0;
      let cost = 0;
      let tools = 0;
      let failed = 0;
      let compactions = 0;
      for (const e of list) {
        const s = e.summary;
        turns += s.userPromptCount;
        input += s.totalInputTokens;
        output += s.totalOutputTokens;
        cache += s.totalCacheReadTokens;
        cost += s.estimatedCostUsd;
        tools += s.toolCallCount;
        failed += s.failedToolCount;
        compactions += s.compactionCount;
      }
      return {
        sessions: list.length,
        turns,
        input,
        output,
        totalTokens: input + output,
        cache,
        cost: Number(cost.toFixed(2)),
        tools,
        failed,
        compactions,
      };
    };

    const cur = sumWindow(inRange);
    const prev = sumWindow(inPrevRange);

    const modelAgg = new Map<string, { model: string; sessions: number; tokens: number; costUsd: number }>();
    const providerAgg = new Map<ProviderId, { provider: ProviderId; sessions: number; tokens: number; costUsd: number }>();
    const projectAgg = new Map<string, { name: string; projectPath: string; sessions: number; messages: number; tokens: number; costUsd: number }>();
    const toolAgg = new Map<string, { name: string; count: number; failures: number }>();
    const dayBuckets = new Map<string, { day: string; sessions: number; tokens: number; messages: number }>();
    const hourBuckets = Array.from({ length: 24 }, (_, hour) => ({ hour, messages: 0 }));

    for (const entry of inRange) {
      const s = entry.summary;

      const modelKey = s.modelPrimary || 'unknown-model';
      const mItem = modelAgg.get(modelKey) ?? { model: modelKey, sessions: 0, tokens: 0, costUsd: 0 };
      mItem.sessions += 1;
      mItem.tokens += s.totalInputTokens + s.totalOutputTokens;
      mItem.costUsd = Number((mItem.costUsd + s.estimatedCostUsd).toFixed(4));
      modelAgg.set(modelKey, mItem);

      const pItem = providerAgg.get(s.provider) ?? { provider: s.provider, sessions: 0, tokens: 0, costUsd: 0 };
      pItem.sessions += 1;
      pItem.tokens += s.totalInputTokens + s.totalOutputTokens;
      pItem.costUsd = Number((pItem.costUsd + s.estimatedCostUsd).toFixed(4));
      providerAgg.set(s.provider, pItem);

      const projKey = s.projectPath || 'Global / Workspace Unassigned';
      const parts = projKey.split(/[\\/]/).filter(Boolean);
      const projName = parts[parts.length - 1] || projKey;
      const prItem = projectAgg.get(projKey) ?? {
        name: projName,
        projectPath: projKey,
        sessions: 0,
        messages: 0,
        tokens: 0,
        costUsd: 0,
      };
      prItem.sessions += 1;
      prItem.messages += s.messageCount;
      prItem.tokens += s.totalInputTokens + s.totalOutputTokens;
      prItem.costUsd = Number((prItem.costUsd + s.estimatedCostUsd).toFixed(4));
      projectAgg.set(projKey, prItem);

      const dayKey = s.lastMessageAt.slice(0, 10);
      const dItem = dayBuckets.get(dayKey) ?? { day: dayKey, sessions: 0, tokens: 0, messages: 0 };
      dItem.sessions += 1;
      dItem.tokens += s.totalInputTokens + s.totalOutputTokens;
      dItem.messages += s.messageCount;
      dayBuckets.set(dayKey, dItem);

      for (const msg of entry.bundle.messages) {
        const dt = new Date(msg.createdAt);
        if (!Number.isNaN(dt.getTime()) && nowMs - dt.getTime() <= 86_400_000) {
          hourBuckets[dt.getHours()].messages += 1;
        }
        if (msg.toolCalls) {
          for (const tc of msg.toolCalls) {
            if (tc.name === 'tool_result' || tc.name === 'function_call_output') continue;
            const tItem = toolAgg.get(tc.name) ?? { name: tc.name, count: 0, failures: 0 };
            tItem.count += 1;
            if (isToolFailure(tc.output, tc.status)) tItem.failures += 1;
            toolAgg.set(tc.name, tItem);
          }
        }
      }
    }

    const liveNow = entries
      .filter((e) => nowMs - e.mtimeMs <= 30 * 60_000)
      .slice(0, 3)
      .map((e) => {
        const recent = nowMs - e.mtimeMs <= 5 * 60_000;
        const status = e.summary.lastRole === 'assistant' ? 'waiting for you' : recent ? 'running' : 'recent';
        return {
          ...e.summary,
          isLive: recent,
          status,
        };
      });

    const activeOrLatest =
      liveNow.length > 0
        ? liveNow
        : entries.slice(0, 3).map((e) => ({
            ...e.summary,
            isLive: false,
            status: e.summary.lastRole === 'assistant' ? 'waiting for you' : 'recent',
          }));

    const seenProjects = new Set<string>();
    const continueList: IndexedSessionSummary[] = [];
    for (const entry of entries) {
      const projKey = `${entry.summary.provider}:${entry.summary.projectPath || entry.summary.externalId}`;
      if (seenProjects.has(projKey)) continue;
      seenProjects.add(projKey);
      continueList.push(entry.summary);
      if (continueList.length >= 6) break;
    }

    const attention: Array<{ severity: 'info' | 'warn'; title: string; detail: string; actionView: string }> = [];
    if (!config) {
      attention.push({
        severity: 'warn',
        title: 'Remote sync storage not configured yet',
        detail: 'Run memmix init in your terminal to enable multi-laptop GitHub / MongoDB / PostgreSQL sync.',
        actionView: 'vault',
      });
    } else if (!state.lastSyncAt || nowMs - new Date(state.lastSyncAt).getTime() > 24 * 3600_000) {
      attention.push({
        severity: 'info',
        title: 'Pending local chats ready to sync',
        detail: state.lastSyncAt
          ? `Last synced ${new Date(state.lastSyncAt).toLocaleString()}. Click Sync Now in Vault.`
          : 'No remote sync recorded yet. Click Sync Now in Vault.',
        actionView: 'vault',
      });
    }

    const lastVerMs = vaultManifest.lastVerifiedAt ? new Date(vaultManifest.lastVerifiedAt).getTime() : 0;
    if (vaultManifest.blobCount > 0 && (!lastVerMs || nowMs - lastVerMs > 7 * 86_400_000 || vaultManifest.lastVerifyOk === false)) {
      attention.push({
        severity: vaultManifest.lastVerifyOk === false ? 'warn' : 'info',
        title:
          vaultManifest.lastVerifyOk === false
            ? 'Local vault integrity check reported errors'
            : 'Local vault has not been verified recently',
        detail: 'Open Vault & Sync and run Verify Integrity to check all SHA-256 blobs and ledger hashes.',
        actionView: 'vault',
      });
    }

    if (cur.failed > 0) {
      attention.push({
        severity: 'warn',
        title: `${cur.failed} failed tool calls in selected window`,
        detail: 'Inspect tool outputs inside Sessions to review errors across bash/MCP tools.',
        actionView: 'sessions',
      });
    }

    for (const dp of detectedProviders) {
      if (!dp.detected && !['chatgpt', 'claude-web'].includes(dp.provider)) {
        attention.push({
          severity: 'info',
          title: `${dp.displayName} folder not found`,
          detail: `Looked in ${dp.baseDir}`,
          actionView: 'settings',
        });
      }
    }

    return {
      range,
      deviceId: config?.deviceId || os.hostname().toLowerCase().replace(/[^a-z0-9-_]/g, '-'),
      liveNow: activeOrLatest,
      stats: {
        sessions: cur.sessions,
        totalArchiveSessions: entries.length,
        userTurns: cur.turns,
        totalTokens: cur.totalTokens,
        inputTokens: cur.input,
        outputTokens: cur.output,
        cacheReadTokens: cur.cache,
        estimatedCostUsd: cur.cost,
        toolCalls: cur.tools,
        failedTools: cur.failed,
        compactions: cur.compactions,
        deltas:
          range === 'all'
            ? null
            : {
                sessions: pctDelta(cur.sessions, prev.sessions),
                userTurns: pctDelta(cur.turns, prev.turns),
                totalTokens: pctDelta(cur.totalTokens, prev.totalTokens),
                estimatedCostUsd: pctDelta(cur.cost, prev.cost),
                toolCalls: pctDelta(cur.tools, prev.tools),
                failedTools: pctDelta(cur.failed, prev.failed),
              },
      },
      continueList,
      spendByModel: Array.from(modelAgg.values()).sort((a, b) => b.costUsd - a.costUsd).slice(0, 8),
      spendByProvider: Array.from(providerAgg.values()).sort((a, b) => b.costUsd - a.costUsd),
      spendByProject: Array.from(projectAgg.values()).sort((a, b) => b.costUsd - a.costUsd).slice(0, 8),
      mostActiveProjects: Array.from(projectAgg.values()).sort((a, b) => b.messages - a.messages).slice(0, 6),
      topTools: Array.from(toolAgg.values()).sort((a, b) => b.count - a.count).slice(0, 8),
      dailyActivity: Array.from(dayBuckets.values()).sort((a, b) => a.day.localeCompare(b.day)).slice(-14),
      hourlyActivity: hourBuckets,
      attention,
      sources: detectedProviders,
      vault: {
        initialized: Boolean(config),
        storage: config?.storage || 'local-only',
        redactSecrets: config?.redactSecrets ?? true,
        credentialBackend: detectCredentialBackend(),
        lastSyncAt: state.lastSyncAt || null,
        trackedFiles: Object.keys(state.files).length,
        configPath: getConfigPath(),
        statePath: getStatePath(),
        vaultDir: getVaultDir(),
        blobCount: vaultManifest.blobCount,
        ledgerCount: vaultManifest.ledgerCount,
        lastVerifiedAt: vaultManifest.lastVerifiedAt || null,
        lastVerifyOk: vaultManifest.lastVerifyOk ?? null,
        ftsEngine: this.lastFtsEngine,
        config,
      },
    };
  }

  async verifyVault() {
    return verifyVaultIntegrity();
  }

  async getEditableConfig(): Promise<MemmixConfig> {
    return (await loadConfig()) ?? createDefaultConfig();
  }

  async saveEditableConfig(patch: Partial<MemmixConfig>): Promise<MemmixConfig> {
    validateEditableConfigPatch(patch);
    const base = (await loadConfig()) ?? createDefaultConfig();
    const next: MemmixConfig = {
      ...base,
      deviceId: typeof patch.deviceId === 'string' && patch.deviceId.trim() ? patch.deviceId.trim() : base.deviceId,
      redactSecrets: typeof patch.redactSecrets === 'boolean' ? patch.redactSecrets : base.redactSecrets,
      theme: patch.theme === 'light' || patch.theme === 'dark' ? patch.theme : base.theme,
      providers: patch.providers ? { ...base.providers, ...patch.providers } : base.providers,
      modelRates: patch.modelRates ?? base.modelRates,
    };
    await saveConfig(next);
    await this.refresh(true);
    return next;
  }
}

function configOrNull(c: MemmixConfig | null): MemmixConfig | null {
  return c;
}
