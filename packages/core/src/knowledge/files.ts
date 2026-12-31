import { isPathInside } from '../serve/analytics.js';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { Chunk } from './store.js';

const execFileAsync = promisify(execFile);

export const MAX_FILE_BYTES = 200_000;
export const MAX_FILES_PER_PROJECT = 1500;

const SKIP_DIRS = new Set(
  '.git node_modules dist build out target vendor bin obj .next .nuxt .turbo .cache .venv venv env __pycache__ coverage .idea .vscode .obsidian .trash .terraform Pods DerivedData'.split(
    ' '
  )
);

const CODE_EXTENSIONS = new Set(
  '.ts .tsx .js .jsx .mjs .cjs .py .go .rs .java .kt .kts .scala .c .h .cc .cpp .hpp .cs .rb .php .swift .m .sql .sh .ps1 .vue .svelte .astro .html .css .scss .graphql .proto .tf .yml .yaml .toml .json .md .mdx .prisma .gradle .xml'.split(
    ' '
  )
);

const PROJECT_MARKERS = [
  '.git',
  'package.json',
  'pyproject.toml',
  'requirements.txt',
  'go.mod',
  'Cargo.toml',
  'pom.xml',
  'build.gradle',
  'composer.json',
  'Gemfile',
];

/** Files that usually hold credentials. They are never read, redacted or not. */
/** Whether `child` is `root` or anything below it. */
export function isWithin(child: string, root: string): boolean {
  return isPathInside(path.join(path.resolve(child), '_'), path.resolve(root));
}

export function isSecretFile(name: string): boolean {
  const n = name.toLowerCase();
  return (
    n === '.env' ||
    n.startsWith('.env.') ||
    n.endsWith('.env') ||
    /\.(pem|key|pfx|p12|keystore|jks|ppk|kdbx|tfstate|tfvars)$/.test(n) ||
    /^id_(rsa|dsa|ecdsa|ed25519)/.test(n) ||
    /^(\.npmrc|\.pypirc|\.netrc|\.git-credentials|\.htpasswd)$/.test(n) ||
    /(credentials?|secrets?|service[-_]?account)[^/]*\.(json|ya?ml|toml|ini|txt|xml)$/.test(n) ||
    n.startsWith('.memmix-handoff')
  );
}

function isNoise(name: string): boolean {
  const n = name.toLowerCase();
  return (
    /(^|[-.])lock(\.json|\.yaml)?$/.test(n) ||
    n === 'pnpm-lock.yaml' ||
    n === 'cargo.lock' ||
    /\.min\.(js|css)$/.test(n) ||
    n.endsWith('.map') ||
    n.endsWith('.snap')
  );
}

async function exists(p: string): Promise<boolean> {
  return fs.access(p).then(
    () => true,
    () => false
  );
}

export async function isProjectDir(dir: string): Promise<boolean> {
  for (const marker of PROJECT_MARKERS) {
    if (await exists(path.join(dir, marker))) return true;
  }
  return false;
}

/** The folder itself, or the projects found up to two levels below it. */
export async function findProjects(root: string): Promise<string[]> {
  if (await isProjectDir(root)) return [root];
  const found: string[] = [];
  const visit = async (dir: string, depth: number) => {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const e of entries) {
      if (!e.isDirectory() || SKIP_DIRS.has(e.name) || e.name.startsWith('.')) continue;
      const child = path.join(dir, e.name);
      if (await isProjectDir(child)) found.push(child);
      else if (depth < 2) await visit(child, depth + 1).catch(() => undefined);
    }
  };
  await visit(root, 1);
  return found;
}

export async function git(dir: string, args: string[]): Promise<string | null> {
  try {
    // fsmonitor is a repo-configurable command; never let an indexed repo run one.
    const { stdout } = await execFileAsync('git', ['-c', 'core.fsmonitor=false', '-C', dir, ...args], {
      maxBuffer: 16 * 1024 * 1024,
      timeout: 30_000,
      windowsHide: true,
    });
    return stdout;
  } catch {
    return null;
  }
}

async function walk(dir: string, out: string[], limit: number): Promise<void> {
  if (out.length >= limit) return;
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const e of entries) {
    if (out.length >= limit) return;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) await walk(full, out, limit);
    } else if (e.isFile()) {
      out.push(full); // symlinks are neither, so they are never followed
    }
  }
}

