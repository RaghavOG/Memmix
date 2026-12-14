import { NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth';
import {
  getGitHubAppSlug,
  isGitHubAppConfigured,
  listInstallationRepositories,
  type GitHubAppRepo,
} from '@/lib/github-app';
import { listUserGitHubInstallations } from '@/lib/user-connections';

export async function GET() {
  const user = await getCurrentUser().catch(() => null);
  if (!user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }

  const appConfigured = isGitHubAppConfigured();
  const appSlug = getGitHubAppSlug();
  if (!appConfigured) {
    return NextResponse.json({
      appConfigured: false,
      appSlug,
      installations: [],
      repositories: [] as GitHubAppRepo[],
    });
  }

  const installations = await listUserGitHubInstallations(user.id).catch(() => []);
  const repositories: GitHubAppRepo[] = [];

  for (const inst of installations) {
    try {
      const repos = await listInstallationRepositories(inst.installationId);
      repositories.push(...repos);
    } catch {
      // Installation might have been removed on GitHub side
    }
  }

  return NextResponse.json({
    appConfigured: true,
    appSlug,
    installations,
    repositories,
  });
}
