import { MemmixDashboard } from '@/components/MemmixDashboard';
import { getCurrentUser } from '@/lib/auth';
import { getActiveConnection, getPublicConnectionSummary } from '@/lib/connection';
import { isPlatformDbConfigured } from '@/lib/db';

export const dynamic = 'force-dynamic';

export default async function DashboardPage() {
  const [user, conn] = await Promise.all([
    getCurrentUser().catch(() => null),
    getActiveConnection(),
  ]);
  const summary = getPublicConnectionSummary(conn);
  return (
    <MemmixDashboard
      initialConnection={summary}
      initialUser={user}
      platformDbConfigured={isPlatformDbConfigured()}
      isHosted={Boolean(process.env.VERCEL)}
    />
  );
}
