import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { isAdmin, type AdminClaims } from '@/core/auth/claims';

type CookieToSet = { name: string; value: string; options?: Parameters<NextResponse['cookies']['set']>[2] };

/**
 * Google → Supabase → here. Swaps the one-time code for a session cookie, then lets the user in
 * only if their token carries an admin role; anyone else is signed straight back out.
 */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  // Behind Caddy, request.url is the container's bind address (0.0.0.0:3000): build redirects
  // from the public host the browser actually used.
  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host');
  const proto = request.headers.get('x-forwarded-proto') ?? request.nextUrl.protocol.replace(':', '');
  const origin = host ? `${proto}://${host}` : request.nextUrl.origin;
  const toLogin = (error: string) => {
    const url = new URL('/login', origin);
    url.search = '';
    url.searchParams.set('error', error);
    return url;
  };

  // Supabase sends errors back here, e.g. when the before_user_created hook refuses an unknown Google account.
  if (params.get('error')) {
    const blocked = /not a bocardo admin|signup|sign-up|not allowed/i.test(params.get('error_description') ?? '');
    return NextResponse.redirect(toLogin(blocked ? 'not_invited' : 'oauth'));
  }
  const code = params.get('code');
  if (!code) return NextResponse.redirect(toLogin('oauth'));

  const pending: CookieToSet[] = [];
  const supabase = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (cookies) => {
        pending.push(...cookies);
      },
    },
  });

  const { error } = await supabase.auth.exchangeCodeForSession(code);
  let target = new URL('/', origin);
  if (error) {
    target = toLogin('oauth');
  } else {
    const { data } = await supabase.auth.getClaims();
    if (!isAdmin(data?.claims as AdminClaims | undefined)) {
      await supabase.auth.signOut({ scope: 'local' });
      target = toLogin('not_admin');
    }
  }

  const response = NextResponse.redirect(target);
  pending.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
  return response;
}
