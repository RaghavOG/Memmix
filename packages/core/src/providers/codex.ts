import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { sanitizeText } from '../redact.js';
import type {
  DiscoveredSessionFile,
  NormalizedMessage,
  NormalizedSession,
  NormalizedToolCall,
  ProviderAdapter,
  ProviderDetectionResult,
  SessionBundle,
} from '../types.js';
import { computeContentHash, deriveTitle, fileExists, readJsonlLines, sanitizeTitle, sanitizeToolCalls } from './utils.js';

interface CodexLine {
  timestamp?: string;
  type?: string;
  payload?: {
    type?: string;
    role?: string;
    content?: Array<{ type?: string; text?: string }> | string;
    message?: string;
    name?: string;
    arguments?: unknown;
    call_id?: string;
    output?: string;
    cwd?: string;
    git?: { branch?: string };
    model?: string;
    info?: {
      total_token_usage?: {
        input_tokens?: number;
        output_tokens?: number;
        cached_input_tokens?: number;
      };
    };
    [key: string]: unknown;
  };
  message?: {
    role?: string;
    content?: string | Array<{ type?: string; text?: string }>;
  };
  [key: string]: unknown;
}

async function walkJsonlFiles(dir: string, out: string[] = []): Promise<string[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await walkJsonlFiles(full, out);
    } else if (entry.isFile() && entry.name.endsWith('.jsonl')) {
      out.push(full);
    }
  }
  return out;
}

export class CodexProvider implements ProviderAdapter {
  readonly id = 'codex' as const;
  readonly displayName = 'OpenAI Codex';

  constructor(private readonly customPath?: string) {}

  getBaseDir(): string {
    return (
      this.customPath ||
      process.env.CODEX_HOME ||
      process.env.MEMMIX_CODEX_DIR ||
      path.join(os.homedir(), '.codex')
    );
  }

