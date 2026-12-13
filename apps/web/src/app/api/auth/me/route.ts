import { NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth';
import { isPlatformDbConfigured } from '@/lib/db';

export async function GET() {
  const user = await getCurrentUser().catch(() => null);
  return NextResponse.json({
    user,
    platformDbConfigured: isPlatformDbConfigured(),
    githubOAuthEnabled: Boolean(process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET),
  });
}