/** Source files worth indexing. Honours .gitignore in git repositories. */
export async function listCodeFiles(dir: string): Promise<string[]> {
  let files: string[];
  const listed = (await exists(path.join(dir, '.git')))
    ? await git(dir, ['ls-files', '-co', '--exclude-standard', '-z'])
    : null;
  if (listed !== null) {
    files = listed
      .split('\0')
      .filter(Boolean)
      .filter((rel) => !rel.split('/').some((part) => SKIP_DIRS.has(part)))
      .map((rel) => path.join(dir, rel));
  } else {
    files = [];
    await walk(dir, files, MAX_FILES_PER_PROJECT * 4);
  }
  return files
    .filter((f) => {
      const name = path.basename(f);
      const ext = path.extname(name).toLowerCase();
      return (CODE_EXTENSIONS.has(ext) || name === 'Dockerfile') && !isSecretFile(name) && !isNoise(name);
    })
    .slice(0, MAX_FILES_PER_PROJECT);
}

export async function listNoteFiles(dir: string): Promise<string[]> {
  const all: string[] = [];
  await walk(dir, all, 20_000);
  return all.filter((f) => /\.(md|markdown|mdx|txt)$/i.test(f) && !isSecretFile(path.basename(f)));
}

/** File contents, or null for links, binaries and oversized files. */
export async function readText(file: string, maxBytes = MAX_FILE_BYTES): Promise<string | null> {
  const stat = await fs.lstat(file).catch(() => null);
  if (!stat?.isFile() || stat.size === 0 || stat.size > maxBytes) return null;
  const text = await fs.readFile(file, 'utf8').catch(() => null);
  return text === null || text.includes('\0') ? null : text;
}

export function chunkByLines(text: string, size = 60): Chunk[] {
  const lines = text.split(/\r?\n/);
  const chunks: Chunk[] = [];
  for (let i = 0; i < lines.length; i += size) {
    const body = lines.slice(i, i + size).join('\n').slice(0, 8000);
    if (body.trim()) chunks.push({ locator: `L${i + 1}-${Math.min(i + size, lines.length)}`, text: body });
  }
  return chunks;
}

export function splitText(text: string, max = 1800): string[] {
  const out: string[] = [];
  let rest = text.trim();
  while (rest.length > max) {
    let cut = rest.lastIndexOf('\n', max);
    if (cut < max / 2) cut = rest.lastIndexOf(' ', max);
    if (cut < max / 2) cut = max;
    out.push(rest.slice(0, cut));
    rest = rest.slice(cut).trim();
  }
  if (rest) out.push(rest);
  return out;
}

/** One chunk per Markdown section, so a hit points at the heading it came from. */
export function chunkMarkdown(text: string): Chunk[] {
  const chunks: Chunk[] = [];
  let heading = 'top';
  let buffer: string[] = [];
  let fenced = false;
  const flush = () => {
    for (const part of splitText(buffer.join('\n'))) chunks.push({ locator: heading, text: part });
    buffer = [];
  };
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*```/.test(line)) fenced = !fenced;
    const match = fenced ? null : /^#{1,4}\s+(.+)/.exec(line);
    if (match) {
      flush();
      heading = match[1].trim().slice(0, 120);
    }
    buffer.push(line);
  }
  flush();
  return chunks;
}

const remoteCache = new Map<string, string>();

/** `owner/repo` from the git remote, else the folder name. Lower-cased so sources line up. */
export async function projectKey(dir: string): Promise<string> {
  const resolved = path.resolve(dir);
  const cached = remoteCache.get(resolved);
  if (cached) return cached;

  let root = resolved;
  while (!(await exists(path.join(root, '.git')))) {
    const parent = path.dirname(root);
    if (parent === root) {
      root = resolved;
      break;
    }
    root = parent;
  }
  const remote = (await exists(path.join(root, '.git'))) ? await git(root, ['config', '--get', 'remote.origin.url']) : null;
  const key = (remoteSlug(remote?.trim() || '') || path.basename(root) || root).toLowerCase();
  remoteCache.set(resolved, key);
  return key;
}

/** `git@host:owner/repo.git` or `https://host/owner/repo` → `owner/repo`. */
export function remoteSlug(url: string): string | null {
  const cleaned = url.replace(/\/+$/, '').replace(/\.git$/, '');
  if (!cleaned) return null;
  const ado = /dev\.azure\.com[/:](?:v3\/)?([^/]+)\/([^/]+)\/(?:_git\/)?([^/]+)$/.exec(cleaned);
  if (ado) return `${ado[2]}/${ado[3]}`;
  const match = /(?:[:/])([^/:]+)\/([^/]+)$/.exec(cleaned);
  return match ? `${match[1]}/${match[2]}` : null;
}
