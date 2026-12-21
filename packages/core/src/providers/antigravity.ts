import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { sanitizeText } from '../redact.js';
import type {
  DiscoveredSessionFile,
  NormalizedArtifact,
  NormalizedMessage,
  NormalizedSession,
  NormalizedToolCall,
  ProviderAdapter,
  ProviderDetectionResult,
  SessionBundle,
} from '../types.js';
import { computeContentHash, deriveTitle, fileExists, readJsonlLines, sanitizeTitle, sanitizeToolCalls } from './utils.js';

interface AntigravityLine {
  step_index?: number;
  source?: string;
  type?: string;
  status?: string;
  created_at?: string;
  content?: string;
  model?: string;
  input_tokens?: number;
  cache_read_tokens?: number;
  output_tokens?: number;
  thinking?: string;
  tool_calls?: Array<{
    id?: string;
    name?: string;
    tool_name?: string;
    status?: string;
    arguments?: unknown;
    args?: unknown;
    input?: unknown;
    output?: unknown;
    result?: unknown;
  }>;
  [key: string]: unknown;
}

export class AntigravityProvider implements ProviderAdapter {
  readonly id = 'antigravity' as const;
  readonly displayName = 'Antigravity';

  constructor(private readonly customPath?: string) {}

  getBaseDir(): string {
    return this.customPath || process.env.MEMMIX_ANTIGRAVITY_DIR || path.join(os.homedir(), '.gemini', 'antigravity');
  }

  async detect(): Promise<ProviderDetectionResult> {
    const baseDir = this.getBaseDir();
    const brainDir = path.join(baseDir, 'brain');
    const exists = await fileExists(brainDir);
    if (!exists) {
      return { provider: this.id, displayName: this.displayName, detected: false, baseDir, sessionCount: 0 };
    }
    const files = await this.discover();
    return {
      provider: this.id,
      displayName: this.displayName,
      detected: true,
      baseDir,
      sessionCount: files.length,
    };
  }

  async discover(): Promise<DiscoveredSessionFile[]> {
    const brainDir = path.join(this.getBaseDir(), 'brain');
    if (!(await fileExists(brainDir))) return [];

    const entries = await fs.readdir(brainDir, { withFileTypes: true });
    const discovered: DiscoveredSessionFile[] = [];

    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      const sessionDir = path.join(brainDir, entry.name);
      const fullLog = path.join(sessionDir, '.system_generated', 'logs', 'transcript_full.jsonl');
      const compactLog = path.join(sessionDir, '.system_generated', 'logs', 'transcript.jsonl');

      const logPath = (await fileExists(fullLog)) ? fullLog : (await fileExists(compactLog)) ? compactLog : null;
      if (!logPath) continue;

      try {
        const stat = await fs.stat(logPath);
        discovered.push({
          provider: this.id,
          externalId: entry.name,
          filePath: logPath,
          mtimeMs: stat.mtimeMs,
          size: stat.size,
          artifactsDir: sessionDir,
        });
      } catch {
        // Ignore unreadable folder
      }
    }

