import { execFile, spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import * as p from '@clack/prompts';
import {
  getProviderAdapter,
  listRecentLocalSessions,
  loadConfig,
  performHandoff,
  type ProviderId,
} from '@memmix/core';
import pc from 'picocolors';

const execFileAsync = promisify(execFile);

async function copyToClipboard(text: string): Promise<boolean> {
  const platform = os.platform();
  try {
    if (platform === 'win32') {
      await execFileAsync('powershell.exe', [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `Set-Clipboard -Value '${text.replace(/'/g, "''")}'`,
      ]);
      return true;
    }
    if (platform === 'darwin') {
      const child = spawn('pbcopy');
      child.stdin.write(text);
      child.stdin.end();
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export async function runHandoff(opts: {
  from?: string;
  to?: string;
  session?: string;
  cwd?: string;
  limit?: string;
  launch?: boolean;
  includeTools?: boolean;
  includeThinking?: boolean;
}): Promise<void> {
  const config = await loadConfig();
  const deviceId = config?.deviceId || os.hostname().toLowerCase().replace(/[^a-z0-9-_]/g, '-');
  const fromFilter = opts.from as ProviderId | undefined;

  const candidates = await listRecentLocalSessions(fromFilter, deviceId);
  if (candidates.length === 0) {
    console.error(pc.red('No local sessions found to hand off.'));
    process.exitCode = 1;
    return;
  }

  let chosen = opts.session
    ? candidates.find(
        (c) =>
          c.externalId === opts.session ||
          c.externalId.includes(opts.session!) ||
          c.title.toLowerCase().includes(opts.session!.toLowerCase())
      )
    : undefined;

  if (!chosen) {
    if (opts.session) {
      console.error(pc.red(`No session matched "${opts.session}".`));
      process.exitCode = 1;
      return;
    }

    const picked = await p.select({
      message: 'Select a conversation to continue in another AI tool:',
      options: candidates.slice(0, 25).map((c) => ({
        value: c.filePath,
        label: `[${c.provider}] ${c.title}`,
        hint: `${c.externalId.slice(0, 12)} · ${new Date(c.lastMessageAt).toLocaleString()}`,
      })),
    });
    if (p.isCancel(picked)) {
      p.cancel('Handoff cancelled.');
      return;
    }
    chosen = candidates.find((c) => c.filePath === picked);
  }

  if (!chosen) return;

  let targetProvider = opts.to as ProviderId | undefined;
  if (!targetProvider) {
    const pickedTarget = await p.select({
      message: `Continue this ${pc.cyan(chosen.provider)} chat inside which tool?`,
      options: (['claude-code', 'codex', 'antigravity'] as ProviderId[])
        .filter((id) => id !== chosen!.provider)
        .map((id) => ({
          value: id,
          label: id === 'claude-code' ? 'Claude Code (claude --resume)' : id === 'codex' ? 'OpenAI Codex (codex resume)' : 'Antigravity (workspace handoff + clipboard)',
        })),
    });
    if (p.isCancel(pickedTarget)) {
      p.cancel('Handoff cancelled.');
      return;
    }
    targetProvider = pickedTarget as ProviderId;
  }

  const adapter = getProviderAdapter(chosen.provider, config);
  const files = await adapter.discover();
  const file = files.find((f) => f.filePath === chosen!.filePath);
  if (!file) {
    console.error(pc.red('Selected session file no longer exists on disk.'));
    process.exitCode = 1;
    return;
  }

  const accountLabel = config?.providers[chosen.provider]?.accountLabel || 'default';
  const bundle = await adapter.parse(file, {
    deviceId,
    accountLabel,
    redact: config?.redactSecrets ?? true,
  });
  if (!bundle) {
    console.error(pc.red('Selected session had no parseable messages.'));
    process.exitCode = 1;
    return;
  }

  const targetCwd = path.resolve(opts.cwd || bundle.session.projectPath || process.cwd());
  const result = await performHandoff({
    bundle,
    targetProvider,
    cwd: targetCwd,
    maxMessages: opts.limit ? Number(opts.limit) : 80,
    includeTools: Boolean(opts.includeTools),
    includeThinking: Boolean(opts.includeThinking),
  });

  const copied = await copyToClipboard(result.promptText);

  console.log('');
  console.log(pc.green(`✓ Cross-provider handoff ready (${result.sourceProvider} → ${result.targetProvider})`));
  console.log(`  Source Chat:  ${pc.dim(bundle.session.title)}`);
  console.log(`  Target File:  ${pc.cyan(result.targetFilePath)}`);
  console.log(`  Handoff MD:   ${pc.dim(result.handoffMarkdownPath)}`);
  if (copied) {
    console.log(`  Clipboard:    ${pc.green('continuation prompt copied')}`);
  }
  console.log('');

  if (result.resumeCommand) {
    console.log(`Run this in ${pc.cyan(targetCwd)} to continue:`);
    console.log(`  ${pc.bold(pc.cyan(result.resumeCommand))}`);
    console.log('');

    if (opts.launch) {
      const [bin, ...args] = result.resumeCommand.split(' ');
      const child = spawn(bin, args, { cwd: targetCwd, stdio: 'inherit', shell: true });
      await new Promise<void>((resolve) => {
        child.on('exit', () => resolve());
      });
    }
  } else {
    console.log('Open Antigravity in that workspace and paste the prompt from your clipboard.');
  }
}
