import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { createSessionForUser, isConfiguredAdmin, recordAuditLog, SESSION_COOKIE } from '@/lib/auth';
import { hashPassword } from '@/lib/crypto';
import { ensurePlatformSchema, getPool, isPlatformDbConfigured } from '@/lib/db';

export async function POST(req: Request) {
  if (!isPlatformDbConfigured()) {
    return NextResponse.json({ error: 'Platform DATABASE_URL is not configured.' }, { status: 503 });
  }

  try {
    const body = (await req.json()) as { email?: string; password?: string; name?: string };
    const email = (body.email || '').trim().toLowerCase();
    const password = body.password || '';
    const name = (body.name || '').trim() || email.split('@')[0];

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json({ error: 'Enter a valid email address.' }, { status: 400 });
    }
    if (password.length < 8) {
      return NextResponse.json({ error: 'Password must be at least 8 characters.' }, { status: 400 });
    }

    await ensurePlatformSchema();
    const pool = getPool();

    const existing = await pool.query(`SELECT id FROM platform_users WHERE email = $1`, [email]);
    if (existing.rows.length > 0) {
      return NextResponse.json({ error: 'An account with this email already exists.' }, { status: 409 });
    }

    const userCountRes = await pool.query(`SELECT COUNT(*)::int AS cnt FROM platform_users`);
    const isFirstUser = userCountRes.rows[0].cnt === 0;
    const role = isConfiguredAdmin(email, null) || isFirstUser ? 'admin' : 'user';

    const userId = crypto.randomUUID();
    const pwHash = hashPassword(password);
    await pool.query(
      `INSERT INTO platform_users (id, email, name, password_hash, role) VALUES ($1, $2, $3, $4, $5)`,
      [userId, email, name, pwHash, role]
    );

    const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || null;
    const ua = req.headers.get('user-agent') || null;
    const { rawToken, expiresAt } = await createSessionForUser(userId, { ipAddress: ip, userAgent: ua });
    await recordAuditLog(userId, 'auth.register', { email, role }, ip);

    const res = NextResponse.json({
      user: { id: userId, email, name, githubLogin: null, role },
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
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Registration failed' },
      { status: 500 }
    );
  }
}
