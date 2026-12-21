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
import { computeContentHash, deriveTitle, fileExists, sanitizeTitle, sanitizeToolCalls } from './utils.js';

interface GeminiCliMessage {
  id?: string;
  timestamp?: string;
  type?: string;
  role?: string;
  content?: string | Array<{ text?: string }>;
  thoughts?: Array<{ subject?: string; description?: string }>;
  toolCalls?: Array<{
    id?: string;
    name?: string;
    args?: unknown;
    status?: string;
    resultDisplay?: string;
    result?: unknown;
  }>;
  model?: string;
  tokens?: {
    input?: number;
    output?: number;
    cached?: number;
    thoughts?: number;
  };
}

interface GeminiCliSessionFile {
  sessionId?: string;
  projectHash?: string;
  startTime?: string;
  lastUpdated?: string;
  cwd?: string;
  messages?: GeminiCliMessage[];
}

export class GeminiCliProvider implements ProviderAdapter {
  readonly id = 'gemini-cli' as const;
  readonly displayName = 'Gemini CLI';
  private readonly customPath?: string;

  constructor(customPath?: string) {
    this.customPath = customPath;
  }

  getBaseDir(): string {
    return this.customPath || process.env.GEMINI_CLI_HOME || path.join(os.homedir(), '.gemini', 'tmp');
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
    const results: DiscoveredSessionFile[] = [];

    const walk = async (dir: string, depth: number): Promise<void> => {
      if (depth > 4) return;
      let entries;
      try {
        entries = await fs.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }

      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          await walk(full, depth + 1);
          continue;
        }
        if (!entry.isFile()) continue;
        if (!/^session-.*\.json$/.test(entry.name)) continue;

        try {
          const st = await fs.stat(full);
          if (st.size === 0) continue;
          const externalId = entry.name.replace(/\.json$/, '');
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

    await walk(baseDir, 0);
    return results.sort((a, b) => b.mtimeMs - a.mtimeMs);
  }

  async parse(
    file: DiscoveredSessionFile,
    options: { deviceId: string; accountLabel: string; redact: boolean }
  ): Promise<SessionBundle | null> {
    const raw = await fs.readFile(file.filePath, 'utf8');
    let parsed: GeminiCliSessionFile;
    try {
      parsed = JSON.parse(raw) as GeminiCliSessionFile;
    } catch {
      return null;
    }

    const scrub = (s: string): string => sanitizeText(s, { redact: options.redact });
    const sessionId = `${this.id}:${options.deviceId}:${file.externalId}`;
    const fallbackIso = new Date(file.mtimeMs).toISOString();
    const msgs = parsed.messages || [];

    const messages: NormalizedMessage[] = [];
    let firstUserText: string | undefined;
    let totalInput = 0;
    let totalOutput = 0;
    let totalCache = 0;
    let modelPrimary: string | undefined;

    for (let i = 0; i < msgs.length; i += 1) {
      const m = msgs[i];
      const rawType = (m.type || m.role || '').toLowerCase();
      const role =
        rawType === 'user' || rawType === 'human'
          ? 'user'
          : rawType === 'info' || rawType === 'system' || rawType === 'error'
            ? 'system'
            : 'assistant';

      let text = '';
      if (typeof m.content === 'string') {
        text = m.content;
      } else if (Array.isArray(m.content)) {
        text = m.content.map((p) => p.text || '').join('\n');
      }
      const cleanText = scrub(text.trim());

      const thinking = Array.isArray(m.thoughts) && m.thoughts.length > 0
        ? scrub(
            m.thoughts
              .map((t) => [t.subject, t.description].filter(Boolean).join(': '))
              .filter(Boolean)
              .join('\n')
          )
        : undefined;

      const toolCalls: NormalizedToolCall[] = [];
      if (Array.isArray(m.toolCalls)) {
        for (const tc of m.toolCalls) {
          toolCalls.push({
            id: tc.id,
            name: tc.name || 'tool',
            status: tc.status,
            input: tc.args,
            output: tc.resultDisplay
              ? scrub(tc.resultDisplay)
              : tc.result !== undefined
                ? scrub(typeof tc.result === 'string' ? tc.result : JSON.stringify(tc.result))
                : undefined,
          });
        }
      }

      if (!cleanText && !thinking && toolCalls.length === 0) continue;
      if (role === 'user' && !firstUserText && cleanText) firstUserText = cleanText;

      const inTok = m.tokens?.input ?? 0;
      const outTok = m.tokens?.output ?? 0;
      const cacheTok = m.tokens?.cached ?? 0;
      totalInput += inTok;
      totalOutput += outTok;
      totalCache += cacheTok;
      if (m.model && !modelPrimary) modelPrimary = m.model;

      messages.push({
        id: m.id || `${sessionId}:m:${i}`,
        sessionId,
        sequenceIndex: messages.length,
        role,
        content: cleanText,
        thinking,
        model: m.model,
        inputTokens: inTok || undefined,
        outputTokens: outTok || undefined,
        cacheReadTokens: cacheTok || undefined,
        toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
        createdAt: m.timestamp || fallbackIso,
      });
    }

    if (messages.length === 0) return null;

    const startedAt = parsed.startTime || messages[0].createdAt;
    const lastMessageAt = parsed.lastUpdated || messages[messages.length - 1].createdAt;
    for (const m of messages) m.toolCalls = sanitizeToolCalls(m.toolCalls, options.redact);
    const title = sanitizeTitle(deriveTitle(firstUserText, `Gemini CLI ${file.externalId}`), options.redact);
    const contentHash = computeContentHash(messages, options.redact, { title });

    return {
      session: {
        id: sessionId,
        externalId: file.externalId,
        provider: this.id,
        deviceId: options.deviceId,
        accountLabel: options.accountLabel,
        title,
        projectPath: parsed.cwd || (parsed.projectHash ? `gemini:${parsed.projectHash.slice(0, 10)}` : undefined),
        modelPrimary: modelPrimary || 'gemini-cli',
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
