import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { redactDeep, sanitizeText } from '../redact.js';
import type {
  DiscoveredSessionFile,
  NormalizedMessage,
  NormalizedSession,
  NormalizedToolCall,
  ProviderAdapter,
  ProviderDetectionResult,
  SessionBundle,
} from '../types.js';
import { computeContentHash, decodeClaudeProjectDir, deriveTitle, fileExists, readJsonlLines, sanitizeTitle } from './utils.js';

interface ClaudeContentBlock {
  type?: string;
  text?: string;
  thinking?: string;
  id?: string;
  name?: string;
  input?: unknown;
  tool_use_id?: string;
  content?: unknown;
  source?: { media_type?: string; type?: string };
}

interface ClaudeLine {
  type?: string;
  subtype?: string;
  customTitle?: string;
  isCompactSummary?: boolean;
  isMeta?: boolean;
  compactMetadata?: {
    trigger?: string;
    preTokens?: number;
    postTokens?: number;
  };
  uuid?: string;
  parentUuid?: string | null;
  timestamp?: string;
  sessionId?: string;
  cwd?: string;
  gitBranch?: string;
  isSidechain?: boolean;
  requestId?: string;
  message?: {
    id?: string;
    role?: string;
    model?: string;
    content?: string | ClaudeContentBlock[];
    usage?: {
      input_tokens?: number;
      output_tokens?: number;
      cache_read_input_tokens?: number;
    };
  };
  [key: string]: unknown;
}

const IGNORED_RECORD_TYPES = new Set([
  'summary',
  'file-history-snapshot',
  'file-history-delta',
  'api-request',
  'api-request-route',
  'api-request-shape',
  'api-request-blob',
  'relocated',
  'attachment',
  'data-flow-records',
  'last-prompt',
  'agent-name',
  'tools-used',
  'bridge-session',
  'pr-link',
  'queue-operation',
  'derived-from',
  'atis-latch',
  'cost-state',
  'mode',
  'denial-counts',
]);

function isSystemWrapperPrompt(text: string): boolean {
  const t = text.trim();
  return (
    t.startsWith('<task-notification>') ||
    t.startsWith('<command-name>') ||
    t.startsWith('<local-command-')
  );
}

function serializeToolResultContent(raw: unknown): string {
  if (typeof raw === 'string') return raw;
  if (!Array.isArray(raw)) return '';
  const sanitized = raw.map((item) => {
    if (item && typeof item === 'object' && (item as { type?: string }).type === 'image') {
      const media = (item as { source?: { media_type?: string } }).source?.media_type || 'image';
      return { type: 'image', omitted: `[base64 ${media} omitted]` };
    }
    return item;
  });
  return JSON.stringify(sanitized, null, 2);
}

export class ClaudeCodeProvider implements ProviderAdapter {
  readonly id = 'claude-code' as const;
  readonly displayName = 'Claude Code';

  constructor(private readonly customPath?: string) {}

  getBaseDir(): string {
    return (
      this.customPath ||
      process.env.CLAUDE_CONFIG_DIR ||
      process.env.MEMMIX_CLAUDE_DIR ||
      path.join(os.homedir(), '.claude')
    );
  }

