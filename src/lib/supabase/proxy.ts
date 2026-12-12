import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'

/** Pages under /admin that work without a staff session. */
const PUBLIC_ADMIN_PATHS = ['/admin/login', '/admin/accept-invite', '/admin/invite', '/admin/reset-password']

/**
 * Refreshes the auth cookies on every request and makes the optimistic admin
 * redirects. The real permission checks are in the database (aal2 helpers)
 * and in getStaff() on each admin page.
 */
export async function updateSession(request: NextRequest) {
  let response = NextResponse.next({ request })

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
          response = NextResponse.next({ request })
          cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options))
        },
      },
    },
  )

  // Do not run code between createServerClient and getClaims().
  const { data } = await supabase.auth.getClaims()
  const claims = data?.claims

  const path = request.nextUrl.pathname
  const isAdmin = path === '/admin' || path.startsWith('/admin/') || path === '/scan' || path.startsWith('/scan/')
  const isPublic = PUBLIC_ADMIN_PATHS.some((p) => path === p || path.startsWith(p + '/'))

  if (isAdmin && !isPublic && (!claims || claims.aal !== 'aal2')) {
    const url = request.nextUrl.clone()
    url.pathname = '/admin/login'
    url.search = ''
    if (claims) url.searchParams.set('step', 'code')
    if (path !== '/admin') url.searchParams.set('next', path + request.nextUrl.search)
    const redirect = NextResponse.redirect(url)
    response.cookies.getAll().forEach((c) => redirect.cookies.set(c))
    return redirect
  }

  return response
}
