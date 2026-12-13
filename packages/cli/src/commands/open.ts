import { execFile } from 'node:child_process';
import os from 'node:os';
import { loadConfig } from '@memmix/core';
import pc from 'picocolors';

export const DEFAULT_DASHBOARD_URL = 'https://memmix.raghavsingla.tech/dashboard';

export async function resolveDashboardUrl(override?: string, local?: boolean): Promise<string> {
  if (local) return 'http://localhost:3456/dashboard';
  if (override) return override;
  if (process.env.MEMMIX_DASHBOARD_URL) return process.env.MEMMIX_DASHBOARD_URL;
  const cfg = await loadConfig();
  return cfg?.dashboardUrl || DEFAULT_DASHBOARD_URL;
}

export async function runOpen(opts: { url?: string; local?: boolean; printOnly?: boolean }): Promise<void> {
  const target = await resolveDashboardUrl(opts.url, opts.local);
  console.log(`\n${pc.bold('Memmix Dashboard:')} ${pc.cyan(target)}\n`);
  if (opts.printOnly) return;

  const platform = os.platform();
  try {
    if (platform === 'win32') {
      execFile('cmd.exe', ['/c', 'start', '', target]);
    } else if (platform === 'darwin') {
      execFile('open', [target]);
    } else {
      execFile('xdg-open', [target]);
    }
    console.log(pc.dim('Opened in your default browser. Sign in and connect your GitHub / MongoDB / PostgreSQL source.'));
  } catch {
    console.log(pc.yellow('Could not auto-open browser. Paste the URL above into your browser.'));
  }
}
