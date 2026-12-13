import { redirect } from 'next/navigation';
import { AdminDashboardClient } from '@/components/AdminDashboardClient';
import { getCurrentUser } from '@/lib/auth';
import { isPlatformDbConfigured } from '@/lib/db';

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
