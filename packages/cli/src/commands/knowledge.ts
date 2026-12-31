import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline/promises';
import {
  addFolder,
  adminRequest,
  assertSafeServerUrl,
  createKnowledgeHttpServer,
  createKnowledgeTools,
  DOC_KINDS,
  getDeviceId,
  getMemmixHome,
  getSecret,
  indexKnowledge,
  KnowledgeStore,
  loadKnowledgeConfig,
  McpHandler,
  pushKnowledge,
  refreshIfStale,
  removeFolder,
  saveKnowledgeConfig,
  serveStdio,
  setSecret,
  type DocKind,
  type IndexReport,
  type Memory,
} from '@memmix/core';
import pc from 'picocolors';

export const CLI_VERSION = '0.2.2';
const REFRESH_EVERY_MS = 10 * 60_000;

async function withStore<T>(fn: (store: KnowledgeStore) => Promise<T> | T): Promise<T> {
  const store = await KnowledgeStore.open();
  try {
    return await fn(store);
  } finally {
    store.close();
  }
}

export async function runKnowledgeAdd(folder: string, opts: { notes?: boolean; localOnly?: boolean }): Promise<void> {
  const source = await addFolder(folder, opts.notes ? 'notes' : 'projects', Boolean(opts.localOnly));
  console.log(
    `${pc.green('✓')} Added ${source.type} folder ${source.path}${source.localOnly ? pc.yellow(' (local only, never pushed)') : ''}`
  );
  console.log(pc.dim('  Run `memmix knowledge index` to read it.'));
}

export async function runKnowledgeRemove(folder: string): Promise<void> {
  if (!(await removeFolder(folder))) throw new Error(`Not a registered folder: ${path.resolve(folder)}`);
  console.log(`${pc.green('✓')} Removed. Its documents are dropped at the next \`memmix knowledge index\`.`);
}

export async function runKnowledgeGithub(opts: {
  off?: boolean;
  limit?: string;
  includeOrgs?: boolean;
  localOnly?: boolean;
}): Promise<void> {
  const config = await loadKnowledgeConfig();
  const limit = opts.limit === undefined ? config.github.limit : Number(opts.limit);
  if (!Number.isInteger(limit) || limit < 1) throw new Error('--limit must be a positive number.');
  config.github = {
    enabled: !opts.off,
    limit,
    includeOrgs: Boolean(opts.includeOrgs),
    localOnly: Boolean(opts.localOnly),
  };
  await saveKnowledgeConfig(config);
  if (opts.off) {
    console.log('GitHub indexing is off. Its documents are dropped at the next index.');
    return;
  }
  console.log(
    `${pc.green('✓')} GitHub on: up to ${limit} repositories, ${opts.includeOrgs ? 'including organisations and collaborations' : 'ones you own only'}.`
  );
}

export async function runKnowledgeSources(): Promise<void> {
  const config = await loadKnowledgeConfig();
  console.log(`Conversations: ${config.conversations.enabled ? 'on' : 'off'}`);
  console.log(
    `GitHub:        ${config.github.enabled ? `on (limit ${config.github.limit}${config.github.includeOrgs ? ', with organisations' : ''})` : 'off'}`
  );
  console.log(`Server:        ${config.server?.url ?? 'none'}`);
  console.log('Folders:');
  for (const f of config.folders) console.log(`  ${f.type.padEnd(8)} ${f.path}${f.localOnly ? '  (local only)' : ''}`);
  if (!config.folders.length) console.log('  none. Add one with `memmix knowledge add <folder>`.');
  await withStore((store) => {
    const counts = Object.entries(store.counts()).map(([k, n]) => `${n} ${k}`);
    console.log(`Indexed:       ${counts.join(', ') || 'nothing yet'}`);
    console.log(`Last indexed:  ${store.getMeta('lastIndexedAt') ?? 'never'}`);
  });
}

