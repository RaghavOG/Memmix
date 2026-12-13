import { NextResponse } from 'next/server';
import { getCurrentUser, recordAuditLog } from '@/lib/auth';
import {
  activateUserConnection,
  deleteUserConnection,
  listUserConnections,
} from '@/lib/user-connections';

export async function GET() {
  const user = await getCurrentUser().catch(() => null);
  if (!user) {
    return NextResponse.json({ connections: [] });
  }
  const connections = await listUserConnections(user.id);
  return NextResponse.json({ connections });
}

export async function POST(req: Request) {
  const user = await getCurrentUser().catch(() => null);
  if (!user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }
  const body = (await req.json()) as { connectionId?: string };
  if (!body.connectionId) {
    return NextResponse.json({ error: 'connectionId required' }, { status: 400 });
  }
  const ok = await activateUserConnection(user.id, body.connectionId);
  if (!ok) {
    return NextResponse.json({ error: 'Connection not found' }, { status: 404 });
  }
  await recordAuditLog(user.id, 'connection.activated', { connectionId: body.connectionId });
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: Request) {
  const user = await getCurrentUser().catch(() => null);
  if (!user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }
  const { searchParams } = new URL(req.url);
  const id = searchParams.get('id');
  if (!id) {
    return NextResponse.json({ error: 'id required' }, { status: 400 });
  }
  await deleteUserConnection(user.id, id);
  await recordAuditLog(user.id, 'connection.deleted', { connectionId: id });
  return NextResponse.json({ ok: true });
}
