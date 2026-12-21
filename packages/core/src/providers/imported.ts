import fs from 'node:fs/promises';
import path from 'node:path';
import { getImportsDir } from '../config.js';
import { sanitizeText } from '../redact.js';
import type {
  DiscoveredSessionFile,
  ProviderAdapter,
  ProviderDetectionResult,
  SessionBundle,
} from '../types.js';
import { computeContentHash, fileExists, sanitizeToolCalls } from './utils.js';

export class ImportedHistoryProvider implements ProviderAdapter {
  readonly id: 'chatgpt' | 'claude-web';
  readonly displayName: string;
  private readonly customPath?: string;

  constructor(provider: 'chatgpt' | 'claude-web', customPath?: string) {
    this.id = provider;
    this.displayName = provider === 'chatgpt' ? 'ChatGPT Import' : 'Claude.ai Import';
    this.customPath = customPath;
  }

  getBaseDir(): string {
    return this.customPath || path.join(getImportsDir(), this.id);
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
    let entries;
    try {
      entries = await fs.readdir(baseDir, { withFileTypes: true });
    } catch {
      return [];
    }

    const results: DiscoveredSessionFile[] = [];
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
      const full = path.join(baseDir, entry.name);
      try {
        const st = await fs.stat(full);
        if (st.size === 0) continue;
        results.push({
          provider: this.id,
          externalId: entry.name.replace(/\.json$/, ''),
          filePath: full,
          mtimeMs: st.mtimeMs,
          size: st.size,
          projectPath: `import:${this.id}`,
        });
      } catch {
        // ignore
      }
    }
    return results.sort((a, b) => b.mtimeMs - a.mtimeMs);
  }

  async parse(
    file: DiscoveredSessionFile,
    options: { deviceId: string; accountLabel: string; redact: boolean }
  ): Promise<SessionBundle | null> {
    try {
      const raw = await fs.readFile(file.filePath, 'utf8');
      const bundle = JSON.parse(raw) as SessionBundle;
      if (!bundle || !bundle.session || !Array.isArray(bundle.messages) || bundle.messages.length === 0) {
        return null;
      }
      const scrub = (s: string): string => sanitizeText(s, { redact: options.redact });
      const sessionId = `${this.id}:${options.deviceId}:${file.externalId}`;
      const messages = bundle.messages.map((m, i) => ({
        ...m,
        id: `${sessionId}:m:${i}`,
        sessionId,
        sequenceIndex: i,
        content: scrub(m.content || ''),
        thinking: m.thinking ? scrub(m.thinking) : undefined,
        toolCalls: sanitizeToolCalls(m.toolCalls, options.redact),
      }));
      const title = scrub(bundle.session.title || '');
      const contentHash = computeContentHash(messages, options.redact, { title });
      return {
        session: {
          ...bundle.session,
          id: sessionId,
          externalId: file.externalId,
          provider: this.id,
          deviceId: options.deviceId,
          accountLabel: options.accountLabel,
          title,
          messageCount: messages.length,
          sourceFile: file.filePath,
          contentHash,
        },
        messages,
      };
    } catch {
      return null;
    }
  }
}
