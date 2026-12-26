import { NextResponse, type NextRequest } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import { isTransientAuthError } from '@/lib/auth/transient';

const PUBLIC_PREFIXES = ['/login', '/api/webhooks', '/api/cron', '/auth'];

export async function updateSession(request: NextRequest) {
  // The public store never needs a session: skip the auth round-trip for every visitor.
  const p0 = request.nextUrl.pathname;
  if (p0 === '/store' || p0.startsWith('/store/') || p0.startsWith('/api/store/')) return NextResponse.next({ request });
  let response = NextResponse.next({ request });
  const supabase = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (toSet) => {
        toSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        toSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });

  // Validates the JWT with Supabase Auth (do not trust getSession() alone).
  const { data, error } = await supabase.auth.getUser();
  const path = request.nextUrl.pathname;
  const isPublic = PUBLIC_PREFIXES.some((p) => path.startsWith(p));

  // Auth unreachable (slow/down): the session may well be valid, so never bounce to the login page.
  // Pages then show the "connection problem, retry" screen; APIs answer 503.
  if (!data.user && isTransientAuthError(error)) {
    console.error('[auth] session check failed (connection):', error?.message);
    if (path.startsWith('/api/') && !isPublic) {
      return NextResponse.json({ error: 'connection_problem' }, { status: 503 });
    }
    return response;
  }

  if (!data.user && !isPublic) {
    if (path.startsWith('/api/')) {
      return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
    }
    const url = request.nextUrl.clone();
    url.pathname = '/login';
    url.search = path === '/' ? '' : `?next=${encodeURIComponent(path)}`;
    return NextResponse.redirect(url);
  }
  if (data.user && path === '/login') {
    const url = request.nextUrl.clone();
    url.pathname = '/dashboard';
    url.search = '';
    return NextResponse.redirect(url);
  }
  return response;
}
