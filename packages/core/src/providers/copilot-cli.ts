import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { sanitizeText } from '../redact.js';
import type {
  DiscoveredSessionFile,
  NormalizedMessage,
  NormalizedToolCall,
  ProviderAdapter,
  ProviderDetectionResult,
  SessionBundle,
} from '../types.js';
import { computeContentHash, deriveTitle, fileExists, readJsonlLines, sanitizeTitle, sanitizeToolCalls } from './utils.js';

interface CopilotEventLine {
  type?: string;
  role?: string;
  id?: string;
  timestamp?: string;
  data?: {
    content?: string;
    prompt?: string;
    message?: string;
    cwd?: string;
    workingDirectory?: string;
    branch?: string;
    model?: string;
    toolName?: string;
    arguments?: unknown;
    result?: unknown;
    error?: string;
    usage?: { inputTokens?: number; outputTokens?: number; cacheReadTokens?: number };
  };
  content?: string;
  model?: string;
}

export class CopilotCliProvider implements ProviderAdapter {
  readonly id = 'copilot-cli' as const;
  readonly displayName = 'GitHub Copilot CLI';
  private readonly customPath?: string;

  constructor(customPath?: string) {
    this.customPath = customPath;
  }

  getBaseDir(): string {
    return this.customPath || process.env.COPILOT_HOME || path.join(os.homedir(), '.copilot');
  }

  async detect(): Promise<ProviderDetectionResult> {
    const baseDir = this.getBaseDir();
    const exists = await fileExists(baseDir);
    const files = exists ? await this.discover() : [];
    return {
      provider: this.id,
      displayName: this.displayName,
      detected: exists && files.length > 0,
      baseDir,
      sessionCount: files.length,
    };
  }

  async discover(): Promise<DiscoveredSessionFile[]> {
    const baseDir = this.getBaseDir();
    const subDirs = [
      path.join(baseDir, 'session-state'),
      path.join(baseDir, 'sessions'),
      path.join(baseDir, 'history'),
      baseDir,
    ];
    const seen = new Set<string>();
    const results: DiscoveredSessionFile[] = [];

    const walk = async (dir: string, depth: number): Promise<void> => {
      if (depth > 3) return;
      let entries;
      try {
        entries = await fs.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }

      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name === 'logs' || entry.name === 'cache') continue;
          await walk(full, depth + 1);
          continue;
        }
        if (!entry.isFile() || seen.has(full)) continue;
        if (!entry.name.endsWith('.jsonl') && !entry.name.endsWith('.json')) continue;
        if (entry.name === 'config.json' || entry.name === 'mcp-config.json') continue;

