import { execFile } from 'node:child_process';
import os from 'node:os';
import { promisify } from 'node:util';
import * as p from '@clack/prompts';
import {
  ALL_PROVIDER_IDS,
  createDefaultConfig,
  detectAllProviders,
  detectCredentialBackend,
  getConfigPath,
  loadConfig,
  saveConfig,
  setSecret,
  type ProviderId,
  type StorageDestinationType,
} from '@memmix/core';
import pc from 'picocolors';
import { resolveDashboardUrl } from './open.js';

const execFileAsync = promisify(execFile);

async function tryGhAuthToken(): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync('gh', ['auth', 'token']);
    const t = stdout.trim();
    return t || null;
  } catch {
    return null;
  }
}

export async function runInit(opts: { storage?: string }): Promise<void> {
  p.intro(pc.bgCyan(pc.black(' Memmix Setup ')));

  const existing = await loadConfig();
  const detections = await detectAllProviders(existing);

  p.note(
    detections
      .map((d) =>
        d.detected
          ? `${pc.green('✓')} ${pc.bold(d.displayName)} — ${pc.dim(`${d.sessionCount} chats (${d.baseDir})`)}`
          : `${pc.dim('○')} ${d.displayName} — ${pc.dim('not detected locally')}`
      )
      .join('\n'),
    'STEP 1 OF 3 · PROVIDERS'
  );

  const selectedProviders = (await p.multiselect({
    message: 'Which AI tools do you want Memmix to sync? (Press Space to toggle, Enter to confirm)',
    options: detections.map((d) => ({
      value: d.provider,
      label: d.displayName,
      hint: d.detected ? `${d.sessionCount} detected` : 'not found yet (will watch if created)',
    })),
    initialValues: detections.filter((d) => d.detected).map((d) => d.provider),
    required: true,
  })) as ProviderId[];

  if (p.isCancel(selectedProviders)) {
    p.cancel('Setup cancelled.');
    process.exit(0);
  }

  const config = existing ?? createDefaultConfig();
  for (const id of ALL_PROVIDER_IDS) {
    config.providers[id] = {
      ...(config.providers[id] ?? { enabled: false, accountLabel: 'default' }),
      enabled: selectedProviders.includes(id),
    };
  }

  for (const id of selectedProviders) {
    const cur = config.providers[id] ?? { enabled: true, accountLabel: 'default' };
    const label = await p.text({
      message: `Account label for ${pc.cyan(id)} (helps separate work vs personal IDs):`,
      placeholder: cur.accountLabel || 'default',
      defaultValue: cur.accountLabel || 'default',
    });
    if (p.isCancel(label)) {
      p.cancel('Setup cancelled.');
      process.exit(0);
    }
    config.providers[id] = { ...cur, enabled: true, accountLabel: String(label).trim() || 'default' };
  }

  let storageChoice = opts.storage as StorageDestinationType | undefined;
  if (!storageChoice) {
    const chosen = await p.select({
      message: 'STEP 2 OF 3 · STORAGE — Where should your conversations be stored?',
      options: [
        {
          value: 'github',
          label: 'Private GitHub repository (Recommended)',
          hint: 'Version history, Markdown browsing, zero DB hosting cost',
        },
        {
          value: 'mongodb',
          label: 'My own MongoDB / MongoDB Atlas',
          hint: 'Fast querying & search in your own collection',
        },
        {
          value: 'postgres',
          label: 'My own PostgreSQL / Supabase / Neon',
          hint: 'Full-text search & analytics in your own Postgres DB',
        },
        {
          value: 'github+mongodb',
          label: 'Both: GitHub + MongoDB',
          hint: 'GitHub for versioned backup, MongoDB for fast dashboard queries',
        },
        {
          value: 'github+postgres',
          label: 'Both: GitHub + PostgreSQL',
          hint: 'GitHub for versioned backup, Postgres for fast dashboard queries',
        },
      ],
      initialValue: config.storage,
    });
    if (p.isCancel(chosen)) {
      p.cancel('Setup cancelled.');
      process.exit(0);
    }
    storageChoice = chosen as StorageDestinationType;
  }
  config.storage = storageChoice;

  const backendInfo = detectCredentialBackend();

  if (storageChoice.includes('github')) {
    const repo = await p.text({
      message: 'Private GitHub repository (owner/repo):',
      placeholder: 'RaghavOG/memmix-backup',
      defaultValue: config.github?.repo || '',
      validate: (val) => (!val || !val.includes('/') ? 'Enter owner/repo (e.g. RaghavOG/memmix-backup)' : undefined),
    });
    if (p.isCancel(repo)) process.exit(0);

    const branch = await p.text({
      message: 'Git branch:',
      defaultValue: config.github?.branch || 'main',
    });
    if (p.isCancel(branch)) process.exit(0);

    config.github = { repo: String(repo).trim(), branch: String(branch).trim() || 'main' };

    const ghToken = await tryGhAuthToken();
    let tokenToSave: string | null = null;
    if (ghToken) {
      const useGh = await p.confirm({
        message: 'Detected logged-in `gh` CLI token. Store it securely for Memmix?',
        initialValue: true,
      });
      if (p.isCancel(useGh)) process.exit(0);
      if (useGh) tokenToSave = ghToken;
    }

    if (!tokenToSave) {
      const pat = await p.password({
        message: 'GitHub Personal Access Token (leave blank to rely on system git credentials):',
      });
      if (p.isCancel(pat)) process.exit(0);
      if (pat && String(pat).trim()) tokenToSave = String(pat).trim();
    }

    if (tokenToSave) {
      await setSecret('github_token', tokenToSave);
    }
  }

  if (storageChoice.includes('mongodb')) {
    const mongoUri = await p.password({
      message: 'MongoDB Connection URI (stored securely in your OS credential vault):',
      validate: (val) => (!val || !val.startsWith('mongodb') ? 'Enter a valid mongodb:// or mongodb+srv:// URI' : undefined),
    });
    if (p.isCancel(mongoUri)) process.exit(0);

    const dbName = await p.text({
      message: 'MongoDB Database Name:',
      defaultValue: config.mongodb?.database || 'memmix',
    });
    if (p.isCancel(dbName)) process.exit(0);

    const sessionsCol = await p.text({
      message: 'Sessions Collection:',
      defaultValue: config.mongodb?.sessionsCollection || 'sessions',
    });
    if (p.isCancel(sessionsCol)) process.exit(0);

    config.mongodb = {
      database: String(dbName).trim() || 'memmix',
      sessionsCollection: String(sessionsCol).trim() || 'sessions',
      messagesCollection: config.mongodb?.messagesCollection || 'messages',
    };
    await setSecret('mongodb_uri', String(mongoUri).trim());
  }

  if (storageChoice.includes('postgres')) {
    const pgUri = await p.password({
      message: 'PostgreSQL / Supabase / Neon Connection URI:',
      validate: (val) => (!val || !val.startsWith('postgres') ? 'Enter a valid postgres:// or postgresql:// URI' : undefined),
    });
    if (p.isCancel(pgUri)) process.exit(0);

    const schema = await p.text({
      message: 'PostgreSQL Schema:',
      defaultValue: config.postgres?.schema || 'public',
    });
    if (p.isCancel(schema)) process.exit(0);

    config.postgres = { schema: String(schema).trim() || 'public' };
    await setSecret('postgres_uri', String(pgUri).trim());
  }

  const defaultDevice = config.deviceId || os.hostname().toLowerCase().replace(/[^a-z0-9-_]/g, '-');
  const deviceId = await p.text({
    message: 'STEP 3 OF 3 · DEVICE — Identify this machine (prevents multi-laptop conflicts):',
    defaultValue: defaultDevice,
    validate: (val) => (!val || !/^[a-zA-Z0-9._-]+$/.test(val) ? 'Use letters, numbers, dashes, or underscores' : undefined),
  });
  if (p.isCancel(deviceId)) process.exit(0);
  config.deviceId = String(deviceId).trim();

  const redact = await p.confirm({
    message: 'Automatically redact API keys, tokens, and DB passwords before syncing?',
    initialValue: config.redactSecrets ?? true,
  });
  if (p.isCancel(redact)) process.exit(0);
  config.redactSecrets = Boolean(redact);

  await saveConfig(config);
  const dashUrl = await resolveDashboardUrl();

  p.outro(
    [
      `${pc.green('✓')} Configuration saved to ${pc.cyan(getConfigPath())}`,
      `${pc.green('✓')} Credentials protected with ${pc.cyan(backendInfo.backend)}`,
      '',
      `1. Run ${pc.bold(pc.cyan('memmix sync'))} to sync your conversations now.`,
      `2. Run ${pc.bold(pc.cyan('memmix open'))} (or visit ${pc.cyan(dashUrl)}) to view them in the web dashboard.`,
    ].join('\n')
  );
}
