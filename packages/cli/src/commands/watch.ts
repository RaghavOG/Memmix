import { getProviderAdapter, loadConfig, type ProviderId } from '@memmix/core';
import chokidar from 'chokidar';
import pc from 'picocolors';
import { runSync } from './sync.js';

export async function runWatch(opts: { debounce?: string }): Promise<void> {
  const config = await loadConfig();
  if (!config) {
    console.error(pc.red('No Memmix configuration found. Run `memmix init` first.'));
    process.exitCode = 1;
    return;
  }

  const debounceMs = Math.max(1000, Number(opts.debounce || 5000));
  const enabledProviders = (Object.keys(config.providers) as ProviderId[]).filter((id) => Boolean(config.providers[id]?.enabled));
  const watchPaths = enabledProviders.map((id) => getProviderAdapter(id, config).getBaseDir());

  console.log(pc.cyan('Running initial sync before watching...'));
  await runSync({});

  console.log(pc.bold('\nWatching for conversation updates:'));
  for (const p of watchPaths) {
    console.log(`  • ${pc.dim(p)}`);
  }
  console.log(pc.dim(`Debounce: ${debounceMs}ms · Press Ctrl+C to stop\n`));

  let timer: NodeJS.Timeout | null = null;
  let running = false;

  const scheduleSync = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(async () => {
      if (running) return;
      running = true;
      try {
        await runSync({});
      } catch (err) {
        console.error(pc.red('Watch sync failed:'), err instanceof Error ? err.message : String(err));
      } finally {
        running = false;
      }
    }, debounceMs);
  };

  const watcher = chokidar.watch(watchPaths, {
    ignoreInitial: true,
    persistent: true,
    awaitWriteFinish: { stabilityThreshold: 1000, pollInterval: 250 },
  });

  watcher.on('add', (file) => {
    if (file.endsWith('.jsonl') || file.endsWith('.md')) scheduleSync();
  });
  watcher.on('change', (file) => {
    if (file.endsWith('.jsonl') || file.endsWith('.md')) scheduleSync();
  });

  process.on('SIGINT', async () => {
    console.log(pc.dim('\nStopping Memmix watcher...'));
    await watcher.close();
    process.exit(0);
  });
}