        try {
          const st = await fs.stat(full);
          if (st.size === 0) continue;
          seen.add(full);
          const externalId = entry.name.replace(/\.jsonl?$/, '');
          results.push({
            provider: this.id,
            externalId,
            filePath: full,
            mtimeMs: st.mtimeMs,
            size: st.size,
          });
        } catch {
          // ignore
        }
      }
    };

    for (const d of subDirs) {
      await walk(d, 0);
    }
    return results.sort((a, b) => b.mtimeMs - a.mtimeMs);
  }

  async parse(
    file: DiscoveredSessionFile,
    options: { deviceId: string; accountLabel: string; redact: boolean }
  ): Promise<SessionBundle | null> {
    const lines: CopilotEventLine[] = file.filePath.endsWith('.jsonl')
      ? await readJsonlLines<CopilotEventLine>(file.filePath)
      : (() => [])();

    if (!file.filePath.endsWith('.jsonl')) {
      try {
        const raw = await fs.readFile(file.filePath, 'utf8');
        const parsed = JSON.parse(raw) as CopilotEventLine[] | { events?: CopilotEventLine[]; messages?: CopilotEventLine[] };
        if (Array.isArray(parsed)) lines.push(...parsed);
        else if (Array.isArray(parsed.events)) lines.push(...parsed.events);
        else if (Array.isArray(parsed.messages)) lines.push(...parsed.messages);
      } catch {
        return null;
      }
    }

    if (lines.length === 0) return null;

    const scrub = (s: string): string => sanitizeText(s, { redact: options.redact });
    const sessionId = `${this.id}:${options.deviceId}:${file.externalId}`;
    const fallbackIso = new Date(file.mtimeMs).toISOString();

    let projectPath: string | undefined;
    let gitBranch: string | undefined;
    let modelPrimary: string | undefined;
    let firstUserText: string | undefined;
    let totalInput = 0;
    let totalOutput = 0;
    let totalCache = 0;
    const messages: NormalizedMessage[] = [];

    for (let i = 0; i < lines.length; i += 1) {
      const ev = lines[i];
      const t = (ev.type || ev.role || '').toLowerCase();
      if (ev.data?.cwd || ev.data?.workingDirectory) {
        projectPath = ev.data.cwd || ev.data.workingDirectory;
      }
      if (ev.data?.branch) gitBranch = ev.data.branch;
      if (ev.data?.model || ev.model) modelPrimary = ev.data?.model || ev.model || modelPrimary;

      if (ev.data?.usage) {
        totalInput += ev.data.usage.inputTokens ?? 0;
        totalOutput += ev.data.usage.outputTokens ?? 0;
        totalCache += ev.data.usage.cacheReadTokens ?? 0;
      }

      if (t === 'session.start' || t === 'session_start' || t === 'assistant.turn_start') continue;

      if (t.includes('tool.execution')) {
        const tc: NormalizedToolCall = {
          name: ev.data?.toolName || 'tool',
          status: ev.data?.error ? 'error' : 'ok',
          input: ev.data?.arguments,
          output: ev.data?.error
            ? scrub(ev.data.error)
            : ev.data?.result !== undefined
              ? scrub(typeof ev.data.result === 'string' ? ev.data.result : JSON.stringify(ev.data.result))
              : undefined,
        };
        messages.push({
          id: ev.id || `${sessionId}:m:${messages.length}`,
          sessionId,
          sequenceIndex: messages.length,
          role: 'tool',
          content: '',
          toolCalls: [tc],
          createdAt: ev.timestamp || fallbackIso,
        });
        continue;
      }

      const text = ev.data?.content || ev.data?.prompt || ev.data?.message || ev.content || '';
      if (!text.trim()) continue;

      const role =
        t === 'user' || t === 'user.message' || t === 'human'
          ? 'user'
          : t === 'system'
            ? 'system'
            : 'assistant';
      const clean = scrub(text.trim());
      if (role === 'user' && !firstUserText) firstUserText = clean;

      messages.push({
        id: ev.id || `${sessionId}:m:${messages.length}`,
        sessionId,
        sequenceIndex: messages.length,
        role,
        content: clean,
        model: ev.data?.model || ev.model,
        createdAt: ev.timestamp || fallbackIso,
      });
    }

    if (messages.length === 0) return null;

    const startedAt = messages[0].createdAt;
    const lastMessageAt = messages[messages.length - 1].createdAt;
    for (const m of messages) m.toolCalls = sanitizeToolCalls(m.toolCalls, options.redact);
    const title = sanitizeTitle(deriveTitle(firstUserText, `Copilot CLI ${file.externalId.slice(0, 12)}`), options.redact);
    const contentHash = computeContentHash(messages, options.redact, { title });

    return {
      session: {
        id: sessionId,
        externalId: file.externalId,
        provider: this.id,
        deviceId: options.deviceId,
        accountLabel: options.accountLabel,
        title,
        projectPath,
        gitBranch,
        modelPrimary: modelPrimary || 'copilot-cli',
        messageCount: messages.length,
        totalInputTokens: totalInput,
        totalOutputTokens: totalOutput,
        totalCacheReadTokens: totalCache,
        startedAt,
        lastMessageAt,
        sourceFile: file.filePath,
        contentHash,
      },
      messages,
    };
  }
}
