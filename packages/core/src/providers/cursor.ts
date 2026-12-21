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

interface CursorBubble {
  type?: string | number;
  role?: string;
  text?: string;
  content?: string;
  richText?: string;
  rawText?: string;
  thinking?: string | { text?: string };
  modelType?: string;
  model?: string;
  timestamp?: string | number;
  createdAt?: string | number;
  toolFormerData?: {
    name?: string;
    status?: string;
    rawArgs?: string;
    result?: string;
  };
}

interface CursorTab {
  tabId?: string;
  composerId?: string;
  chatTitle?: string;
  name?: string;
  lastUpdatedAt?: string | number;
  createdAt?: string | number;
  bubbles?: CursorBubble[];
  conversation?: CursorBubble[];
}

function getDefaultCursorDirs(): string[] {
  const env = process.env.CURSOR_DATA_DIR;
  if (env) return [env];
  const home = os.homedir();
  const candidates = [path.join(home, '.cursor', 'chats')];
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
    candidates.push(path.join(appData, 'Cursor', 'User', 'workspaceStorage'));
  } else if (process.platform === 'darwin') {
    candidates.push(path.join(home, 'Library', 'Application Support', 'Cursor', 'User', 'workspaceStorage'));
  } else {
    candidates.push(path.join(home, '.config', 'Cursor', 'User', 'workspaceStorage'));
  }
  return candidates;
}

