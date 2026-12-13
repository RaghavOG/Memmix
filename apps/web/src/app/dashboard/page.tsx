import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { MemmixDashboard } from '@/components/MemmixDashboard';
import { getCurrentUser } from '@/lib/auth';
import { getActiveConnection, getPublicConnectionSummary } from '@/lib/connection';
import { isPlatformDbConfigured } from '@/lib/db';

export const metadata: Metadata = {
  title: 'Dashboard',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

export default async function DashboardPage() {
  const platformDbConfigured = isPlatformDbConfigured();
  const isHosted = Boolean(process.env.VERCEL);
  const user = await getCurrentUser().catch(() => null);

  if ((isHosted || platformDbConfigured) && !user) {
    redirect('/login?next=/dashboard');
  }

  const conn = await getActiveConnection();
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
