import { detectAllProviders, loadConfig } from '@memmix/core';
import pc from 'picocolors';

export async function runProviders(): Promise<void> {
  const config = await loadConfig();
  const results = await detectAllProviders(config);

  console.log(pc.bold('\nSupported AI Providers\n'));
  for (const res of results) {
    const enabled = config ? config.providers[res.provider]?.enabled : res.detected;
    const label = config?.providers[res.provider]?.accountLabel || 'default';
    console.log(`${res.detected ? pc.green('✓') : pc.dim('○')} ${pc.bold(res.displayName)} (${res.provider})`);
    console.log(`  Detected: ${res.detected ? pc.green('yes') : pc.dim('no')} · Sync: ${enabled ? pc.cyan('enabled') : pc.dim('disabled')} · Account: ${label}`);
    console.log(`  Base Dir: ${pc.dim(res.baseDir)}`);
    console.log(`  Sessions: ${pc.cyan(String(res.sessionCount))}`);
    console.log('');
  }
}