    return discovered.sort((a, b) => b.mtimeMs - a.mtimeMs);
  }

  async parse(
    file: DiscoveredSessionFile,
    options: { deviceId: string; accountLabel: string; redact: boolean }
  ): Promise<SessionBundle | null> {
    const lines = await readJsonlLines<AntigravityLine>(file.filePath);
    if (lines.length === 0) return null;

    const sessionId = `${this.id}:${options.deviceId}:${file.externalId}`;
    const messages: NormalizedMessage[] = [];
    let totalInput = 0;
    let totalOutput = 0;
    let totalCacheRead = 0;
    let firstUserPrompt: string | undefined;
    let primaryModel: string | undefined;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const rawSource = (line.source || '').toLowerCase();
      const rawType = (line.type || '').toLowerCase();
      const role: NormalizedMessage['role'] =
        rawSource === 'user_explicit' || rawSource === 'user' || rawSource === 'human' || rawType === 'user_input'
          ? 'user'
          : rawSource === 'system' || rawType === 'system_message' || rawType === 'checkpoint'
            ? 'system'
            : rawSource === 'tool' || (rawSource === 'model' && rawType === 'generic')
              ? 'tool'
              : 'assistant';

      let rawContent = typeof line.content === 'string' ? line.content : '';
      if (role === 'user') {
        rawContent = rawContent.replace(/^\s*<USER_REQUEST>\s*/i, '').replace(/\s*<\/USER_REQUEST>\s*$/i, '');
      } else if (rawType === 'checkpoint' && rawContent.trim()) {
        rawContent = `[Compaction Summary]\n\n${rawContent.trim()}`;
      }
      const content = sanitizeText(rawContent, { redact: options.redact });
      const thinking =
        typeof line.thinking === 'string' && line.thinking.trim()
          ? sanitizeText(line.thinking, { redact: options.redact })
          : undefined;

      if (role === 'user' && !firstUserPrompt && content.trim()) {
        firstUserPrompt = content;
      }
      if (line.model && !primaryModel) {
        primaryModel = line.model;
      }

      const inTok = typeof line.input_tokens === 'number' ? line.input_tokens : 0;
      const outTok = typeof line.output_tokens === 'number' ? line.output_tokens : 0;
      const cacheTok = typeof line.cache_read_tokens === 'number' ? line.cache_read_tokens : 0;
      totalInput += inTok;
      totalOutput += outTok;
      totalCacheRead += cacheTok;

      const toolCalls: NormalizedToolCall[] | undefined = Array.isArray(line.tool_calls)
        ? line.tool_calls.map((tc) => ({
            id: tc.id,
            name: tc.name || tc.tool_name || 'tool',
            status: tc.status,
            input: tc.input ?? tc.arguments ?? tc.args,
            output:
              typeof (tc.output ?? tc.result) === 'string'
                ? sanitizeText((tc.output ?? tc.result) as string, { redact: options.redact, maxBytes: 65_536 })
                : tc.output ?? tc.result
                  ? sanitizeText(JSON.stringify(tc.output ?? tc.result, null, 2), {
                      redact: options.redact,
                      maxBytes: 65_536,
                    })
                  : undefined,
          }))
        : undefined;

      const seq = typeof line.step_index === 'number' ? line.step_index : i;
      messages.push({
        id: `${sessionId}#${seq}`,
        sessionId,
        sequenceIndex: seq,
        role,
        content,
        thinking,
        model: line.model,
        inputTokens: inTok || undefined,
        outputTokens: outTok || undefined,
        cacheReadTokens: cacheTok || undefined,
        toolCalls: toolCalls && toolCalls.length > 0 ? toolCalls : undefined,
        createdAt: line.created_at || new Date(file.mtimeMs).toISOString(),
      });
    }

    const artifacts = await this.readArtifacts(file.artifactsDir, options.redact);
    const startedAt = messages[0]?.createdAt || new Date(file.mtimeMs).toISOString();
    const lastMessageAt = messages[messages.length - 1]?.createdAt || startedAt;
    for (const m of messages) m.toolCalls = sanitizeToolCalls(m.toolCalls, options.redact);
    const title = sanitizeTitle(deriveTitle(firstUserPrompt, `Antigravity ${file.externalId.slice(0, 8)}`), options.redact);
    const contentHash = computeContentHash(messages, options.redact, { title, artifacts });

    const session: NormalizedSession = {
      id: sessionId,
      externalId: file.externalId,
      provider: this.id,
      deviceId: options.deviceId,
      accountLabel: options.accountLabel,
      title,
      modelPrimary: primaryModel,
      messageCount: messages.length,
      totalInputTokens: totalInput,
      totalOutputTokens: totalOutput,
      totalCacheReadTokens: totalCacheRead,
      startedAt,
      lastMessageAt,
      sourceFile: file.filePath,
      contentHash,
      artifacts: artifacts.length > 0 ? artifacts : undefined,
    };

    return { session, messages };
  }

  private async readArtifacts(artifactsDir: string | undefined, redact: boolean): Promise<NormalizedArtifact[]> {
    if (!artifactsDir) return [];
    const artifacts: NormalizedArtifact[] = [];
    try {
      const entries = await fs.readdir(artifactsDir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith('.md')) continue;
        const fullPath = path.join(artifactsDir, entry.name);
        const stat = await fs.stat(fullPath);
        if (stat.size > 512_000) continue;
        const raw = await fs.readFile(fullPath, 'utf8');
        artifacts.push({
          filename: entry.name,
          content: sanitizeText(raw, { redact }),
          updatedAt: stat.mtime.toISOString(),
        });
      }
    } catch {
      // Ignore unreadable artifacts
    }
    return artifacts;
  }
}
