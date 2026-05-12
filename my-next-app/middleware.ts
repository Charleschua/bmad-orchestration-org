import { NextRequest, NextResponse } from 'next/server';

/**
 * HTTP Basic Auth guard.
 *
 * Set WEVE_HTTP_USER + WEVE_HTTP_PASSWORD in your production environment to
 * require credentials on every request. When either variable is unset the
 * middleware is a no-op (local dev stays open).
 *
 * For production, replace with a proper session/OAuth layer. Basic Auth is
 * appropriate for internal tools behind a private network or VPN.
 */
export function middleware(req: NextRequest) {
  const user = process.env.WEVE_HTTP_USER?.trim();
  const pass = process.env.WEVE_HTTP_PASSWORD?.trim();

  if (!user || !pass) {
    return NextResponse.next();
  }

  const auth = req.headers.get('authorization') ?? '';
  if (auth.startsWith('Basic ')) {
    const decoded = Buffer.from(auth.slice(6), 'base64').toString('utf-8');
    const colon = decoded.indexOf(':');
    if (colon !== -1) {
      const reqUser = decoded.slice(0, colon);
      const reqPass = decoded.slice(colon + 1);
      if (reqUser === user && reqPass === pass) {
        return NextResponse.next();
      }
    }
  }

  return new NextResponse('Unauthorized', {
    status: 401,
    headers: { 'WWW-Authenticate': 'Basic realm="WEVE"' },
  });
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon\\.ico).*)'],
};
