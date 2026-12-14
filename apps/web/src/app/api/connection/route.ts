import { NextResponse } from 'next/server';
import { getCurrentUser, recordAuditLog } from '@/lib/auth';
import {
  COOKIE_NAME,
  encryptConnection,
  getActiveConnection,
  getPublicConnectionSummary,
  type ConnectionConfig,
} from '@/lib/connection';
import { listSessions } from '@/lib/data-source';
import { isPlatformDbConfigured } from '@/lib/db';
import { saveEncryptedUserConnection, userHasGitHubInstallation } from '@/lib/user-connections';

function isPrivateOrLocalHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '0.0.0.0' ||
    host === '169.254.169.254' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }
  if (/^10\./.test(host) || /^192\.168\./.test(host) || /^127\./.test(host)) return true;
  const m172 = host.match(/^172\.(\d+)\./);
  if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31) return true;
  return false;
}

function validateConnectionInput(body: ConnectionConfig): string | null {
  if (process.env.VERCEL && body.mode === 'local') {
    return 'Local Live storage is only available when running Memmix locally.';
  }
  if (body.mode === 'github') {
    if (!body.repo || !/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(body.repo)) {
      return 'Invalid GitHub repository format. Expected owner/repo.';
    }
  }
  if (body.mode === 'mongodb' || body.mode === 'postgres') {
    let parsed: URL;
    try {
      parsed = new URL(body.uri);
    } catch {
      return 'Invalid database connection URI.';
    }
    const allowedSchemes =
      body.mode === 'mongodb' ? ['mongodb:', 'mongodb+srv:'] : ['postgres:', 'postgresql:'];
    if (!allowedSchemes.includes(parsed.protocol)) {
      return `Invalid URI scheme for ${body.mode}.`;
    }
    if (process.env.VERCEL && isPrivateOrLocalHostname(parsed.hostname)) {
      return 'Private/localhost database URIs are blocked on hosted deployments.';
    }
  }
  return null;
}

export async function GET() {
  if (isPlatformDbConfigured()) {
    const user = await getCurrentUser().catch(() => null);
    if (!user) return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }
  const conn = await getActiveConnection();
  return NextResponse.json(getPublicConnectionSummary(conn));
}

export async function POST(req: Request) {
  try {
    let user = null;
    if (isPlatformDbConfigured()) {
      user = await getCurrentUser().catch(() => null);
      if (!user) return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }

    const body = (await req.json()) as ConnectionConfig;
    if (!body || !body.mode) {
      return NextResponse.json({ error: 'Missing connection mode' }, { status: 400 });
    }

    const validationError = validateConnectionInput(body);
    if (validationError) {
      return NextResponse.json({ error: validationError }, { status: 400 });
    }

    if (body.mode === 'github' && body.installationId) {
      if (!user) {
        return NextResponse.json({ error: 'Authentication required for GitHub App installations.' }, { status: 401 });
      }
      const allowed = await userHasGitHubInstallation(user.id, Number(body.installationId));
      if (!allowed) {
        return NextResponse.json({ error: 'GitHub App installation does not belong to this account.' }, { status: 403 });
      }
    }

    const sessions = await listSessions(body, {});
    let savedId: string | undefined;
    if (user && isPlatformDbConfigured()) {
      const saved = await saveEncryptedUserConnection(user.id, body);
      savedId = saved.id;
      const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || null;
      await recordAuditLog(user.id, 'connection.saved', { mode: body.mode, connectionId: saved.id }, ip);
    }

    const res = NextResponse.json({
      ...getPublicConnectionSummary(body),
      verified: true,
      persistedToVault: Boolean(savedId),
      connectionId: savedId,
      sessionCount: sessions.length,
    });

    if (!user) {
      res.cookies.set(COOKIE_NAME, encryptConnection(body), {
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
        path: '/',
        maxAge: 60 * 60 * 24 * 30,
      });
    }
    return res;
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to connect to storage source' },
      { status: 400 }
    );
  }
}

export async function DELETE() {
  if (isPlatformDbConfigured()) {
    const user = await getCurrentUser().catch(() => null);
    if (!user) return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }
  const res = NextResponse.json({ mode: 'local', label: 'Local Live Providers' });
  res.cookies.delete(COOKIE_NAME);
  return res;
}
