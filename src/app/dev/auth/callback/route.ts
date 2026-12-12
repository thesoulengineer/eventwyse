import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

/** Email confirmation link for dev sign-ups (PKCE code exchange). */
export async function GET(request: Request) {
  if (process.env.NEXT_PUBLIC_DEV_PAGES !== '1') return new NextResponse(null, { status: 404 })
  const url = new URL(request.url)
  const code = url.searchParams.get('code')
  if (code) {
    const supabase = await createClient()
    const { error } = await supabase.auth.exchangeCodeForSession(code)
    if (error) return NextResponse.redirect(new URL(`/dev?error=${encodeURIComponent(error.message)}`, url))
  }
  return NextResponse.redirect(new URL('/dev', url))
}
