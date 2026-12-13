import { NextResponse } from 'next/server';
import { getActiveConnection } from '@/lib/connection';
import { listSessions } from '@/lib/data-source';

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const conn = await getActiveConnection();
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
