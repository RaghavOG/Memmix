import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { redactDeep, sanitizeText } from '../redact.js';
import type { NormalizedArtifact, NormalizedMessage, NormalizedToolCall } from '../types.js';

export async function fileExists(targetPath: string): Promise<boolean> {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

export async function readJsonlLines<T = Record<string, unknown>>(filePath: string): Promise<T[]> {
  const raw = await fs.readFile(filePath, 'utf8');
  const lines = raw.split(/\r?\n/);
  const items: T[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      items.push(JSON.parse(trimmed) as T);
    } catch {
      // Skip partial trailing line while an agent is actively writing
    }
  }
  return items;
}

export function sha256(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

export function deriveTitle(firstUserMessage: string | undefined, fallback: string): string {
  if (!firstUserMessage) return fallback;
  const clean = firstUserMessage
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return fallback;
  return clean.length > 84 ? `${clean.slice(0, 81)}...` : clean;
}

export function decodeClaudeProjectDir(dirName: string): string {
  // Claude replaces path separators and non-alphanumerics with '-'
  if (dirName.startsWith('-')) {
    return dirName.replace(/-/g, '/');
  }
  return dirName;
}

/** Redact secrets inside tool-call inputs (deep) and outputs when redaction is enabled. */
export function sanitizeToolCalls(
  toolCalls: NormalizedToolCall[] | undefined,
  redact: boolean
): NormalizedToolCall[] | undefined {
  if (!toolCalls || !redact) return toolCalls;
  return toolCalls.map((tc) => ({
    ...tc,
    input: tc.input === undefined ? undefined : redactDeep(tc.input),
    output: typeof tc.output === 'string' ? sanitizeText(tc.output, { redact }) : tc.output,
  }));
}

/** Redact a session title when redaction is enabled. */
export function sanitizeTitle(title: string, redact: boolean): string {
  return redact ? sanitizeText(title, { redact }) : title;
}

/**
 * Hash the full normalized content of a session (roles, text, thinking, tool inputs/outputs,
 * timestamps, token usage) plus the redact flag so any edit or redaction toggle re-syncs.
 */
export function computeContentHash(
  messages: NormalizedMessage[],
  redact: boolean,
  extra?: { title?: string; artifacts?: NormalizedArtifact[] }
): string {
  const normalized = messages.map((m) => ({
    id: m.id,
    role: m.role,
    content: m.content,
    thinking: m.thinking ?? null,
    model: m.model ?? null,
    createdAt: m.createdAt,
    inputTokens: m.inputTokens ?? null,
    outputTokens: m.outputTokens ?? null,
    cacheReadTokens: m.cacheReadTokens ?? null,
    toolCalls: (m.toolCalls ?? []).map((tc) => ({
      id: tc.id ?? null,
      name: tc.name,
      status: tc.status ?? null,
      input: tc.input ?? null,
      output: tc.output ?? null,
    })),
  }));
  return sha256(
    JSON.stringify({
      redact,
      title: extra?.title ?? null,
      artifacts: (extra?.artifacts ?? []).map((a) => ({ f: a.filename, c: a.content, u: a.updatedAt ?? null })),
      messages: normalized,
    })
  );
}
