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
import { decodeClaudeProjectDir, deriveTitle, fileExists, readJsonlLines, sha256 } from './utils.js';

interface ClaudeContentBlock {
  type?: string;
  text?: string;
  thinking?: string;
  id?: string;
  name?: string;
  input?: unknown;
  tool_use_id?: string;
  content?: unknown;
}

interface ClaudeLine {
  type?: string;
  uuid?: string;
  parentUuid?: string | null;
  timestamp?: string;
  sessionId?: string;
  cwd?: string;
  gitBranch?: string;
  isSidechain?: boolean;
  message?: {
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
    let firstUserPrompt: string | undefined;
    let totalInput = 0;
    let totalOutput = 0;
    let totalCacheRead = 0;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line.cwd) projectPath = line.cwd;
      if (line.gitBranch) gitBranch = line.gitBranch;
      if (line.type === 'summary' || line.type === 'file-history-snapshot') continue;

      const msg = line.message;
      const rawRole = (msg?.role || line.type || 'assistant').toLowerCase();
      const role = rawRole === 'user' ? 'user' : rawRole === 'system' ? 'system' : 'assistant';

      let textParts: string[] = [];
      let thinkingParts: string[] = [];
      const toolCalls: NormalizedToolCall[] = [];

      if (typeof msg?.content === 'string') {
        textParts.push(msg.content);
      } else if (Array.isArray(msg?.content)) {
        for (const block of msg.content) {
          if (block.type === 'text' && block.text) {
            textParts.push(block.text);
          } else if (block.type === 'thinking' && block.thinking) {
            thinkingParts.push(block.thinking);
          } else if (block.type === 'tool_use') {
            toolCalls.push({
              id: block.id,
              name: block.name || 'tool_use',
              input: block.input,
            });
          } else if (block.type === 'tool_result') {
            const outputText =
              typeof block.content === 'string'
                ? block.content
                : Array.isArray(block.content)
                  ? JSON.stringify(block.content, null, 2)
                  : '';
            toolCalls.push({
              id: block.tool_use_id,
              name: 'tool_result',
              output: sanitizeText(outputText, { redact: options.redact, maxBytes: 65_536 }),
            });
          }
        }
      }

      const content = sanitizeText(textParts.join('\n\n'), { redact: options.redact });
      const thinking =
        thinkingParts.length > 0 ? sanitizeText(thinkingParts.join('\n\n'), { redact: options.redact }) : undefined;

      if (!content && !thinking && toolCalls.length === 0) continue;

      if (role === 'user' && !firstUserPrompt && content.trim()) {
        firstUserPrompt = content;
      }
      if (msg?.model && !primaryModel) {
        primaryModel = msg.model;
      }

      const inTok = msg?.usage?.input_tokens ?? 0;
      const outTok = msg?.usage?.output_tokens ?? 0;
      const cacheTok = msg?.usage?.cache_read_input_tokens ?? 0;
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
    const title = deriveTitle(firstUserPrompt, `Claude Code ${file.externalId.slice(0, 8)}`);
    const contentHash = sha256(JSON.stringify({ messagesCount: messages.length, lastMessageAt }));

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
