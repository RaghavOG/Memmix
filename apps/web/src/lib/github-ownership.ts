/**
 * Decides whether a GitHub user may link a GitHub App installation to their Memmix account.
 *
 * The `installation_id` GitHub puts on the setup URL can be forged, and the App's own credentials
 * work for every installation, so ownership has to be proven with the user's access token.
 * Every unexpected answer means "no".
 */

export interface InstallationAccount {
  id: number;
  login: string;
  type: string;
}

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export async function userOwnsInstallation(
  account: InstallationAccount,
  userToken: string,
  fetchImpl: FetchLike = fetch
): Promise<boolean> {
  const get = async <T>(url: string): Promise<T | null> => {
    const res = await fetchImpl(url, {
      headers: {
        Authorization: `Bearer ${userToken}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'Memmix-GitHub-App',
      },
      cache: 'no-store',
    });
    return res.ok ? ((await res.json()) as T) : null;
  };

  if (account.type === 'User') {
    const user = await get<{ id?: number }>('https://api.github.com/user');
    return user?.id === account.id;
  }

  if (account.type === 'Organization') {
    // Being able to see one repository is not enough: the installation token reaches all of them,
    // so only an active organisation owner may link it.
    const membership = await get<{ state?: string; role?: string; organization?: { id?: number } }>(
      `https://api.github.com/user/memberships/orgs/${encodeURIComponent(account.login)}`
    );
    return (
      membership?.state === 'active' && membership.role === 'admin' && membership.organization?.id === account.id
    );
  }

  return false;
}
