import { NextResponse } from 'next/server';
import { getActiveConnection } from '@/lib/connection';
import { getSessionDetail } from '@/lib/data-source';

export async function GET(_req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const decodedId = decodeURIComponent(id);
    const conn = await getActiveConnection();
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
