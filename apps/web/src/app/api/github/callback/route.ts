import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { getCurrentUser, recordAuditLog } from '@/lib/auth';
import { getInstallationMeta, isGitHubAppConfigured, listInstallationRepositories } from '@/lib/github-app';
import { saveUserGitHubInstallation, userHasGitHubInstallation } from '@/lib/user-connections';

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

  if (!isGitHubAppConfigured()) {
    return NextResponse.redirect(`${origin}/dashboard?github=app_not_configured`);
  }

  const installationId = installationIdRaw ? Number(installationIdRaw) : NaN;
  if (!Number.isFinite(installationId) || installationId <= 0) {
    return NextResponse.redirect(`${origin}/dashboard?github=missing_installation`);
  }

  // Verify CSRF state when starting from /api/github/connect; allow "update" edits if user already owns installation
  const jar = await cookies();
  const cookieVal = jar.get('memmix_gh_app_state')?.value || '';
  const [expectedState, expectedUserId] = cookieVal.split(':');
  const stateValid = Boolean(state && expectedState && state === expectedState && expectedUserId === user.id);

  if (!stateValid) {
    const alreadyOwned =
      setupAction === 'update' && (await userHasGitHubInstallation(user.id, installationId).catch(() => false));
    if (!alreadyOwned) {
      return NextResponse.redirect(`${origin}/dashboard?github=state_mismatch`);
    }
  }

  try {
    const meta = await getInstallationMeta(installationId);
    await listInstallationRepositories(installationId);
    await saveUserGitHubInstallation(user.id, installationId, meta.accountLogin);
    const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || null;
    await recordAuditLog(user.id, 'github_app.connected', { installationId, setupAction }, ip);

    const res = NextResponse.redirect(`${origin}/dashboard?github=connected&installation_id=${installationId}`);
    res.cookies.delete('memmix_gh_app_state');
    return res;
  } catch {
    return NextResponse.redirect(`${origin}/dashboard?github=error`);
  }
}
