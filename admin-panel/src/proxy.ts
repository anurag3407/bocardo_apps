import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { isAdmin, type AdminClaims } from './core/auth/claims';

const PUBLIC_PATHS = ['/api/health', '/ingest', '/monitoring', '/login', '/auth/callback', '/privacy', '/terms', '/delete-account', '/privacy.html', '/terms.html', '/delete-account.html'];

/**
 * Optimistic gate: refreshes the Supabase session cookie and keeps non-admins out of the
 * console. The API still authorizes every call — this only avoids rendering a dead UI.
 */
export async function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  if (PUBLIC_PATHS.some((p) => path === p || path.startsWith(`${p}/`))) {
    if (path !== '/login' && !path.startsWith('/login/')) {
      return NextResponse.next({ request });
    }
  }

  let response = NextResponse.next({ request });
  const supabase = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (cookiesToSet) => {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });

  const { data } = await supabase.auth.getClaims();
  const claims = data?.claims as AdminClaims | undefined;
  const onLogin = path.startsWith('/login');

  if (!isAdmin(claims) && !onLogin) {
    const url = request.nextUrl.clone();
    url.pathname = '/login';
    if (claims) url.searchParams.set('error', 'not_admin');
    return NextResponse.redirect(url);
  }
  if (isAdmin(claims) && onLogin) {
    // nextUrl carries the public host; request.url is the container's bind address behind Caddy
    const url = request.nextUrl.clone();
    url.pathname = '/';
    url.search = '';
    return NextResponse.redirect(url);
  }
  return response;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)'],
};
