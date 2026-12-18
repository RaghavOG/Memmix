import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { ensureMemmixDirs, getImportsDir } from '../config.js';
import { sanitizeText } from '../redact.js';
import type { NormalizedMessage, SessionBundle } from '../types.js';
import { deriveTitle, sha256 } from '../providers/utils.js';

export type WebImportSource = 'chatgpt' | 'claude-web';

interface ChatGptNode {
  id?: string;
  parent?: string | null;
  children?: string[];
  message?: {
    id?: string;
    author?: { role?: string };
    create_time?: number | null;
    content?: {
      content_type?: string;
      parts?: unknown[];
      text?: string;
    };
    metadata?: {
      model_slug?: string;
    };
  } | null;
}

interface ChatGptConversation {
  id?: string;
  conversation_id?: string;
  title?: string;
  create_time?: number;
  update_time?: number;
  current_node?: string;
  mapping?: Record<string, ChatGptNode>;
}

interface ClaudeWebMessage {
  uuid?: string;
  sender?: string;
  text?: string;
  created_at?: string;
  content?: Array<{
    type?: string;
    text?: string;
    thinking?: string;
    name?: string;
    input?: unknown;
  }>;
}

interface ClaudeWebConversation {
  uuid?: string;
  name?: string;
  created_at?: string;
  updated_at?: string;
  chat_messages?: ClaudeWebMessage[];
}

function toIsoFromEpoch(sec: number | null | undefined, fallback: string): string {
  if (typeof sec === 'number' && Number.isFinite(sec) && sec > 0) {
    const d = new Date(sec * 1000);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  return fallback;
}

/**
 * Minimal dependency-free ZIP extractor supporting Stored (method 0) and Deflate (method 8)
 * entries — sufficient to read `conversations.json` from official ChatGPT & Claude.ai export zips.
 */
function extractConversationsJsonFromZip(buf: Buffer): string {
  // Locate End of Central Directory (0x06054b50)
  let eocdOffset = -1;
  const minOffset = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minOffset; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('Invalid ZIP file: End of Central Directory not found');
  }

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  let cdOffset = buf.readUInt32LE(eocdOffset + 16);

  for (let idx = 0; idx < totalEntries; idx += 1) {
    if (buf.readUInt32LE(cdOffset) !== 0x02014b50) break;
    const method = buf.readUInt16LE(cdOffset + 10);
    const compSize = buf.readUInt32LE(cdOffset + 20);
    const nameLen = buf.readUInt16LE(cdOffset + 28);
    const extraLen = buf.readUInt16LE(cdOffset + 30);
    const commentLen = buf.readUInt16LE(cdOffset + 32);
    const localHeaderOffset = buf.readUInt32LE(cdOffset + 42);
    const fileName = buf.toString('utf8', cdOffset + 46, cdOffset + 46 + nameLen);

    cdOffset += 46 + nameLen + extraLen + commentLen;

    if (!fileName.toLowerCase().endsWith('conversations.json')) continue;

    if (buf.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw new Error('Corrupt ZIP local file header for conversations.json');
    }
    const localNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const compressed = buf.subarray(dataStart, dataStart + compSize);

    if (method === 0) return compressed.toString('utf8');
    if (method === 8) return zlib.inflateRawSync(compressed).toString('utf8');
    throw new Error(`Unsupported ZIP compression method ${method}`);
  }

  throw new Error('conversations.json not found inside ZIP archive');
}

