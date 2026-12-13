import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { detectAllProviders, detectCredentialBackend, loadConfig } from '@memmix/core';
import pc from 'picocolors';
import { buildStorageAdapter } from '../storage-factory.js';

const execFileAsync = promisify(execFile);

export async function runDoctor(): Promise<void> {
  console.log(pc.bold('\nMemmix Doctor\n'));

  const nodeMajor = Number(process.versions.node.split('.')[0]);
  console.log(`${nodeMajor >= 20 ? pc.green('✓') : pc.red('✗')} Node.js v${process.versions.node} (requires >=20)`);

  try {
    const { stdout } = await execFileAsync('git', ['--version']);
    console.log(`${pc.green('✓')} ${stdout.trim()}`);
  } catch {
    console.log(`${pc.yellow('!')} git CLI not found (required for GitHub repository sync)`);
  }

  try {
    const { stdout } = await execFileAsync('gh', ['--version']);
    console.log(`${pc.green('✓')} ${stdout.split('\n')[0].trim()}`);
  } catch {
    console.log(`${pc.dim('○')} gh CLI not installed (optional)`);
  }

  const cred = detectCredentialBackend();
  console.log(`${pc.green('✓')} Credential backend: ${cred.backend}`);

  const config = await loadConfig();
  if (!config) {
    console.log(`${pc.yellow('!')} Memmix not initialized yet (run \`memmix init\`)`);
    return;
  }
  console.log(`${pc.green('✓')} Config loaded (device=${config.deviceId}, storage=${config.storage})`);

  const providers = await detectAllProviders(config);
  for (const p of providers) {
    console.log(
      `${p.detected ? pc.green('✓') : pc.dim('○')} ${p.displayName}: ${p.detected ? `${p.sessionCount} chats` : 'not found'}`
    );
  }

  try {
    const adapter = await buildStorageAdapter(config);
    await adapter.connect();
    await adapter.close();
    console.log(`${pc.green('✓')} Storage connection (${adapter.name}) verified`);
  } catch (err) {
    console.log(
      `${pc.red('✗')} Storage connection failed: ${err instanceof Error ? err.message : String(err)}`
    );
    process.exitCode = 1;
  }
  console.log('');
}
