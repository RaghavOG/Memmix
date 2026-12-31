import crypto from 'node:crypto';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth';
import { getUserAuthorizeUrl, isGitHubAppConfigured, isOwnershipCheckConfigured } from '@/lib/github-app';
import { userHasGitHubInstallation } from '@/lib/user-connections';

/**
 * The App's Setup URL. `installation_id` here is untrusted input, so nothing is saved:
 * the user is sent to GitHub to prove ownership, and /api/github/verify does the linking.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const origin = url.origin;
  const installationIdRaw = url.searchParams.get('installation_id');
  const setupAction = url.searchParams.get('setup_action') || 'install';
  const state = url.searchParams.get('state');

  const user = await getCurrentUser().catch(() => null);
  if (!user) {
    return NextResponse.redirect(`${origin}/login?next=/dashboard`);
  }

  if (!isGitHubAppConfigured() || !isOwnershipCheckConfigured()) {
    return NextResponse.redirect(`${origin}/dashboard?github=app_not_configured`);
  }

  const installationId = installationIdRaw ? Number(installationIdRaw) : NaN;
  if (!Number.isSafeInteger(installationId) || installationId <= 0) {
    return NextResponse.redirect(`${origin}/dashboard?github=missing_installation`);
  }

  // Repository selection changed on an installation this user has already proven.
  if (setupAction === 'update' && (await userHasGitHubInstallation(user.id, installationId).catch(() => false))) {
    return NextResponse.redirect(`${origin}/dashboard?github=connected&installation_id=${installationId}`);
  }

  // Otherwise the flow must have started from /api/github/connect in this browser.
  const jar = await cookies();
  const [expectedState, expectedUserId] = (jar.get('memmix_gh_app_state')?.value || '').split(':');
  if (!state || !expectedState || state !== expectedState || expectedUserId !== user.id) {
    return NextResponse.redirect(`${origin}/dashboard?github=state_mismatch`);
  }

  const verifyState = crypto.randomBytes(24).toString('hex');
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const res = NextResponse.redirect(getUserAuthorizeUrl(verifyState, codeVerifier, `${origin}/api/github/verify`));
  res.cookies.delete('memmix_gh_app_state');
  res.cookies.set('memmix_gh_verify', `${verifyState}:${user.id}:${installationId}:${codeVerifier}`, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 600,
  });
  return res;
}
