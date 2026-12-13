import { NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth';
import { getActiveConnection } from '@/lib/connection';
import { listSessions } from '@/lib/data-source';
import { isPlatformDbConfigured } from '@/lib/db';

export async function GET(req: Request) {
  try {
    if (isPlatformDbConfigured()) {
      const user = await getCurrentUser().catch(() => null);
      if (!user) {
        return NextResponse.json({ error: 'Authentication required', sessions: [] }, { status: 401 });
      }
    }

    const conn = await getActiveConnection();
    if (process.env.VERCEL && conn.mode === 'local') {
      return NextResponse.json({ sessions: [] });
    }

    const { searchParams } = new URL(req.url);
    const sessions = await listSessions(conn, {
      q: searchParams.get('q') || undefined,
      provider: searchParams.get('provider') || undefined,
      device: searchParams.get('device') || undefined,
      account: searchParams.get('account') || undefined,
    });
    return NextResponse.json({ sessions });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to load sessions', sessions: [] },
      { status: 500 }
    );
  }
}
