import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth';
import { getGitHubAppInstallUrl, isGitHubAppConfigured, isOwnershipCheckConfigured } from '@/lib/github-app';

export async function GET(req: Request) {
  const origin = new URL(req.url).origin;
  const user = await getCurrentUser().catch(() => null);
  if (!user) {
    return NextResponse.redirect(`${origin}/login?next=/dashboard`);
  }

  if (!isGitHubAppConfigured() || !isOwnershipCheckConfigured()) {
    return NextResponse.redirect(`${origin}/dashboard?github=app_not_configured`);
  }

  const state = crypto.randomBytes(24).toString('hex');
  const res = NextResponse.redirect(getGitHubAppInstallUrl(state));
  res.cookies.set('memmix_gh_app_state', `${state}:${user.id}`, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 600,
  });
  return res;
}