function parseChatGptExport(
  items: ChatGptConversation[],
  deviceId: string,
  redact: boolean
): SessionBundle[] {
  const scrub = (s: string): string => sanitizeText(s, { redact });
  const bundles: SessionBundle[] = [];

  for (let cIdx = 0; cIdx < items.length; cIdx += 1) {
    const conv = items[cIdx];
    const extId = conv.id || conv.conversation_id || `chatgpt-${cIdx + 1}`;
    const sessionId = `chatgpt:${deviceId}:${extId}`;
    const mapping = conv.mapping || {};

    // Walk backward from current_node if available; otherwise iterate values sorted by create_time
    const orderedNodes: ChatGptNode[] = [];
    if (conv.current_node && mapping[conv.current_node]) {
      const visited = new Set<string>();
      let curId: string | null | undefined = conv.current_node;
      while (curId && mapping[curId] && !visited.has(curId)) {
        visited.add(curId);
        orderedNodes.push(mapping[curId]);
        curId = mapping[curId].parent;
      }
      orderedNodes.reverse();
    } else {
      orderedNodes.push(
        ...Object.values(mapping).sort(
          (a, b) => (a.message?.create_time ?? 0) - (b.message?.create_time ?? 0)
        )
      );
    }

    const fallbackStart = toIsoFromEpoch(conv.create_time, new Date().toISOString());
    const messages: NormalizedMessage[] = [];
    let firstUserText: string | undefined;
    let modelPrimary: string | undefined;

    for (const node of orderedNodes) {
      const msg = node.message;
      if (!msg || !msg.content) continue;
      const authorRole = (msg.author?.role || '').toLowerCase();
      if (authorRole === 'system' && msg.content.content_type === 'user_editable_context') continue;

      const role =
        authorRole === 'user' ? 'user' : authorRole === 'assistant' ? 'assistant' : authorRole === 'tool' ? 'tool' : 'system';

      let text = '';
      if (Array.isArray(msg.content.parts)) {
        text = msg.content.parts
          .map((p) => (typeof p === 'string' ? p : p && typeof p === 'object' && 'text' in p ? String((p as { text?: unknown }).text || '') : ''))
          .filter(Boolean)
          .join('\n');
      } else if (typeof msg.content.text === 'string') {
        text = msg.content.text;
      }

      const clean = scrub(text.trim());
      if (!clean) continue;
      if (role === 'user' && !firstUserText) firstUserText = clean;
      const model = msg.metadata?.model_slug;
      if (model && !modelPrimary) modelPrimary = model;

      messages.push({
        id: msg.id || `${sessionId}:m:${messages.length}`,
        sessionId,
        sequenceIndex: messages.length,
        role,
        content: clean,
        model,
        createdAt: toIsoFromEpoch(msg.create_time, fallbackStart),
      });
    }

    if (messages.length === 0) continue;

    const startedAt = toIsoFromEpoch(conv.create_time, messages[0].createdAt);
    const lastMessageAt = toIsoFromEpoch(conv.update_time, messages[messages.length - 1].createdAt);
    const title = conv.title ? scrub(conv.title) : deriveTitle(firstUserText, `ChatGPT ${extId}`);
    const contentHash = sha256(messages.map((m) => `${m.role}:${m.content}:${m.createdAt}`).join('|'));

    bundles.push({
      session: {
        id: sessionId,
        externalId: extId,
        provider: 'chatgpt',
        deviceId,
        accountLabel: 'imported',
        title,
        projectPath: 'import:chatgpt',
        modelPrimary: modelPrimary || 'chatgpt',
        messageCount: messages.length,
        totalInputTokens: 0,
        totalOutputTokens: 0,
        totalCacheReadTokens: 0,
        startedAt,
        lastMessageAt,
        sourceFile: `${extId}.json`,
        contentHash,
      },
      messages,
    });
  }

  return bundles;
}

