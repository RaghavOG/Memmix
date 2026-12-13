import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { getMemmixHome } from './config.js';
import { ClaudeCodeProvider } from './providers/claude-code.js';
import { CodexProvider } from './providers/codex.js';
import { renderSessionMarkdown } from './storage/markdown.js';
import type { NormalizedMessage, NormalizedSession, ProviderId, SessionBundle } from './types.js';

export interface HandoffOptions {
  bundle: SessionBundle;
  targetProvider: ProviderId;
  cwd?: string;
  maxMessages?: number;
}

export interface HandoffResult {
  sourceProvider: ProviderId;
  targetProvider: ProviderId;
  sourceSessionId: string;
  newSessionId: string;
  targetFilePath: string;
  handoffMarkdownPath: string;
  resumeCommand?: string;
  promptText: string;
}

export function encodeClaudeProjectPath(cwd: string): string {
  return cwd.replace(/[^a-zA-Z0-9]/g, '-');
}

function formatMessageForHandoff(m: NormalizedMessage): string {
  const parts: string[] = [];
  if (m.content?.trim()) parts.push(m.content.trim());
  if (m.toolCalls && m.toolCalls.length > 0) {
    const toolSummary = m.toolCalls
      .map((tc) => `- Tool \`${tc.name}\`${tc.status ? ` (${tc.status})` : ''}`)
      .join('\n');
    parts.push(`[Tools used]\n${toolSummary}`);
  }
  return parts.join('\n\n').trim();
}

export function buildHandoffMarkdown(session: NormalizedSession, messages: NormalizedMessage[], maxMessages = 60): string {
  const slice = messages.length > maxMessages ? messages.slice(-maxMessages) : messages;
  const header = [
    `# Memmix Cross-Provider Handoff`,
    '',
    `You are continuing an existing coding conversation originally started in **${session.provider}** on device \`${session.deviceId}\`.`,
    '',
    `- **Original Title:** ${session.title}`,
    `- **Original Session ID:** \`${session.externalId}\``,
    session.projectPath ? `- **Original Project:** \`${session.projectPath}\`` : '',
    session.gitBranch ? `- **Branch:** \`${session.gitBranch}\`` : '',
    `- **Messages Included:** ${slice.length} of ${messages.length}`,
    '',
    '---',
    '',
  ]
    .filter(Boolean)
    .join('\n');

  const body = renderSessionMarkdown(session, slice);
  return `${header}\n${body}`;
}

