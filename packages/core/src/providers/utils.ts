import crypto from 'node:crypto';
import fs from 'node:fs/promises';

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
