import {
  detectCredentialBackend,
  getConfigPath,
  getSecret,
  loadConfig,
  loadSyncState,
  type ProviderId,
} from '@memmix/core';
import pc from 'picocolors';

export async function runStatus(): Promise<void> {
  const config = await loadConfig();
  if (!config) {
    console.log(pc.yellow('Memmix is not initialized yet. Run `memmix init`.'));
    return;
  }

  const state = await loadSyncState();
  const backend = detectCredentialBackend().backend;

  const [hasGh, hasMongo, hasPg] = await Promise.all([
    getSecret('github_token').then(Boolean),
    getSecret('mongodb_uri').then(Boolean),
    getSecret('postgres_uri').then(Boolean),
  ]);

  console.log(pc.bold('\nMemmix Status\n'));
  console.log(`Device ID:     ${pc.cyan(config.deviceId)}`);
  console.log(`Config File:   ${pc.dim(getConfigPath())}`);
  console.log(`Storage Mode:  ${pc.cyan(config.storage)}`);
  console.log(`Redaction:     ${config.redactSecrets ? pc.green('enabled') : pc.yellow('disabled')}`);
  console.log(`Last Sync:     ${state.lastSyncAt ? pc.green(state.lastSyncAt) : pc.dim('never')}`);
  console.log(`Tracked Files: ${pc.cyan(String(Object.keys(state.files).length))}`);
  console.log('');
  console.log(pc.bold('Credentials:'));
  console.log(`  Backend:     ${backend}`);
  console.log(`  GitHub PAT:  ${hasGh ? pc.green('stored') : pc.dim('not set')}`);
  console.log(`  MongoDB URI: ${hasMongo ? pc.green('stored') : pc.dim('not set')}`);
  console.log(`  Postgres URI:${hasPg ? pc.green('stored') : pc.dim('not set')}`);
  console.log('');
  console.log(pc.bold('Providers:'));
  for (const id of Object.keys(config.providers) as ProviderId[]) {
    const p = config.providers[id];
    if (!p) continue;
    console.log(
      `  ${p.enabled ? pc.green('✓') : pc.dim('○')} ${id.padEnd(13)} account=${pc.cyan(p.accountLabel)}`
    );
  }
  console.log('');
}
