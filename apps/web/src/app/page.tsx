import { LandingPage } from '@/components/LandingPage';
import { MemmixDashboard } from '@/components/MemmixDashboard';
import { getCurrentUser } from '@/lib/auth';
import { getActiveConnection, getPublicConnectionSummary } from '@/lib/connection';
import { isPlatformDbConfigured } from '@/lib/db';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const platformDbConfigured = isPlatformDbConfigured();
  const [user, conn] = await Promise.all([
    getCurrentUser().catch(() => null),
    getActiveConnection(),
  ]);

  // Show the full workspace immediately when signed in or already connected to a remote source
  if (user || conn.mode !== 'local') {
    const summary = getPublicConnectionSummary(conn);
    return (
      <MemmixDashboard
        initialConnection={summary}
        initialUser={user}
        platformDbConfigured={platformDbConfigured}
        isHosted={Boolean(process.env.VERCEL)}
      />
    );
  }

  return <LandingPage platformDbConfigured={platformDbConfigured} />;
}
