import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  getProviderAdapter,
  loadConfig,
  renderSessionMarkdown,
  type ProviderId,
} from '@memmix/core';
import pc from 'picocolors';

export async function runExport(opts: { format?: string; out?: string; provider?: string }): Promise<void> {
  const config = await loadConfig();
  const format = (opts.format || 'md').toLowerCase() === 'json' ? 'json' : 'md';
  const outDir = path.resolve(opts.out || './memmix-export');
  const deviceId = config?.deviceId || os.hostname().toLowerCase().replace(/[^a-z0-9-_]/g, '-');
  const redact = config?.redactSecrets ?? true;

  const providerIds: ProviderId[] = opts.provider
    ? [opts.provider as ProviderId]
    : ['antigravity', 'claude-code', 'codex'];

  await fs.mkdir(outDir, { recursive: true });
  let exported = 0;

  for (const id of providerIds) {
    const adapter = getProviderAdapter(id, config);
    const files = await adapter.discover();
    const accountLabel = config?.providers[id]?.accountLabel || 'default';

    for (const file of files) {
      const bundle = await adapter.parse(file, { deviceId, accountLabel, redact });
      if (!bundle) continue;

      const destDir = path.join(outDir, id);
      await fs.mkdir(destDir, { recursive: true });
      const safeName = file.externalId.replace(/[^a-z0-9._-]/gi, '_');

      if (format === 'json') {
        await fs.writeFile(path.join(destDir, `${safeName}.json`), JSON.stringify(bundle, null, 2), 'utf8');
      } else {
        await fs.writeFile(
          path.join(destDir, `${safeName}.md`),
          renderSessionMarkdown(bundle.session, bundle.messages),
          'utf8'
        );
      }
      exported++;
    }
  }

  console.log(pc.green(`✓ Exported ${exported} session(s) as ${format.toUpperCase()} to ${pc.cyan(outDir)}`));
}
