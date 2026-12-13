import { NextResponse } from 'next/server';
import { getCurrentUser, recordAuditLog, revokeCurrentSession, SESSION_COOKIE } from '@/lib/auth';

export async function POST(req: Request) {
  const user = await getCurrentUser().catch(() => null);
  await revokeCurrentSession().catch(() => undefined);
  if (user) {
    const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || null;
    await recordAuditLog(user.id, 'auth.logout', {}, ip).catch(() => undefined);
  }
  const res = NextResponse.json({ ok: true });
  res.cookies.delete(SESSION_COOKIE);
  return res;
}
