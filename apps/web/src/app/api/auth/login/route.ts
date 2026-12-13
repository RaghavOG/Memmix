import { NextResponse } from 'next/server';
import { createSessionForUser, recordAuditLog, SESSION_COOKIE } from '@/lib/auth';
import { verifyPassword } from '@/lib/crypto';
import { ensurePlatformSchema, getPool, isPlatformDbConfigured } from '@/lib/db';

const loginAttempts = new Map<string, { count: number; resetAt: number }>();

function checkRateLimit(key: string): boolean {
  const now = Date.now();
  const entry = loginAttempts.get(key);
  if (!entry || entry.resetAt < now) {
    loginAttempts.set(key, { count: 1, resetAt: now + 15 * 60_000 });
    return true;
  }
  if (entry.count >= 10) return false;
  entry.count += 1;
  return true;
}

export async function POST(req: Request) {
  if (!isPlatformDbConfigured()) {
    return NextResponse.json({ error: 'Platform DATABASE_URL is not configured.' }, { status: 503 });
  }

  try {
    const body = (await req.json()) as { email?: string; password?: string };
    const email = (body.email || '').trim().toLowerCase();
    const password = body.password || '';
    const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';

    if (!checkRateLimit(`${ip}:${email}`)) {
      return NextResponse.json({ error: 'Too many login attempts. Try again in 15 minutes.' }, { status: 429 });
    }

    await ensurePlatformSchema();
    const { rows } = await getPool().query(
      `SELECT id, email, name, password_hash, github_login, role, is_disabled FROM platform_users WHERE email = $1`,
      [email]
    );
    if (rows.length === 0 || !rows[0].password_hash || !verifyPassword(password, rows[0].password_hash)) {
      await recordAuditLog(null, 'auth.login_failed', { email }, ip);
      return NextResponse.json({ error: 'Invalid email or password.' }, { status: 401 });
    }

    const user = rows[0];
    if (user.is_disabled) {
      return NextResponse.json({ error: 'Account is disabled. Contact support.' }, { status: 403 });
    }

    const ua = req.headers.get('user-agent') || null;
    const { rawToken, expiresAt } = await createSessionForUser(user.id, { ipAddress: ip, userAgent: ua });
    await recordAuditLog(user.id, 'auth.login', { method: 'password' }, ip);

    const res = NextResponse.json({
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        githubLogin: user.github_login,
        role: user.role,
      },
    });
    res.cookies.set(SESSION_COOKIE, rawToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      expires: expiresAt,
    });
    return res;
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Login failed' }, { status: 500 });
  }
}
