import { LandingPage } from '@/components/LandingPage';
import { getCurrentUser } from '@/lib/auth';
import { isPlatformDbConfigured } from '@/lib/db';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const [platformDbConfigured, user] = await Promise.all([
    Promise.resolve(isPlatformDbConfigured()),
    getCurrentUser().catch(() => null),
  ]);

  return <LandingPage platformDbConfigured={platformDbConfigured} isSignedIn={Boolean(user)} />;
}
