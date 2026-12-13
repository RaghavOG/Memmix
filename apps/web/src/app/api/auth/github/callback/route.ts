import crypto from 'node:crypto';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { createSessionForUser, isConfiguredAdmin, recordAuditLog, SESSION_COOKIE } from '@/lib/auth';
import { ensurePlatformSchema, getPool, isPlatformDbConfigured } from '@/lib/db';

export async function GET(req: Request) {
  const url = new URL(req.url);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const origin = url.origin;

  const jar = await cookies();
  const expectedState = jar.get('memmix_oauth_state')?.value;
  if (!code || !state || !expectedState || state !== expectedState) {
    return NextResponse.redirect(`${origin}/login?error=oauth_state_mismatch`);
  }

  const clientId = process.env.GITHUB_CLIENT_ID;
  const clientSecret = process.env.GITHUB_CLIENT_SECRET;
  if (!clientId || !clientSecret || !isPlatformDbConfigured()) {
    return NextResponse.redirect(`${origin}/login?error=oauth_not_configured`);
  }

  try {
    const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, code }),
    });
    const tokenData = (await tokenRes.json()) as { access_token?: string };
    if (!tokenData.access_token) {
      return NextResponse.redirect(`${origin}/login?error=oauth_token_failed`);
    }

    const ghHeaders = {
      Authorization: `Bearer ${tokenData.access_token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'Memmix-Auth',
    };

    const userRes = await fetch('https://api.github.com/user', { headers: ghHeaders });
    const ghUser = (await userRes.json()) as { id: number; login: string; name?: string; email?: string };

    let email = ghUser.email || null;
    if (!email) {
      const emailsRes = await fetch('https://api.github.com/user/emails', { headers: ghHeaders });
      if (emailsRes.ok) {
        const emails = (await emailsRes.json()) as Array<{ email: string; primary: boolean; verified: boolean }>;
        email = emails.find((e) => e.primary && e.verified)?.email || emails[0]?.email || null;
      }
    }

    await ensurePlatformSchema();
    const pool = getPool();
    const ghIdStr = String(ghUser.id);
    const existing = await pool.query(
      `SELECT id, role, is_disabled FROM platform_users WHERE github_id = $1 OR ($2::text IS NOT NULL AND email = $2)`,
      [ghIdStr, email ? email.toLowerCase() : null]
    );

    let userId: string;
    if (existing.rows.length > 0) {
      if (existing.rows[0].is_disabled) {
        return NextResponse.redirect(`${origin}/login?error=account_disabled`);
      }
      userId = existing.rows[0].id;
      await pool.query(
        `UPDATE platform_users SET github_id = $1, github_login = $2, name = COALESCE(name, $3) WHERE id = $4`,
        [ghIdStr, ghUser.login, ghUser.name || ghUser.login, userId]
      );
    } else {
      userId = crypto.randomUUID();
      const countRes = await pool.query(`SELECT COUNT(*)::int AS cnt FROM platform_users`);
      const role = isConfiguredAdmin(email, ghUser.login) || countRes.rows[0].cnt === 0 ? 'admin' : 'user';
      await pool.query(
        `INSERT INTO platform_users (id, email, name, github_id, github_login, role) VALUES ($1,$2,$3,$4,$5,$6)`,
        [userId, email ? email.toLowerCase() : null, ghUser.name || ghUser.login, ghIdStr, ghUser.login, role]
      );
    }

    const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || null;
    const ua = req.headers.get('user-agent') || null;
    const { rawToken, expiresAt } = await createSessionForUser(userId, { ipAddress: ip, userAgent: ua });
    await recordAuditLog(userId, 'auth.login', { method: 'github_oauth', login: ghUser.login }, ip);

    const res = NextResponse.redirect(`${origin}/dashboard`);
    res.cookies.delete('memmix_oauth_state');
    res.cookies.set(SESSION_COOKIE, rawToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      expires: expiresAt,
    });
    return res;
  } catch {
    return NextResponse.redirect(`${origin}/login?error=oauth_error`);
  }
}
