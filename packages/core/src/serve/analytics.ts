import os from 'node:os';
import { getConfigPath, getStatePath, loadConfig, loadSyncState } from '../config.js';
import { detectCredentialBackend } from '../credentials.js';
import { buildHandoffMarkdown } from '../handoff.js';
import { detectAllProviders, getProviderAdapter } from '../providers/index.js';
import type { DiscoveredSessionFile, NormalizedMessage, NormalizedSession, ProviderId, SessionBundle } from '../types.js';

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
  { match: /o3|o4/i, rate: { inputPer1M: 2, outputPer1M: 8, cacheReadPer1M: 0.5 } },
  { match: /gemini.*flash/i, rate: { inputPer1M: 0.15, outputPer1M: 0.6, cacheReadPer1M: 0.04 } },
  { match: /gemini/i, rate: { inputPer1M: 1.25, outputPer1M: 10, cacheReadPer1M: 0.31 } },
];

export function estimateCostUsd(
  model: string | undefined,
  inputTokens: number,
  outputTokens: number,
  cacheReadTokens = 0
): number {
  const entry = MODEL_RATES.find((r) => model && r.match.test(model));
  const rate = entry?.rate ?? { inputPer1M: 2.5, outputPer1M: 10, cacheReadPer1M: 0.5 };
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
  mtimeMs: number;
  filePath: string;
  artifactCount: number;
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

function summarizeBundle(file: DiscoveredSessionFile, bundle: SessionBundle): IndexedSessionSummary {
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
    estimatedCostUsd: estimateCostUsd(s.modelPrimary, s.totalInputTokens, s.totalOutputTokens, s.totalCacheReadTokens),
    startedAt: s.startedAt,
    lastMessageAt: s.lastMessageAt,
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

export class LocalSessionIndex {
  private readonly cache = new Map<string, CachedEntry>();
  private lastRefreshMs = 0;

  async refresh(force = false): Promise<void> {
    if (!force && Date.now() - this.lastRefreshMs < 3000 && this.cache.size > 0) {
      return;
    }

    const config = await loadConfig();
    const deviceId = config?.deviceId || os.hostname().toLowerCase().replace(/[^a-z0-9-_]/g, '-');
    const providers: ProviderId[] = ['antigravity', 'claude-code', 'codex'];
    const activePaths = new Set<string>();

    for (const pid of providers) {
      const adapter = getProviderAdapter(pid, config);
      const files = await adapter.discover();
      const accountLabel = config?.providers[pid]?.accountLabel || 'default';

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
        const summary = summarizeBundle(f, parsed);
        this.cache.set(f.filePath, {
          file: f,
          mtimeMs: f.mtimeMs,
          size: f.size,
          bundle: parsed,
          summary,
          searchBlob: buildSearchBlob(summary, parsed.messages),
        });
      }
    }

    for (const key of this.cache.keys()) {
      if (!activePaths.has(key)) this.cache.delete(key);
    }

    this.lastRefreshMs = Date.now();
  }

  private getSortedEntries(): CachedEntry[] {
    return Array.from(this.cache.values()).sort(
      (a, b) => new Date(b.summary.lastMessageAt).getTime() - new Date(a.summary.lastMessageAt).getTime()
    );
  }

  async listSessions(filters: { provider?: string; project?: string; q?: string } = {}): Promise<IndexedSessionSummary[]> {
    await this.refresh();
    const q = filters.q?.trim().toLowerCase();
    return this.getSortedEntries()
      .filter((e) => {
        if (filters.provider && filters.provider !== 'all' && e.summary.provider !== filters.provider) return false;
        if (filters.project && (e.summary.projectPath || 'Unassigned') !== filters.project) return false;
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
    const t0 = performance.now();
    const q = query.trim().toLowerCase();
    const entries = this.getSortedEntries();
    let totalMessagesSearched = 0;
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
      totalMessagesSearched += entry.bundle.messages.length;
      if (!q) continue;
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

  async getOverview(range: '1' | '7' | '30' | 'all' = '7') {
    await this.refresh();
    const [config, state, detectedProviders] = await Promise.all([
      loadConfig(),
      loadSyncState(),
      detectAllProviders(),
    ]);

    const entries = this.getSortedEntries();
    const nowMs = Date.now();
    const days = range === 'all' ? 36500 : Number(range);
    const cutoffMs = nowMs - days * 86_400_000;

    const inRange = entries.filter((e) => new Date(e.summary.lastMessageAt).getTime() >= cutoffMs);
    const recentSessions = inRange.map((e) => e.summary);

    let totalTurns = 0;
    let totalInput = 0;
    let totalOutput = 0;
    let totalCache = 0;
    let totalCost = 0;
    let totalToolCalls = 0;
    let totalFailedTools = 0;
    let totalCompactions = 0;

    const modelAgg = new Map<string, { model: string; sessions: number; tokens: number; costUsd: number }>();
    const providerAgg = new Map<ProviderId, { provider: ProviderId; sessions: number; tokens: number; costUsd: number }>();
    const toolAgg = new Map<string, { name: string; count: number; failures: number }>();
    const dayBuckets = new Map<string, { day: string; sessions: number; tokens: number; messages: number }>();
    const hourBuckets = Array.from({ length: 24 }, (_, hour) => ({ hour, messages: 0 }));

    for (const entry of inRange) {
      const s = entry.summary;
      totalTurns += s.userPromptCount;
      totalInput += s.totalInputTokens;
      totalOutput += s.totalOutputTokens;
      totalCache += s.totalCacheReadTokens;
      totalCost += s.estimatedCostUsd;
      totalToolCalls += s.toolCallCount;
      totalFailedTools += s.failedToolCount;
      totalCompactions += s.compactionCount;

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
      .map((e) => ({
        ...e.summary,
        isLive: nowMs - e.mtimeMs <= 5 * 60_000,
      }));

    const activeOrLatest =
      liveNow.length > 0
        ? liveNow
        : entries.slice(0, 3).map((e) => ({ ...e.summary, isLive: false }));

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
        title: 'Backup storage not configured yet',
        detail: 'Run `memmix init` to enable conflict-free GitHub / MongoDB / PostgreSQL sync across devices.',
        actionView: 'vault',
      });
    } else if (!state.lastSyncAt || nowMs - new Date(state.lastSyncAt).getTime() > 24 * 3600_000) {
      attention.push({
        severity: 'info',
        title: 'Pending local chats ready to sync',
        detail: state.lastSyncAt
          ? `Last synced ${new Date(state.lastSyncAt).toLocaleString()}. Click Sync Now to back up recent sessions.`
          : 'No cloud/GitHub sync recorded yet. Click Sync Now in Vault.',
        actionView: 'vault',
      });
    }
    if (totalFailedTools > 0) {
      attention.push({
        severity: 'warn',
        title: `${totalFailedTools} failed tool calls in selected window`,
        detail: 'Inspect tool outputs inside Sessions to review errors across bash/MCP tools.',
        actionView: 'sessions',
      });
    }
    for (const dp of detectedProviders) {
      if (!dp.detected) {
        attention.push({
          severity: 'info',
          title: `${dp.displayName} folder not found`,
          detail: `Looked in ${dp.baseDir}`,
          actionView: 'vault',
        });
      }
    }

    return {
      range,
      deviceId: config?.deviceId || os.hostname().toLowerCase().replace(/[^a-z0-9-_]/g, '-'),
      liveNow: activeOrLatest,
      stats: {
        sessions: recentSessions.length,
        totalArchiveSessions: entries.length,
        userTurns: totalTurns,
        totalTokens: totalInput + totalOutput,
        inputTokens: totalInput,
        outputTokens: totalOutput,
        cacheReadTokens: totalCache,
        estimatedCostUsd: Number(totalCost.toFixed(2)),
        toolCalls: totalToolCalls,
        failedTools: totalFailedTools,
        compactions: totalCompactions,
      },
      continueList,
      spendByModel: Array.from(modelAgg.values()).sort((a, b) => b.costUsd - a.costUsd).slice(0, 8),
      spendByProvider: Array.from(providerAgg.values()).sort((a, b) => b.costUsd - a.costUsd),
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
        config,
      },
    };
  }
}