  async detect(): Promise<ProviderDetectionResult> {
    const baseDir = this.getBaseDir();
    const sessionsDir = path.join(baseDir, 'sessions');
    if (!(await fileExists(sessionsDir))) {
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
    const sessionsDir = path.join(this.getBaseDir(), 'sessions');
    if (!(await fileExists(sessionsDir))) return [];

    const jsonlFiles = await walkJsonlFiles(sessionsDir);
    const discovered: DiscoveredSessionFile[] = [];

    for (const filePath of jsonlFiles) {
      try {
        const stat = await fs.stat(filePath);
        if (stat.size === 0) continue;
        const baseName = path.basename(filePath, '.jsonl');
        discovered.push({
          provider: this.id,
          externalId: baseName,
          filePath,
          mtimeMs: stat.mtimeMs,
          size: stat.size,
        });
      } catch {
        // Ignore unreadable
      }
    }

    return discovered.sort((a, b) => b.mtimeMs - a.mtimeMs);
  }

  async parse(
    file: DiscoveredSessionFile,
    options: { deviceId: string; accountLabel: string; redact: boolean }
  ): Promise<SessionBundle | null> {
    const lines = await readJsonlLines<CodexLine>(file.filePath);
    if (lines.length === 0) return null;

    const sessionId = `${this.id}:${options.deviceId}:${file.externalId}`;
    const messages: NormalizedMessage[] = [];
    let projectPath: string | undefined;
    let gitBranch: string | undefined;
    let primaryModel: string | undefined;
    let firstUserPrompt: string | undefined;
    let totalInput = 0;
    let totalOutput = 0;
    let totalCacheRead = 0;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const ts = line.timestamp || new Date(file.mtimeMs).toISOString();
      const payload = line.payload || {};

      if (line.type === 'session_meta' || line.type === 'turn_context') {
        if (typeof payload.cwd === 'string') projectPath = payload.cwd;
        if (payload.git?.branch) gitBranch = payload.git.branch;
        if (typeof payload.model === 'string') primaryModel = payload.model;
        continue;
      }

      if (
        line.type === 'token_count' ||
        line.type === 'token_usage_record' ||
        (line.type === 'event_msg' && payload.type === 'token_count')
      ) {
        if (typeof payload.model === 'string' && !primaryModel) primaryModel = payload.model;
        const info = payload.info as { total_token_usage?: { input_tokens?: number; output_tokens?: number; cached_input_tokens?: number } } | undefined;
        const threadUsage = payload.thread_token_usage as { input_tokens?: number; output_tokens?: number; cached_input_tokens?: number } | undefined;
        const usage = info?.total_token_usage || threadUsage;
        if (usage) {
          totalInput = Math.max(totalInput, usage.input_tokens ?? 0);
          totalOutput = Math.max(totalOutput, usage.output_tokens ?? 0);
          totalCacheRead = Math.max(totalCacheRead, usage.cached_input_tokens ?? 0);
        }
        continue;
      }

      const seenResponseKeys = (this as unknown as { __seen?: Set<string> });
      void seenResponseKeys;

      // Handle Codex CLI response_item / event_msg / direct user-assistant schemas
      if (line.type === 'response_item') {
        if (payload.type === 'message') {
          const classified = classifyCodexMessage(payload.role, extractCodexText(payload.content), options.redact);
          if (!classified) continue;
          if (!projectPath) {
            const cwdMatch = classified.content.match(/<cwd>([^<]+)<\/cwd>/i);
            if (cwdMatch?.[1]) projectPath = cwdMatch[1].trim();
          }
          // Deduplicate when Codex emitted event_msg first (or identical consecutive response_item)
          const prevSameRole = [...messages].reverse().find((m) => m.role === classified.role);
          if (prevSameRole && prevSameRole.content.trim() === classified.content.trim()) continue;
          if (classified.role === 'user' && !firstUserPrompt) firstUserPrompt = classified.content;
          messages.push({
            id: `${sessionId}#${messages.length}`,
            sessionId,
            sequenceIndex: messages.length,
            role: classified.role,
            content: classified.content,
            model: primaryModel,
            createdAt: ts,
          });
        } else if (payload.type === 'function_call') {
          const tc: NormalizedToolCall = {
            id: payload.call_id,
            name: payload.name || 'function_call',
            input: payload.arguments,
          };
          messages.push({
            id: `${sessionId}#${messages.length}`,
            sessionId,
            sequenceIndex: messages.length,
            role: 'assistant',
            content: '',
            toolCalls: [tc],
            createdAt: ts,
          });
        } else if (payload.type === 'function_call_output') {
          const tc: NormalizedToolCall = {
            id: payload.call_id,
            name: 'function_call_output',
            output: sanitizeText(String(payload.output ?? ''), { redact: options.redact, maxBytes: 65_536 }),
          };
          messages.push({
            id: `${sessionId}#${messages.length}`,
            sessionId,
            sequenceIndex: messages.length,
            role: 'tool',
            content: '',
            toolCalls: [tc],
            createdAt: ts,
          });
        }
        continue;
      }

      if (line.type === 'event_msg' && (payload.type === 'user_message' || payload.type === 'agent_message')) {
        const rawRole = payload.type === 'user_message' ? 'user' : 'assistant';
        const classified = classifyCodexMessage(rawRole, String(payload.message ?? ''), options.redact);
        if (!classified) continue;
        // Codex logs identical user_message / agent_message pairs as both event_msg and response_item
        const isDup = messages.some(
          (m) => m.role === classified.role && m.content.trim() === classified.content.trim()
        );
        if (isDup) continue;
        if (classified.role === 'user' && !firstUserPrompt) firstUserPrompt = classified.content;
        messages.push({
          id: `${sessionId}#${messages.length}`,
          sessionId,
          sequenceIndex: messages.length,
          role: classified.role,
          content: classified.content,
          model: primaryModel,
          createdAt: ts,
        });
        continue;
      }

      if (line.type === 'user' || line.type === 'assistant') {
        const text = extractCodexText(line.message?.content ?? payload.content ?? payload.message);
        const classified = classifyCodexMessage(line.type, text, options.redact);
        if (!classified) continue;
        if (classified.role === 'user' && !firstUserPrompt) firstUserPrompt = classified.content;
        messages.push({
          id: `${sessionId}#${messages.length}`,
          sessionId,
          sequenceIndex: messages.length,
          role: classified.role,
          content: classified.content,
          model: primaryModel,
          createdAt: ts,
        });
      }
    }

    if (messages.length === 0) return null;

    const startedAt = messages[0].createdAt;
    const lastMessageAt = messages[messages.length - 1].createdAt;
    for (const m of messages) m.toolCalls = sanitizeToolCalls(m.toolCalls, options.redact);
    const title = sanitizeTitle(deriveTitle(firstUserPrompt, `Codex ${file.externalId.slice(0, 12)}`), options.redact);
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

function classifyCodexMessage(
  rawRole: string | undefined,
  text: string,
  redact: boolean
): { role: NormalizedMessage['role']; content: string } | null {
  let content = sanitizeText(text, { redact });
  if (!content.trim()) return null;

  const trimmed = content.trim();
  const loweredRole = (rawRole || 'assistant').toLowerCase();

  if (loweredRole === 'developer' || loweredRole === 'system') {
    return { role: 'system', content };
  }

  if (
    trimmed.startsWith('This session is being continued from a previous conversation that ran out of context')
  ) {
    return { role: 'system', content: `[Compaction Summary]\n\n${content}` };
  }

  if (
    loweredRole === 'user' &&
    (trimmed.startsWith('<environment_context>') ||
      trimmed.startsWith('<task-notification>') ||
      trimmed.startsWith('<command-name>') ||
      trimmed.startsWith('<local-command-') ||
      trimmed.startsWith('# AGENTS.md instructions') ||
      trimmed.startsWith('<INSTRUCTIONS>'))
  ) {
    return { role: 'system', content };
  }

  if (
    trimmed.startsWith('[external_agent_tool_call:') ||
    trimmed.startsWith('[external_agent_tool_result]')
  ) {
    return { role: 'tool', content };
  }

  return { role: loweredRole === 'user' ? 'user' : 'assistant', content };
}

function extractCodexText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((c) => (c && typeof c === 'object' && 'text' in c ? String((c as { text?: unknown }).text ?? '') : ''))
      .filter(Boolean)
      .join('\n\n');
  }
  return '';
}
