import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { getCurrentUser, recordAuditLog } from '@/lib/auth';
import {
  exchangeUserCode,
  getInstallationAccount,
  isGitHubAppConfigured,
  isOwnershipCheckConfigured,
} from '@/lib/github-app';
import { userOwnsInstallation } from '@/lib/github-ownership';
import { saveUserGitHubInstallation } from '@/lib/user-connections';

const VERIFY_COOKIE = 'memmix_gh_verify';

/** Second step of linking an installation: GitHub tells us who the user is before we save anything. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const origin = url.origin;
  const user = await getCurrentUser().catch(() => null);
  if (!user) {
    return NextResponse.redirect(`${origin}/login?next=/dashboard`);
  }

  const done = (query: string) => {
    const res = NextResponse.redirect(`${origin}/dashboard?github=${query}`);
    res.cookies.delete(VERIFY_COOKIE);
    return res;
  };

  if (!isGitHubAppConfigured() || !isOwnershipCheckConfigured()) {
    return done('app_not_configured');
  }

  const jar = await cookies();
  const [expectedState, expectedUserId, rawId, codeVerifier] = (jar.get(VERIFY_COOKIE)?.value || '').split(':');
  const state = url.searchParams.get('state');
  const code = url.searchParams.get('code');
  const installationId = Number(rawId);
  if (!code || !state || state !== expectedState || expectedUserId !== user.id || !codeVerifier || !installationId) {
    return done('state_mismatch');
  }

  try {
    const userToken = await exchangeUserCode(code, codeVerifier, `${origin}/api/github/verify`);
    const account = await getInstallationAccount(installationId);
    const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || null;

    if (!(await userOwnsInstallation(account, userToken))) {
      await recordAuditLog(user.id, 'github_app.ownership_denied', { installationId }, ip);
      return done('not_owner');
    }

    await saveUserGitHubInstallation(user.id, installationId, account.login);
    await recordAuditLog(user.id, 'github_app.connected', { installationId }, ip);
    return done(`connected&installation_id=${installationId}`);
  } catch {
    return done('error');
  }
}