function printReport(report: IndexReport): void {
  for (const name of ['conversations', 'projects', 'notes', 'github'] as const) {
    const c = report[name];
    if (!(c.updated + c.unchanged + c.removed + c.failed)) continue;
    console.log(
      `  ${name.padEnd(14)} ${c.updated} updated, ${c.unchanged} unchanged${c.removed ? `, ${c.removed} removed` : ''}${c.failed ? pc.red(`, ${c.failed} failed`) : ''}`
    );
  }
  if (report.suggestedMemories) {
    console.log(
      `  ${report.suggestedMemories} memory suggestion(s) to review: ${pc.cyan('memmix knowledge memory review')}`
    );
  }
  for (const err of report.errors.slice(0, 10)) console.log(pc.yellow(`  ! ${err}`));
}

export async function runKnowledgeIndex(opts: { full?: boolean }): Promise<void> {
  await withStore(async (store) => {
    const started = Date.now();
    const report = await indexKnowledge(store, {
      full: opts.full,
      onProgress: (m) => console.log(pc.dim(`  ${m}`)),
    });
    console.log(`${pc.green('✓')} Indexed in ${((Date.now() - started) / 1000).toFixed(1)}s`);
    printReport(report);
    if (report.errors.length) process.exitCode = 1;
  });
}

export async function runKnowledgeSearch(
  query: string,
  opts: { kind?: string; project?: string; limit?: string }
): Promise<void> {
  if (opts.kind && !DOC_KINDS.includes(opts.kind as DocKind)) {
    throw new Error(`--kind must be one of ${DOC_KINDS.join(', ')}.`);
  }
  await withStore((store) => {
    const project = opts.project ? store.resolveProject(opts.project) : undefined;
    if (opts.project && !project) throw new Error(`Unknown project "${opts.project}".`);
    const hits = store.search(query, {
      kind: opts.kind as DocKind | undefined,
      project,
      limit: Number(opts.limit) || 10,
    });
    if (!hits.length) console.log('No matches.');
    for (const h of hits) {
      console.log(`${pc.cyan(h.kind.padEnd(12))} ${h.title}  ${pc.dim(`${h.locator} · ${h.updatedAt.slice(0, 10)}`)}`);
      console.log(pc.dim(`             ${h.snippet.replace(/\s+/g, ' ').slice(0, 180)}`));
    }
  });
}

// -- memories ------------------------------------------------------------------

async function remoteTarget(): Promise<{ url: string; adminToken: string }> {
  const config = await loadKnowledgeConfig();
  if (!config.server) throw new Error('No server configured. Run `memmix knowledge push --url <url>` first.');
  const adminToken = await getSecret('knowledge_admin_token');
  if (!adminToken) throw new Error('No admin token. Set MEMMIX_ADMIN_TOKEN or pass it to `knowledge push`.');
  return { url: config.server.url, adminToken };
}

async function listPending(remote: boolean): Promise<Memory[]> {
  if (!remote) return withStore((store) => store.memories({ status: 'pending', limit: 200 }));
  const { url, adminToken } = await remoteTarget();
  return (await adminRequest<{ memories: Memory[] }>(url, adminToken, '/api/memories?status=pending')).memories;
}

async function decide(ids: string[], status: 'approved' | 'rejected', remote: boolean): Promise<void> {
  if (remote) {
    const { url, adminToken } = await remoteTarget();
    for (const id of ids) await adminRequest(url, adminToken, '/api/memories/decide', { id, status });
    return;
  }
  const device = await getDeviceId();
  await withStore((store) => ids.forEach((id) => store.decide(id, status, device)));
}

/** Approval is the user's job. Agents run shells without a terminal, so require one. */
function requireTerminal(): void {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error('Approving memories needs an interactive terminal (or use the Knowledge page of `memmix serve`).');
  }
}

const describe = (m: Memory): string =>
  `${pc.cyan(m.kind)}${m.project ? ` · ${m.project}` : ''}  ${pc.dim(`${m.origin} · ${m.id}`)}\n  ${m.text}${m.evidence ? `\n  ${pc.dim(m.evidence)}` : ''}`;

