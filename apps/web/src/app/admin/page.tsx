import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { AdminDashboardClient } from '@/components/AdminDashboardClient';
import { getCurrentUser } from '@/lib/auth';
import { isPlatformDbConfigured } from '@/lib/db';

export const metadata: Metadata = {
  title: 'Admin',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

export default async function AdminPage() {
  if (isPlatformDbConfigured()) {
    const user = await getCurrentUser().catch(() => null);
    if (!user) {
      redirect('/login?next=/admin');
    }
    if (user.role !== 'admin') {
      redirect('/dashboard');
    }
  }
  return <AdminDashboardClient />;
}