  async detect(): Promise<ProviderDetectionResult> {
    const baseDir = this.getBaseDir();
    const projectsDir = path.join(baseDir, 'projects');
    if (!(await fileExists(projectsDir))) {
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
    const projectsDir = path.join(this.getBaseDir(), 'projects');
    if (!(await fileExists(projectsDir))) return [];

    const projectFolders = await fs.readdir(projectsDir, { withFileTypes: true });
    const discovered: DiscoveredSessionFile[] = [];

    for (const folder of projectFolders) {
      if (!folder.isDirectory()) continue;
      const folderPath = path.join(projectsDir, folder.name);
      const files = await fs.readdir(folderPath, { withFileTypes: true });

      for (const f of files) {
        if (!f.isFile() || !f.name.endsWith('.jsonl')) continue;
        // Skip agent sub-transcripts if separate, or include with suffix
        const filePath = path.join(folderPath, f.name);
        try {
          const stat = await fs.stat(filePath);
          if (stat.size === 0) continue;
          const externalId = f.name.replace(/\.jsonl$/, '');
          discovered.push({
            provider: this.id,
            externalId,
            filePath,
            mtimeMs: stat.mtimeMs,
            size: stat.size,
            projectPath: decodeClaudeProjectDir(folder.name),
          });
        } catch {
          // Ignore unreadable
        }
      }
    }

    return discovered.sort((a, b) => b.mtimeMs - a.mtimeMs);
  }

  async parse(
    file: DiscoveredSessionFile,
    options: { deviceId: string; accountLabel: string; redact: boolean }
  ): Promise<SessionBundle | null> {
    const lines = await readJsonlLines<ClaudeLine>(file.filePath);
    if (lines.length === 0) return null;

    const sessionId = `${this.id}:${options.deviceId}:${file.externalId}`;
    const messages: NormalizedMessage[] = [];
    let projectPath = file.projectPath;
    let gitBranch: string | undefined;
    let primaryModel: string | undefined;
    let customTitle: string | undefined;
    let firstUserPrompt: string | undefined;
    let totalInput = 0;
    let totalOutput = 0;
    let totalCacheRead = 0;
    // Claude Code writes one line per content block and repeats the same message.usage on each,
    // so usage is counted once per API message (message.id, then requestId, then the line itself).
    const countedUsageKeys = new Set<string>();

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line.cwd) projectPath = line.cwd;
      if (line.gitBranch) gitBranch = line.gitBranch;
      if (line.type === 'custom-title' && typeof line.customTitle === 'string' && line.customTitle.trim()) {
        customTitle = line.customTitle.trim();
        continue;
      }
      if (line.type && IGNORED_RECORD_TYPES.has(line.type)) continue;

      if (line.type === 'system' && line.subtype === 'compact_boundary') {
        const meta = line.compactMetadata;
        const details = meta
          ? `${meta.trigger || 'auto'}: ${meta.preTokens ?? '?'} → ${meta.postTokens ?? '?'} tokens`
          : 'context compacted';
        messages.push({
          id: line.uuid || `${sessionId}#${i}`,
          sessionId,
          sequenceIndex: messages.length,
          parentId: line.parentUuid || undefined,
          role: 'system',
          content: `[Compaction Boundary · ${details}]`,
          createdAt: line.timestamp || new Date(file.mtimeMs).toISOString(),
        });
        continue;
      }

      if (line.type === 'system' && !line.message?.content) continue;
      if (line.type && line.type !== 'user' && line.type !== 'assistant' && line.type !== 'system') continue;

      const msg = line.message;
      const isCompactSummary = Boolean(line.isCompactSummary);
      const rawRole = isCompactSummary ? 'system' : (msg?.role || line.type || 'assistant').toLowerCase();
      let role: NormalizedMessage['role'] =
        rawRole === 'user' ? 'user' : rawRole === 'system' ? 'system' : 'assistant';

      const textParts: string[] = [];
      const thinkingParts: string[] = [];
      const toolCalls: NormalizedToolCall[] = [];

      if (typeof msg?.content === 'string') {
        textParts.push(msg.content);
      } else if (Array.isArray(msg?.content)) {
        for (const block of msg.content) {
          if (block.type === 'text' && block.text) {
            textParts.push(block.text);
          } else if (block.type === 'image') {
            const media = block.source?.media_type || 'image';
            textParts.push(`[image attached: ${media}]`);
          } else if (block.type === 'thinking' && block.thinking) {
            thinkingParts.push(block.thinking);
          } else if (block.type === 'tool_use') {
            toolCalls.push({
              id: block.id,
              name: block.name || 'tool_use',
              input: options.redact && block.input !== undefined ? redactDeep(block.input) : block.input,
            });
          } else if (block.type === 'tool_result') {
            const outputText = serializeToolResultContent(block.content);
            toolCalls.push({
              id: block.tool_use_id,
              name: 'tool_result',
              output: sanitizeText(outputText, { redact: options.redact, maxBytes: 65_536 }),
            });
          }
        }
      }

      let content = sanitizeText(textParts.join('\n\n'), { redact: options.redact });
      if (isCompactSummary && content.trim()) {
        content = `[Compaction Summary]\n\n${content}`;
      }
      const thinking =
        thinkingParts.length > 0 ? sanitizeText(thinkingParts.join('\n\n'), { redact: options.redact }) : undefined;

      if (!content && !thinking && toolCalls.length === 0) continue;

      // Pure tool_result wrappers in Claude Code use role="user" with empty text; tag them as "tool"
      if (role === 'user' && !content.trim() && !thinking && toolCalls.length > 0) {
        role = 'tool';
      } else if (role === 'user' && (line.isMeta || isSystemWrapperPrompt(content))) {
        role = 'system';
      }

      if (role === 'user' && !isCompactSummary && !firstUserPrompt && content.trim()) {
        firstUserPrompt = content;
      }
      if (msg?.model && !primaryModel) {
        primaryModel = msg.model;
      }

      const usageKey = msg?.id
        ? `msg:${msg.id}`
        : typeof line.requestId === 'string' && line.requestId
          ? `req:${line.requestId}`
          : `line:${i}`;
      const firstUsage = msg?.usage !== undefined && !countedUsageKeys.has(usageKey);
      if (msg?.usage) countedUsageKeys.add(usageKey);
      const inTok = firstUsage ? (msg?.usage?.input_tokens ?? 0) : 0;
      const outTok = firstUsage ? (msg?.usage?.output_tokens ?? 0) : 0;
      const cacheTok = firstUsage ? (msg?.usage?.cache_read_input_tokens ?? 0) : 0;
      totalInput += inTok;
      totalOutput += outTok;
      totalCacheRead += cacheTok;

      messages.push({
        id: line.uuid || `${sessionId}#${i}`,
        sessionId,
        sequenceIndex: messages.length,
        parentId: line.parentUuid || undefined,
        role,
        content,
        thinking,
        model: msg?.model,
        inputTokens: inTok || undefined,
        outputTokens: outTok || undefined,
        cacheReadTokens: cacheTok || undefined,
        toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
        createdAt: line.timestamp || new Date(file.mtimeMs).toISOString(),
      });
    }

    if (messages.length === 0) return null;

    const startedAt = messages[0].createdAt;
    const lastMessageAt = messages[messages.length - 1].createdAt;
    const title = sanitizeTitle(
      customTitle || deriveTitle(firstUserPrompt, `Claude Code ${file.externalId.slice(0, 8)}`),
      options.redact
    );
    const contentHash = computeContentHash(messages, options.redact, { title });

    const session: NormalizedSession = {
      id: sessionId,
      externalId: file.externalId,
      provider: this.id,
      deviceId: options.deviceId,
      accountLabel: options.accountLabel,
      title,
      projectPath,
      gitBranch,
      modelPrimary: primaryModel,
      messageCount: messages.length,
      totalInputTokens: totalInput,
      totalOutputTokens: totalOutput,
      totalCacheReadTokens: totalCacheRead,
      startedAt,
      lastMessageAt,
      sourceFile: file.filePath,
      contentHash,
    };

    return { session, messages };
  }
}
