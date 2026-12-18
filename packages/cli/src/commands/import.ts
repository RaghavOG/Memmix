import path from 'node:path';
import { importWebHistory, loadConfig, type WebImportSource } from '@memmix/core';
import pc from 'picocolors';

export async function runImport(
  filePath: string,
  opts: { from?: string }
): Promise<void> {
  const src = (opts.from || 'chatgpt').toLowerCase();
  if (src !== 'chatgpt' && src !== 'claude' && src !== 'claude-web') {
    console.error(pc.red('Invalid --from source. Use `--from chatgpt` or `--from claude`.'));
    process.exitCode = 1;
    return;
  }

  const normalizedSource: WebImportSource = src === 'chatgpt' ? 'chatgpt' : 'claude-web';
  const config = await loadConfig();
  const absPath = path.resolve(filePath);
  const res = await importWebHistory({
    source: normalizedSource,
    filePath: absPath,
    deviceId: config?.deviceId,
    redact: config?.redactSecrets ?? true,
  });

  console.log(
    pc.green(
      `✓ Imported ${res.importedCount} ${normalizedSource} conversation${res.importedCount === 1 ? '' : 's'} into ${pc.cyan(res.targetDir)}`
    )
  );
  console.log(pc.dim('Run `memmix serve` to search/browse them or `memmix sync` to push to your remote storage.'));
}
