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

/** Return the normalized URL when it is an absolute http(s) URL, else null. */
export function validateHttpUrl(raw: string): string | null {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return u.toString();
  } catch {
    return null;
  }
}

/**
 * Open an http(s) URL in the default browser without going through a shell (no cmd.exe on Windows,
 * so `&`, `|` and `^` in the URL can't run commands). Throws for anything that isn't http(s).
 */
export function openUrlInBrowser(raw: string): void {
  const url = validateHttpUrl(raw);
  if (!url) throw new Error(`Refusing to open non-http(s) URL: ${raw}`);
  const platform = os.platform();
  const onError = () => undefined;
  if (platform === 'win32') {
    execFile('rundll32', ['url.dll,FileProtocolHandler', url], onError);
  } else if (platform === 'darwin') {
    execFile('open', [url], onError);
  } else {
    execFile('xdg-open', [url], onError);
  }
}

export async function runOpen(opts: { url?: string; local?: boolean; printOnly?: boolean }): Promise<void> {
  const target = await resolveDashboardUrl(opts.url, opts.local);
  console.log(`\n${pc.bold('Memmix Dashboard:')} ${pc.cyan(target)}\n`);
  if (opts.printOnly) return;

  try {
    openUrlInBrowser(target);
    console.log(pc.dim('Opened in your default browser. Sign in and connect your GitHub / MongoDB / PostgreSQL source.'));
  } catch {
    console.log(pc.yellow('Could not auto-open browser. Paste the URL above into your browser.'));
  }
}