export async function performHandoff(options: HandoffOptions): Promise<HandoffResult> {
  const { bundle, targetProvider } = options;
  const { session, messages } = bundle;
  const maxMessages = options.maxMessages ?? 80;
  const selectedMessages = messages.length > maxMessages ? messages.slice(-maxMessages) : messages;

  let resolvedCwd = process.cwd();
  if (options.cwd) {
    resolvedCwd = path.resolve(options.cwd);
  } else if (session.projectPath) {
    try {
      const stat = await fs.stat(session.projectPath);
      if (stat.isDirectory()) resolvedCwd = path.resolve(session.projectPath);
    } catch {
      // Cross-device path does not exist on this machine; fall back to process.cwd()
    }
  }
  const cwd = resolvedCwd;

  const newSessionId = crypto.randomUUID();
  const handoffDir = path.join(getMemmixHome(), 'handoffs');
  await fs.mkdir(handoffDir, { recursive: true });
  const handoffMarkdownPath = path.join(handoffDir, `${newSessionId}.md`);
  const handoffMd = buildHandoffMarkdown(session, selectedMessages, maxMessages);
  await fs.writeFile(handoffMarkdownPath, handoffMd, 'utf8');

  const promptText = `Continue our previous ${session.provider} conversation ("${session.title}"). Read the full handoff transcript at ${handoffMarkdownPath} if needed and pick up right where we left off.`;

  if (targetProvider === 'claude-code') {
    const claudeBase = new ClaudeCodeProvider().getBaseDir();
    const projectSlug = encodeClaudeProjectPath(cwd);
    const targetDir = path.join(claudeBase, 'projects', projectSlug);
    await fs.mkdir(targetDir, { recursive: true });
    const targetFilePath = path.join(targetDir, `${newSessionId}.jsonl`);

    const lines: string[] = [];
    const rootUuid = crypto.randomUUID();
    const nowIso = new Date().toISOString();

    lines.push(
      JSON.stringify({
        type: 'system',
        uuid: rootUuid,
        parentUuid: null,
        sessionId: newSessionId,
        cwd,
        gitBranch: session.gitBranch || 'main',
        timestamp: session.startedAt || nowIso,
        version: '2.1.0',
        isSidechain: false,
        userType: 'external',
        message: {
          role: 'system',
          content: `Memmix handoff imported from ${session.provider} (${session.externalId}): ${session.title}`,
        },
      })
    );

    let parentUuid = rootUuid;
    for (const msg of selectedMessages) {
      const formatted = formatMessageForHandoff(msg);
      if (!formatted) continue;
      const role = msg.role === 'user' ? 'user' : 'assistant';
      const uuid = crypto.randomUUID();
      lines.push(
        JSON.stringify({
          type: role,
          uuid,
          parentUuid,
          sessionId: newSessionId,
          cwd,
          gitBranch: session.gitBranch || 'main',
          timestamp: msg.createdAt || nowIso,
          version: '2.1.0',
          isSidechain: false,
          userType: 'external',
          message: {
            role,
            content: formatted,
          },
        })
      );
      parentUuid = uuid;
    }

    await fs.writeFile(targetFilePath, lines.join('\n') + '\n', 'utf8');
    return {
      sourceProvider: session.provider,
      targetProvider,
      sourceSessionId: session.id,
      newSessionId,
      targetFilePath,
      handoffMarkdownPath,
      resumeCommand: `claude --resume ${newSessionId}`,
      promptText,
    };
  }

  if (targetProvider === 'codex') {
    const codexBase = new CodexProvider().getBaseDir();
    const now = new Date();
    const yyyy = String(now.getUTCFullYear());
    const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(now.getUTCDate()).padStart(2, '0');
    const stamp = now.toISOString().replace(/[:.]/g, '-').slice(0, 19);

    const targetDir = path.join(codexBase, 'sessions', yyyy, mm, dd);
    await fs.mkdir(targetDir, { recursive: true });
    const targetFilePath = path.join(targetDir, `rollout-${stamp}-${newSessionId}.jsonl`);

    const lines: string[] = [];
    lines.push(
      JSON.stringify({
        timestamp: now.toISOString(),
        type: 'session_meta',
        session_id: newSessionId,
        cwd,
        model: session.modelPrimary || 'gpt-5-codex',
        aiTitle: session.title,
        payload: {
          id: newSessionId,
          cwd,
          model: session.modelPrimary || 'gpt-5-codex',
          git: session.gitBranch ? { branch: session.gitBranch } : undefined,
          source: 'memmix-handoff',
        },
      })
    );

    for (const msg of selectedMessages) {
      const formatted = formatMessageForHandoff(msg);
      if (!formatted) continue;
      const role = msg.role === 'user' ? 'user' : 'assistant';
      const contentType = role === 'user' ? 'input_text' : 'output_text';
      lines.push(
        JSON.stringify({
          timestamp: msg.createdAt || now.toISOString(),
          type: 'response_item',
          payload: {
            type: 'message',
            role,
            content: [{ type: contentType, text: formatted }],
          },
        })
      );
    }

    await fs.writeFile(targetFilePath, lines.join('\n') + '\n', 'utf8');
    return {
      sourceProvider: session.provider,
      targetProvider,
      sourceSessionId: session.id,
      newSessionId,
      targetFilePath,
      handoffMarkdownPath,
      resumeCommand: `codex resume ${newSessionId}`,
      promptText,
    };
  }

  // Target = antigravity (writes workspace handoff file + prompt ready to paste in Antigravity IDE)
  const localHandoffPath = path.join(cwd, '.memmix-handoff.md');
  await fs.writeFile(localHandoffPath, handoffMd, 'utf8');
  return {
    sourceProvider: session.provider,
    targetProvider: 'antigravity',
    sourceSessionId: session.id,
    newSessionId,
    targetFilePath: localHandoffPath,
    handoffMarkdownPath,
    promptText: `Read .memmix-handoff.md in this workspace and continue our previous ${session.provider} conversation ("${session.title}") from where we left off.`,
  };
}

export async function listRecentLocalSessions(
  providerFilter?: ProviderId,
  deviceId = os.hostname().toLowerCase().replace(/[^a-z0-9-_]/g, '-')
): Promise<Array<{ provider: ProviderId; externalId: string; title: string; lastMessageAt: string; filePath: string; projectPath?: string }>> {
  const { getProviderAdapter } = await import('./providers/index.js');
  const providers: ProviderId[] = providerFilter ? [providerFilter] : ['antigravity', 'claude-code', 'codex'];
  const items: Array<{
    provider: ProviderId;
    externalId: string;
    title: string;
    lastMessageAt: string;
    filePath: string;
    projectPath?: string;
  }> = [];

  for (const pid of providers) {
    const adapter = getProviderAdapter(pid);
    const files = await adapter.discover();
    for (const f of files.slice(0, 20)) {
      const parsed = await adapter.parse(f, { deviceId, accountLabel: 'default', redact: true }).catch(() => null);
      if (!parsed) continue;
      items.push({
        provider: pid,
        externalId: f.externalId,
        title: parsed.session.title,
        lastMessageAt: parsed.session.lastMessageAt,
        filePath: f.filePath,
        projectPath: parsed.session.projectPath,
      });
    }
  }

  return items.sort((a, b) => new Date(b.lastMessageAt).getTime() - new Date(a.lastMessageAt).getTime());
}
