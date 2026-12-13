import { NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth';
import { getActiveConnection } from '@/lib/connection';
import { getSessionDetail } from '@/lib/data-source';
import { isPlatformDbConfigured } from '@/lib/db';

export async function GET(_req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    if (isPlatformDbConfigured()) {
      const user = await getCurrentUser().catch(() => null);
      if (!user) {
        return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
      }
    }

    const { id } = await context.params;
    const decodedId = decodeURIComponent(id);
    const conn = await getActiveConnection();
    if (process.env.VERCEL && conn.mode === 'local') {
      return NextResponse.json({ error: 'No remote storage connected' }, { status: 404 });
    }

    const detail = await getSessionDetail(conn, decodedId);
    if (!detail) {
      return NextResponse.json({ error: 'Session not found' }, { status: 404 });
    }
    return NextResponse.json(detail);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to load session detail' },
      { status: 500 }
    );
  }
}