export async function runKnowledgeMemory(
  action: string | undefined,
  id: string | undefined,
  opts: { remote?: boolean }
): Promise<void> {
  const remote = Boolean(opts.remote);
  switch (action ?? 'list') {
    case 'list': {
      const pending = await listPending(remote);
      if (!pending.length) console.log('Nothing waiting for approval.');
      for (const m of pending) console.log(describe(m));
      return;
    }
    case 'approve':
    case 'reject': {
      if (!id) throw new Error(`Usage: memmix knowledge memory ${action} <id>`);
      requireTerminal();
      await decide([id], action === 'approve' ? 'approved' : 'rejected', remote);
      console.log(`${pc.green('✓')} ${action === 'approve' ? 'Approved' : 'Rejected'} ${id}`);
      return;
    }
    case 'review': {
      requireTerminal();
      const pending = await listPending(remote);
      if (!pending.length) {
        console.log('Nothing waiting for approval.');
        return;
      }
      const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
      try {
        for (const [i, m] of pending.entries()) {
          console.log(`\n${pc.dim(`${i + 1}/${pending.length}`)} ${describe(m)}`);
          const answer = (await rl.question('  [a]pprove, [r]eject, [s]kip, [q]uit: ')).trim().toLowerCase();
          if (answer === 'q') break;
          if (answer === 'a') await decide([m.id], 'approved', remote);
          if (answer === 'r') await decide([m.id], 'rejected', remote);
        }
      } finally {
        rl.close();
      }
      return;
    }
    default:
      throw new Error('Use: memory [list|review|approve <id>|reject <id>]');
  }
}

// -- push ----------------------------------------------------------------------

export async function runKnowledgePush(opts: { url?: string }): Promise<void> {
  const config = await loadKnowledgeConfig();
  const url = opts.url ? assertSafeServerUrl(opts.url) : config.server?.url;
  if (!url) throw new Error('Pass the server address once: memmix knowledge push --url https://host');
  const fromEnv = process.env.MEMMIX_ADMIN_TOKEN;
  const adminToken = fromEnv || (await getSecret('knowledge_admin_token'));
  if (!adminToken) {
    throw new Error("Set MEMMIX_ADMIN_TOKEN to the server's admin token (it is stored securely after the first push).");
  }
  const device = await getDeviceId();
  const result = await withStore(async (store) => {
    // Push what is on disk now, not what was there at the last index.
    printReport(await indexKnowledge(store));
    return pushKnowledge(store, {
      url,
      adminToken,
      device,
      onProgress: (sent, total) => console.log(pc.dim(`  sent ${sent}/${total}`)),
    });
  });
  // Remember the address and token only once they have worked.
  await saveKnowledgeConfig({ ...config, server: { url } });
  if (fromEnv) await setSecret('knowledge_admin_token', fromEnv);
  console.log(
    `${pc.green('✓')} ${url}: ${result.sent} sent, ${result.total - result.sent} already there, ${result.removed} removed, ${result.memories} memories.`
  );
  if (result.heldBack) console.log(pc.yellow(`  ${result.heldBack} local-only document(s) stayed on this machine.`));
}

// -- MCP server ----------------------------------------------------------------

interface ServerTokens {
  token: string;
  adminToken: string;
}

/** From the environment, else generated once and kept in a private file. */
async function serverTokens(): Promise<ServerTokens & { file?: string }> {
  const fromEnv = { token: process.env.MEMMIX_KNOWLEDGE_TOKEN, adminToken: process.env.MEMMIX_ADMIN_TOKEN };
  if (fromEnv.token && fromEnv.adminToken) return fromEnv as ServerTokens;
  const file = path.join(getMemmixHome(), 'secrets', 'knowledge-server.json');
  let saved: Partial<ServerTokens> = {};
  try {
    saved = JSON.parse(await fs.readFile(file, 'utf8')) as Partial<ServerTokens>;
  } catch {
    // First run: generated below.
  }
  const tokens: ServerTokens = {
    token: fromEnv.token || saved.token || crypto.randomBytes(32).toString('hex'),
    adminToken: fromEnv.adminToken || saved.adminToken || crypto.randomBytes(32).toString('hex'),
  };
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  await fs.writeFile(file, `${JSON.stringify(tokens, null, 2)}\n`, { mode: 0o600 });
  return { ...tokens, file };
}

