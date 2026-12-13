import { MemmixDashboard } from '@/components/MemmixDashboard';
import { getActiveConnection, getPublicConnectionSummary } from '@/lib/connection';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const conn = await getActiveConnection();
  const summary = getPublicConnectionSummary(conn);
  return <MemmixDashboard initialConnection={summary} />;
}
