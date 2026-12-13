import { NextResponse } from 'next/server';
import { getCurrentUser, recordAuditLog } from '@/lib/auth';
import { ensurePlatformSchema, getPool } from '@/lib/db';

export async function PATCH(req: Request) {
  const admin = await getCurrentUser().catch(() => null);
  if (!admin) return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  if (admin.role !== 'admin') return NextResponse.json({ error: 'Admin role required' }, { status: 403 });

  const body = (await req.json()) as { userId?: string; role?: 'user' | 'admin'; isDisabled?: boolean };
  if (!body.userId) return NextResponse.json({ error: 'userId required' }, { status: 400 });
  if (body.userId === admin.id && body.isDisabled) {
    return NextResponse.json({ error: 'Cannot disable your own admin account.' }, { status: 400 });
  }

  await ensurePlatformSchema();
  const pool = getPool();

  if (body.role) {
    await pool.query(`UPDATE platform_users SET role = $1 WHERE id = $2`, [body.role, body.userId]);
  }
  if (typeof body.isDisabled === 'boolean') {
    await pool.query(`UPDATE platform_users SET is_disabled = $1 WHERE id = $2`, [body.isDisabled, body.userId]);
    if (body.isDisabled) {
      await pool.query(`DELETE FROM platform_sessions WHERE user_id = $1`, [body.userId]);
    }
  }

  await recordAuditLog(admin.id, 'admin.user_updated', {
    targetUserId: body.userId,
    role: body.role,
    isDisabled: body.isDisabled,
  });

  return NextResponse.json({ ok: true });
}
