import { detectAllProviders, getProviderAdapter, loadConfig, type ProviderId } from '@memmix/core';
import pc from 'picocolors';

export async function runScan(opts: { provider?: string; json?: boolean }): Promise<void> {
  const config = await loadConfig();
  const providers = opts.provider
    ? [await getProviderAdapter(opts.provider as ProviderId, config).detect()]
    : await detectAllProviders(config);

  const details = await Promise.all(
    providers.map(async (p) => {
      const adapter = getProviderAdapter(p.provider, config);
      const files = p.detected ? await adapter.discover() : [];
      const totalBytes = files.reduce((sum, f) => sum + f.size, 0);
      const latest = files[0]?.mtimeMs ? new Date(files[0].mtimeMs).toISOString() : null;
      return { ...p, totalBytes, latest };
    })
  );

  if (opts.json) {
    console.log(JSON.stringify(details, null, 2));
    return;
  }

  console.log(pc.bold('\nMemmix Local Scan\n'));
  for (const item of details) {
    const icon = item.detected ? pc.green('✓') : pc.dim('○');
    const mb = (item.totalBytes / (1024 * 1024)).toFixed(2);
    console.log(`${icon} ${pc.bold(item.displayName)} (${item.provider})`);
    console.log(`  Path:     ${pc.dim(item.baseDir)}`);
    console.log(`  Chats:    ${pc.cyan(String(item.sessionCount))} (${mb} MB)`);
    if (item.latest) console.log(`  Latest:   ${pc.dim(item.latest)}`);
    console.log('');
  }
}
