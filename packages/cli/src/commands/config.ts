import fs from 'node:fs/promises';
import { ALL_PROVIDER_IDS, getConfigPath, loadConfig, saveConfig, type ProviderId } from '@memmix/core';
import pc from 'picocolors';

export async function runConfig(opts: {
  device?: string;
  dashboard?: string;
  redact?: string;
  account?: string;
  reset?: boolean;
}): Promise<void> {
  if (opts.reset) {
    await fs.rm(getConfigPath(), { force: true });
    console.log(pc.yellow('Removed Memmix config.json. Run `memmix init` to reconfigure.'));
    return;
  }

  const config = await loadConfig();
  if (!config) {
    console.error(pc.red('No config found. Run `memmix init` first.'));
    process.exitCode = 1;
    return;
  }

  let modified = false;
  if (opts.device) {
    config.deviceId = opts.device;
    modified = true;
  }
  if (opts.dashboard) {
    config.dashboardUrl = opts.dashboard;
    modified = true;
  }
  if (opts.redact !== undefined) {
    config.redactSecrets = opts.redact === 'true';
    modified = true;
  }
  if (opts.account) {
    const [prov, label] = opts.account.split('=');
    const pid = prov as ProviderId;
    if (prov && label && ALL_PROVIDER_IDS.includes(pid)) {
      config.providers[pid] = {
        ...(config.providers[pid] ?? { enabled: true, accountLabel: 'default' }),
        accountLabel: label,
      };
      modified = true;
    } else {
      console.error(pc.red('Invalid --account format. Use e.g. `--account antigravity=work`'));
      process.exitCode = 1;
      return;
    }
  }

  if (modified) {
    await saveConfig(config);
    console.log(pc.green('✓ Updated configuration.'));
  }

  console.log(JSON.stringify(config, null, 2));
}