export async function runMcp(opts: { http?: boolean; port?: string; host?: string; index?: boolean }): Promise<void> {
  const store = await KnowledgeStore.open();
  const device = await getDeviceId();
  const log = (m: string) => process.stderr.write(`[memmix] ${m}\n`);

  // Over stdio this machine's own files are the point; a server only indexes when asked.
  const autoIndex = opts.http ? opts.index === true : opts.index !== false;
  const refresh = () =>
    refreshIfStale(store, REFRESH_EVERY_MS)
      .then((r) => r?.errors.forEach((e) => log(e)))
      .catch((err) => log(`indexing failed: ${err instanceof Error ? err.message : err}`));
  let timer: NodeJS.Timeout | undefined;
  if (autoIndex) {
    setTimeout(refresh, 500).unref();
    timer = setInterval(refresh, REFRESH_EVERY_MS);
    timer.unref();
  }

  if (!opts.http) {
    await serveStdio(new McpHandler(createKnowledgeTools(store, device), CLI_VERSION));
    if (timer) clearInterval(timer);
    process.exit(0); // the agent closed the pipe; any indexing resumes next time
  }

  const port = Number(opts.port ?? 4546);
  const host = opts.host || '127.0.0.1';
  const tokens = await serverTokens();
  const server = createKnowledgeHttpServer(store, { ...tokens, device, version: CLI_VERSION });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
  const address = server.address();
  const bound = typeof address === 'object' && address ? address.port : port;
  console.log(`Memmix knowledge server on http://${host}:${bound}/mcp`);
  if (tokens.file) console.log(`Tokens are in ${tokens.file}`);
  if (host !== '127.0.0.1' && host !== 'localhost' && host !== '::1') {
    console.log('Listening beyond this machine: put it behind HTTPS before using it over a network.');
  }
}

export async function runKnowledgeConnect(opts: { url?: string }): Promise<void> {
  const config = await loadKnowledgeConfig();
  const url = opts.url ? assertSafeServerUrl(opts.url) : undefined;
  if (url) {
    const endpoint = `${url}/mcp`;
    console.log(pc.bold('\nServer (set MEMMIX_KNOWLEDGE_TOKEN to the agent token, not the admin one)\n'));
    console.log('Claude Code:');
    console.log(`  claude mcp add --scope user --transport http memmix ${endpoint} --header "Authorization: Bearer <token>"`);
    console.log('\nCodex (~/.codex/config.toml):');
    console.log(`  [mcp_servers.memmix]\n  url = "${endpoint}"\n  bearer_token_env_var = "MEMMIX_KNOWLEDGE_TOKEN"`);
    console.log('\nCursor (~/.cursor/mcp.json):');
    console.log(
      JSON.stringify({ mcpServers: { memmix: { url: endpoint, headers: { Authorization: 'Bearer <token>' } } } }, null, 2)
    );
    return;
  }
  // Absolute paths work everywhere, including Windows where agents cannot run `.cmd` shims.
  const node = process.execPath;
  const bin = path.resolve(process.argv[1]);
  console.log(pc.bold('\nThis machine\n'));
  console.log('Claude Code:');
  console.log(`  claude mcp add --scope user memmix -- "${node}" "${bin}" mcp`);
  console.log('\nCodex (~/.codex/config.toml):');
  console.log(`  [mcp_servers.memmix]\n  command = ${JSON.stringify(node)}\n  args = ${JSON.stringify([bin, 'mcp'])}`);
  console.log('\nCursor (~/.cursor/mcp.json):');
  console.log(JSON.stringify({ mcpServers: { memmix: { command: node, args: [bin, 'mcp'] } } }, null, 2));
  if (config.server) console.log(pc.dim(`\nFor your server: memmix knowledge connect --url ${config.server.url}`));
}
