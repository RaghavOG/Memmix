import crypto from 'node:crypto';

export interface GitHubAppRepo {
  id: number;
  fullName: string;
  defaultBranch: string;
  private: boolean;
  htmlUrl: string;
  installationId: number;
}

const tokenCache = new Map<number, { token: string; expiresAtMs: number }>();

function normalizePrivateKey(raw: string): string {
  const trimmed = raw.trim().replace(/^['"]|['"]$/g, '');
  if (trimmed.includes('-----BEGIN')) {
    return trimmed.replace(/\\n/g, '\n');
  }
  try {
    const decoded = Buffer.from(trimmed, 'base64').toString('utf8');
    if (decoded.includes('-----BEGIN')) return decoded;
  } catch {
    // fall through
  }
  return trimmed.replace(/\\n/g, '\n');
}

export function isGitHubAppConfigured(): boolean {
  return Boolean(
    process.env.GITHUB_APP_ID &&
      process.env.GITHUB_APP_PRIVATE_KEY &&
      process.env.GITHUB_APP_SLUG
  );
}

export function getGitHubAppSlug(): string {
  return (process.env.GITHUB_APP_SLUG || '').trim();
}

export function getGitHubAppInstallUrl(state: string): string {
  const slug = getGitHubAppSlug();
  return `https://github.com/apps/${encodeURIComponent(slug)}/installations/new?state=${encodeURIComponent(state)}`;
}

function base64Url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

export function createGitHubAppJwt(): string {
  const appId = (process.env.GITHUB_APP_ID || '').trim();
  const privateKeyRaw = process.env.GITHUB_APP_PRIVATE_KEY || '';
  if (!appId || !privateKeyRaw) {
    throw new Error('GITHUB_APP_ID and GITHUB_APP_PRIVATE_KEY are required.');
  }

  const now = Math.floor(Date.now() / 1000);
  const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const payload = base64Url(JSON.stringify({ iat: now - 60, exp: now + 540, iss: appId }));
  const signingInput = `${header}.${payload}`;

  const signer = crypto.createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();
  const signature = signer.sign(normalizePrivateKey(privateKeyRaw), 'base64url');
  return `${signingInput}.${signature}`;
}

async function githubAppFetch<T>(url: string, init: RequestInit = {}): Promise<T> {
  const jwt = createGitHubAppJwt();
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${jwt}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'Memmix-GitHub-App',
      ...(init.headers || {}),
    },
    cache: 'no-store',
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`GitHub App API ${res.status}: ${text.slice(0, 200)}`);
  }
  return (await res.json()) as T;
}

export async function getInstallationMeta(installationId: number): Promise<{ accountLogin: string | null }> {
  const data = await githubAppFetch<{ account?: { login?: string } }>(
    `https://api.github.com/app/installations/${installationId}`
  );
  return { accountLogin: data.account?.login ?? null };
}

export async function getInstallationAccessToken(installationId: number): Promise<string> {
  const cached = tokenCache.get(installationId);
  if (cached && cached.expiresAtMs - Date.now() > 5 * 60_000) {
    return cached.token;
  }

  const data = await githubAppFetch<{ token: string; expires_at: string }>(
    `https://api.github.com/app/installations/${installationId}/access_tokens`,
    { method: 'POST' }
  );

  const expiresAtMs = new Date(data.expires_at).getTime();
  tokenCache.set(installationId, { token: data.token, expiresAtMs });
  return data.token;
}

export async function listInstallationRepositories(installationId: number): Promise<GitHubAppRepo[]> {
  const token = await getInstallationAccessToken(installationId);
  const res = await fetch('https://api.github.com/installation/repositories?per_page=100', {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'Memmix-GitHub-App',
    },
    cache: 'no-store',
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`GitHub Installation Repos ${res.status}: ${text.slice(0, 200)}`);
  }
  const data = (await res.json()) as {
    repositories?: Array<{
      id: number;
      full_name: string;
      default_branch: string;
      private: boolean;
      html_url: string;
    }>;
  };
  return (data.repositories || []).map((r) => ({
    id: r.id,
    fullName: r.full_name,
    defaultBranch: r.default_branch || 'main',
    private: Boolean(r.private),
    htmlUrl: r.html_url,
    installationId,
  }));
}

export async function resolveGitHubAuthToken(conn: {
  token?: string;
  installationId?: number;
}): Promise<string | undefined> {
  if (conn.installationId && isGitHubAppConfigured()) {
    return getInstallationAccessToken(conn.installationId);
  }
  return conn.token;
}
