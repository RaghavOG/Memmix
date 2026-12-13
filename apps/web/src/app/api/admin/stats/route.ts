import { NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth';
import { ensurePlatformSchema, getPool, isPlatformDbConfigured } from '@/lib/db';

export async function GET() {
  const user = await getCurrentUser().catch(() => null);
  if (!user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }
  if (user.role !== 'admin') {
    return NextResponse.json({ error: 'Admin role required' }, { status: 403 });
  }
  if (!isPlatformDbConfigured()) {
    return NextResponse.json({ error: 'Platform DATABASE_URL not configured' }, { status: 503 });
  }

  await ensurePlatformSchema();
  const pool = getPool();

  const [totalsRes, modeRes, activeSessRes, usersRes, auditRes] = await Promise.all([
    pool.query(`
      SELECT
        COUNT(*)::int AS total_users,
        COUNT(*) FILTER (WHERE last_login_at > NOW() - INTERVAL '7 days')::int AS active_users_7d,
        COUNT(*) FILTER (WHERE created_at > NOW() - INTERVAL '24 hours')::int AS signups_24h,
        COUNT(*) FILTER (WHERE is_disabled = TRUE)::int AS disabled_users
      FROM platform_users
    `),
    pool.query(`
      SELECT mode, COUNT(*)::int AS cnt
      FROM platform_connections
      GROUP BY mode
      ORDER BY cnt DESC
    `),
    pool.query(`SELECT COUNT(*)::int AS active_sessions FROM platform_sessions WHERE expires_at > NOW()`),
    pool.query(`
      SELECT
        u.id, u.email, u.name, u.github_login, u.role, u.is_disabled, u.created_at, u.last_login_at,
        COUNT(c.id)::int AS connection_count,
        COALESCE(array_agg(DISTINCT c.mode) FILTER (WHERE c.mode IS NOT NULL), '{}') AS modes
      FROM platform_users u
      LEFT JOIN platform_connections c ON c.user_id = u.id
      GROUP BY u.id
      ORDER BY u.created_at DESC
      LIMIT 100
    `),
    pool.query(`
      SELECT a.id, a.action, a.metadata, a.ip_address, a.created_at, u.email, u.github_login
      FROM platform_audit_logs a
      LEFT JOIN platform_users u ON u.id = a.user_id
      ORDER BY a.created_at DESC
      LIMIT 50
    `),
  ]);

  return NextResponse.json({
    stats: {
      totalUsers: totalsRes.rows[0].total_users,
      activeUsers7d: totalsRes.rows[0].active_users_7d,
      signups24h: totalsRes.rows[0].signups_24h,
      disabledUsers: totalsRes.rows[0].disabled_users,
      activeSessions: activeSessRes.rows[0].active_sessions,
      connectionsByMode: modeRes.rows,
    },
    users: usersRes.rows.map((u) => ({
      id: u.id,
      email: u.email,
      name: u.name,
      githubLogin: u.github_login,
      role: u.role,
      isDisabled: u.is_disabled,
      connectionCount: u.connection_count,
      modes: u.modes,
      createdAt: u.created_at,
      lastLoginAt: u.last_login_at,
    })),
    auditLogs: auditRes.rows,
  });
}