function toIso(ts: string | number | undefined, fallback: string): string {
  if (typeof ts === 'number' && Number.isFinite(ts)) {
    const ms = ts > 1e12 ? ts : ts * 1000;
    const d = new Date(ms);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  if (typeof ts === 'string' && ts.trim()) {
    const d = new Date(ts);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  return fallback;
}

async function readWorkspaceFolder(workspaceJsonPath: string): Promise<string | undefined> {
  try {
    const raw = await fs.readFile(workspaceJsonPath, 'utf8');
    const parsed = JSON.parse(raw) as { folder?: string; workspace?: string };
    const uri = parsed.folder || parsed.workspace;
    if (!uri) return undefined;
    if (uri.startsWith('file:///')) {
      let decoded = decodeURIComponent(uri.slice(8));
      if (process.platform === 'win32' && /^[a-zA-Z]:/.test(decoded)) {
        return decoded.replace(/\//g, '\\');
      }
      return `/${decoded}`;
    }
    return uri;
  } catch {
    return undefined;
  }
}

async function readVscdbTabs(vscdbPath: string): Promise<CursorTab[]> {
  try {
    const modName = 'node:sqlite';
    const sqliteMod = (await import(modName)) as {
      DatabaseSync?: new (p: string, opts?: { readOnly?: boolean }) => {
        prepare(sql: string): { all(...p: unknown[]): Array<Record<string, unknown>> };
        close(): void;
      };
    };
    if (typeof sqliteMod.DatabaseSync !== 'function') return [];
    const db = new sqliteMod.DatabaseSync(vscdbPath, { readOnly: true });
    try {
      const rows = db
        .prepare(
          `SELECT key, value FROM ItemTable WHERE key IN ('workbench.panel.aichat.view.aichat.chatdata', 'composer.composerData')`
        )
        .all();
      const tabs: CursorTab[] = [];
      for (const r of rows) {
        if (typeof r.value !== 'string' || !r.value.trim()) continue;
        try {
          const obj = JSON.parse(r.value) as { tabs?: CursorTab[]; allComposers?: CursorTab[] };
          if (Array.isArray(obj.tabs)) tabs.push(...obj.tabs);
          if (Array.isArray(obj.allComposers)) tabs.push(...obj.allComposers);
        } catch {
          // skip malformed json
        }
      }
      return tabs;
    } finally {
      db.close();
    }
  } catch {
    return [];
  }
}

export class CursorProvider implements ProviderAdapter {
  readonly id = 'cursor' as const;
  readonly displayName = 'Cursor';
  private readonly customPath?: string;

  constructor(customPath?: string) {
    this.customPath = customPath;
  }

  getBaseDir(): string {
    if (this.customPath) return this.customPath;
    return getDefaultCursorDirs()[0];
  }

  private getSearchDirs(): string[] {
    if (this.customPath) return [this.customPath];
    return getDefaultCursorDirs();
  }

  async detect(): Promise<ProviderDetectionResult> {
    const dirs = this.getSearchDirs();
    let existingDir = dirs[0];
    let anyExists = false;
    for (const d of dirs) {
      if (await fileExists(d)) {
        existingDir = d;
        anyExists = true;
        break;
      }
    }
    const files = anyExists ? await this.discover() : [];
    return {
      provider: this.id,
      displayName: this.displayName,
      detected: anyExists && files.length > 0,
      baseDir: existingDir,
      sessionCount: files.length,
    };
  }

  async discover(): Promise<DiscoveredSessionFile[]> {
    const results: DiscoveredSessionFile[] = [];
    const seen = new Set<string>();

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
        if (seen.has(full)) continue;

        if (entry.name === 'state.vscdb') {
          try {
            const st = await fs.stat(full);
            const wsId = path.basename(path.dirname(full));
            const tabs = await readVscdbTabs(full);
            const hasContent = tabs.some((t) => (t.bubbles || t.conversation || []).length > 0);
            if (!hasContent) continue;
            seen.add(full);
            const projectPath = await readWorkspaceFolder(path.join(path.dirname(full), 'workspace.json'));
            results.push({
              provider: this.id,
              externalId: `ws-${wsId}`,
              filePath: full,
              mtimeMs: st.mtimeMs,
              size: st.size,
              projectPath,
            });
          } catch {
            // ignore inaccessible vscdb
          }
        } else if (entry.name.endsWith('.json') || entry.name.endsWith('.jsonl')) {
          if (entry.name === 'workspace.json') continue;
          try {
            const st = await fs.stat(full);
            if (st.size === 0) continue;
            seen.add(full);
            results.push({
              provider: this.id,
              externalId: entry.name.replace(/\.jsonl?$/, ''),
              filePath: full,
              mtimeMs: st.mtimeMs,
              size: st.size,
            });
          } catch {
            // ignore
          }
        }
      }
    };

    for (const rootDir of this.getSearchDirs()) {
      await walk(rootDir, 0);
    }

    return results.sort((a, b) => b.mtimeMs - a.mtimeMs);
  }

  async parse(
    file: DiscoveredSessionFile,
    options: { deviceId: string; accountLabel: string; redact: boolean }
  ): Promise<SessionBundle | null> {
    const scrub = (s: string): string => sanitizeText(s, { redact: options.redact });
    const sessionId = `${this.id}:${options.deviceId}:${file.externalId}`;
    const fallbackIso = new Date(file.mtimeMs).toISOString();

    let tabs: CursorTab[] = [];
    let modelPrimary: string | undefined;
    let projectPath = file.projectPath;
    let customTitle: string | undefined;

    if (file.filePath.endsWith('state.vscdb')) {
      tabs = await readVscdbTabs(file.filePath);
    } else if (file.filePath.endsWith('.jsonl')) {
      const lines = await readJsonlLines<CursorBubble & { title?: string; cwd?: string }>(file.filePath);
      const bubbles: CursorBubble[] = [];
      for (const l of lines) {
        if (l.title && !customTitle) customTitle = l.title;
        if (l.cwd && !projectPath) projectPath = l.cwd;
        bubbles.push(l);
      }
      tabs = [{ bubbles }];
    } else {
      const raw = await fs.readFile(file.filePath, 'utf8');
      const parsed = JSON.parse(raw) as {
        title?: string;
        chatTitle?: string;
        cwd?: string;
        projectPath?: string;
        tabs?: CursorTab[];
        bubbles?: CursorBubble[];
        messages?: CursorBubble[];
      };
      customTitle = parsed.title || parsed.chatTitle;
      projectPath = parsed.projectPath || parsed.cwd || projectPath;
      if (Array.isArray(parsed.tabs)) tabs = parsed.tabs;
      else tabs = [{ chatTitle: customTitle, bubbles: parsed.bubbles || parsed.messages || [] }];
    }

    const messages: NormalizedMessage[] = [];
    let firstUserText: string | undefined;
    let seq = 0;

    for (const tab of tabs) {
      if (!customTitle && (tab.chatTitle || tab.name)) {
        customTitle = tab.chatTitle || tab.name;
      }
      const bubbles = tab.bubbles || tab.conversation || [];
      for (const b of bubbles) {
        const isUser =
          b.type === 1 || b.type === 'user' || b.role === 'user' || b.role === 'human';
        const isAssistant =
          b.type === 2 || b.type === 'ai' || b.type === 'assistant' || b.role === 'assistant';
        const role = isUser ? 'user' : isAssistant ? 'assistant' : 'assistant';

        let text = (b.text || b.rawText || b.content || '').trim();
        if (!text && b.richText) {
          text = b.richText.replace(/<[^>]+>/g, ' ').trim();
        }
        const thinkRaw =
          typeof b.thinking === 'string' ? b.thinking : b.thinking?.text || undefined;
        const thinking = thinkRaw?.trim() ? scrub(thinkRaw.trim()) : undefined;

        const toolCalls: NormalizedToolCall[] = [];
        if (b.toolFormerData?.name) {
          toolCalls.push({
            name: b.toolFormerData.name,
            status: b.toolFormerData.status,
            input: b.toolFormerData.rawArgs,
            output: b.toolFormerData.result ? scrub(b.toolFormerData.result) : undefined,
          });
        }

        if (!text && !thinking && toolCalls.length === 0) continue;

        const cleanText = scrub(text);
        if (role === 'user' && !firstUserText && cleanText) {
          firstUserText = cleanText;
        }
        const model = b.model || b.modelType;
        if (model && !modelPrimary) modelPrimary = model;

        messages.push({
          id: `${sessionId}:m:${seq}`,
          sessionId,
          sequenceIndex: seq++,
          role,
          content: cleanText,
          thinking,
          model,
          toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
          createdAt: toIso(b.timestamp || b.createdAt, fallbackIso),
        });
      }
    }

    if (messages.length === 0) return null;

    const startedAt = messages[0].createdAt;
    const lastMessageAt = messages[messages.length - 1].createdAt;
    for (const m of messages) m.toolCalls = sanitizeToolCalls(m.toolCalls, options.redact);
    const title = sanitizeTitle(
      customTitle ? scrub(customTitle) : deriveTitle(firstUserText, `Cursor ${file.externalId.slice(0, 12)}`),
      options.redact
    );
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
        modelPrimary,
        messageCount: messages.length,
        totalInputTokens: 0,
        totalOutputTokens: 0,
        totalCacheReadTokens: 0,
        startedAt,
        lastMessageAt,
        sourceFile: file.filePath,
        contentHash,
      },
      messages,
    };
  }
}
