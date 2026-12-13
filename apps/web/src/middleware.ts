import { NextResponse, type NextRequest } from 'next/server';

const SESSION_COOKIE = 'memmix_session';

export function middleware(req: NextRequest) {
  const dbConfigured = Boolean(process.env.DATABASE_URL || process.env.POSTGRES_URL);
  if (!dbConfigured) {
    return NextResponse.next();
  }

  const { pathname } = req.nextUrl;
  const hasSessionCookie = Boolean(req.cookies.get(SESSION_COOKIE)?.value);

  // Protect dashboard & admin pages
  if (pathname.startsWith('/dashboard') || pathname.startsWith('/admin')) {
    if (!hasSessionCookie) {
      const loginUrl = req.nextUrl.clone();
      loginUrl.pathname = '/login';
      loginUrl.searchParams.set('next', pathname);
      return NextResponse.redirect(loginUrl);
    }
    return NextResponse.next();
  }

  // Protect backend APIs (except /api/auth/*)
  if (pathname.startsWith('/api/') && !pathname.startsWith('/api/auth/')) {
    if (!hasSessionCookie) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: ['/dashboard/:path*', '/admin/:path*', '/api/:path*'],
};
