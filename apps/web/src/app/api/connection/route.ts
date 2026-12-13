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
import { saveEncryptedUserConnection } from '@/lib/user-connections';

export async function GET() {
  const conn = await getActiveConnection();
  return NextResponse.json(getPublicConnectionSummary(conn));
}

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as ConnectionConfig;
    if (!body || !body.mode) {
      return NextResponse.json({ error: 'Missing connection mode' }, { status: 400 });
    }

    // Verify connectivity before persisting
    const sessions = await listSessions(body, {});
    const user = await getCurrentUser().catch(() => null);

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
  const res = NextResponse.json({ mode: 'local', label: 'Local Live Providers' });
  res.cookies.delete(COOKIE_NAME);
  return res;
}