function parseClaudeWebExport(
  items: ClaudeWebConversation[],
  deviceId: string,
  redact: boolean
): SessionBundle[] {
  const scrub = (s: string): string => sanitizeText(s, { redact });
  const bundles: SessionBundle[] = [];

  for (let cIdx = 0; cIdx < items.length; cIdx += 1) {
    const conv = items[cIdx];
    const extId = conv.uuid || `claude-web-${cIdx + 1}`;
    const sessionId = `claude-web:${deviceId}:${extId}`;
    const fallbackIso = conv.created_at || new Date().toISOString();
    const messages: NormalizedMessage[] = [];
    let firstUserText: string | undefined;

    for (const cm of conv.chat_messages || []) {
      const role = cm.sender === 'human' || cm.sender === 'user' ? 'user' : 'assistant';
      const parts: string[] = [];
      let thinking: string | undefined;

      if (typeof cm.text === 'string' && cm.text.trim()) {
        parts.push(cm.text.trim());
      } else if (Array.isArray(cm.content)) {
        for (const blk of cm.content) {
          if (blk.type === 'thinking' && blk.thinking) {
            thinking = scrub(blk.thinking.trim());
          } else if (blk.text) {
            parts.push(blk.text.trim());
          }
        }
      }

      const clean = scrub(parts.join('\n').trim());
      if (!clean && !thinking) continue;
      if (role === 'user' && !firstUserText && clean) firstUserText = clean;

      messages.push({
        id: cm.uuid || `${sessionId}:m:${messages.length}`,
        sessionId,
        sequenceIndex: messages.length,
        role,
        content: clean,
        thinking,
        model: 'claude.ai',
        createdAt: cm.created_at || fallbackIso,
      });
    }

    if (messages.length === 0) continue;

    const startedAt = conv.created_at || messages[0].createdAt;
    const lastMessageAt = conv.updated_at || messages[messages.length - 1].createdAt;
    const title = conv.name ? scrub(conv.name) : deriveTitle(firstUserText, `Claude.ai ${extId}`);
    const contentHash = sha256(messages.map((m) => `${m.role}:${m.content}:${m.createdAt}`).join('|'));

    bundles.push({
      session: {
        id: sessionId,
        externalId: extId,
        provider: 'claude-web',
        deviceId,
        accountLabel: 'imported',
        title,
        projectPath: 'import:claude-web',
        modelPrimary: 'claude.ai',
        messageCount: messages.length,
        totalInputTokens: 0,
        totalOutputTokens: 0,
        totalCacheReadTokens: 0,
        startedAt,
        lastMessageAt,
        sourceFile: `${extId}.json`,
        contentHash,
      },
      messages,
    });
  }

  return bundles;
}

export async function importWebHistory(opts: {
  source: WebImportSource;
  filePath?: string;
  rawJson?: string;
  deviceId?: string;
  redact?: boolean;
}): Promise<{ importedCount: number; targetDir: string; sessionIds: string[] }> {
  await ensureMemmixDirs();
  let jsonText = opts.rawJson;
  if (!jsonText && opts.filePath) {
    if (opts.filePath.toLowerCase().endsWith('.zip')) {
      const buf = await fs.readFile(opts.filePath);
      jsonText = extractConversationsJsonFromZip(buf);
    } else {
      jsonText = await fs.readFile(opts.filePath, 'utf8');
    }
  }
  if (!jsonText) {
    throw new Error('Either filePath or rawJson is required for web history import.');
  }

  const parsed = JSON.parse(jsonText) as unknown;
  const items = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && 'conversations' in parsed && Array.isArray((parsed as { conversations: unknown }).conversations)
      ? (parsed as { conversations: unknown[] }).conversations
      : [parsed];

  const deviceId = opts.deviceId || os.hostname().toLowerCase().replace(/[^a-z0-9-_]/g, '-');
  const redact = opts.redact ?? true;

  const bundles =
    opts.source === 'chatgpt'
      ? parseChatGptExport(items as ChatGptConversation[], deviceId, redact)
      : parseClaudeWebExport(items as ClaudeWebConversation[], deviceId, redact);

  const targetDir = path.join(getImportsDir(), opts.source);
  await fs.mkdir(targetDir, { recursive: true, mode: 0o700 });

  const sessionIds: string[] = [];
  for (const b of bundles) {
    const safeName = b.session.externalId.replace(/[^a-zA-Z0-9._-]/g, '_');
    const outFile = path.join(targetDir, `${safeName}.json`);
    b.session.sourceFile = outFile;
    await fs.writeFile(outFile, JSON.stringify(b, null, 2), { encoding: 'utf8', mode: 0o600 });
    sessionIds.push(b.session.id);
  }

  return {
    importedCount: bundles.length,
    targetDir,
    sessionIds,
  };
}
