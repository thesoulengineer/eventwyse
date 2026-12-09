import { createHash } from 'node:crypto'
import { NextResponse, type NextRequest } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'

/**
 * The link in an invite email: /admin/invite?token=…
 * Looks the invite up by the hash of its secret (service role), then signs the
 * invitee in with a one-off Supabase link verified here on the server, and
 * sends them on to /admin/accept-invite. The invite itself is only accepted
 * there, after the authenticator is set up.
 */
export async function GET(request: NextRequest) {
  // Redirect on the host the browser used, so the session cookie set here is sent along.
  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host') ?? request.nextUrl.host
  const proto = request.headers.get('x-forwarded-proto') ?? request.nextUrl.protocol.replace(':', '')
  const url = new URL('/admin/accept-invite', `${proto}://${host}`)
  const token = request.nextUrl.searchParams.get('token') ?? ''
  if (!/^[0-9a-f]{48}$/.test(token)) {
    url.searchParams.set('error', 'invalid')
    return NextResponse.redirect(url)
  }

  const admin = createAdminClient()
  const { data: invite } = await admin
    .from('staff_invites')
    .select('id, email, expires_at, accepted_at, revoked_at, invited_by')
    .eq('token_hash', createHash('sha256').update(token).digest('hex'))
    .maybeSingle()

  if (!invite || invite.accepted_at || invite.revoked_at || new Date(invite.expires_at) <= new Date()) {
    url.searchParams.set('error', 'invalid')
    if (invite?.invited_by) {
      const { data: inviter } = await admin.from('profiles').select('full_name').eq('id', invite.invited_by).single()
      const first = inviter?.full_name?.trim().split(/\s+/)[0]
      if (first) url.searchParams.set('inviter', first)
    }
    return NextResponse.redirect(url)
  }

  const supabase = await createClient()
  const { data: current } = await supabase.auth.getUser()
  if (current.user && current.user.email?.toLowerCase() !== invite.email) {
    url.searchParams.set('error', 'other_account')
    return NextResponse.redirect(url)
  }

  if (!current.user) {
    // 'invite' creates the auth user; an existing account (an attendee) gets a magic link instead.
    const { data: existing } = await admin.from('profiles').select('id').eq('email', invite.email).maybeSingle()
    const { data: link, error } = await admin.auth.admin.generateLink({
      type: existing ? 'magiclink' : 'invite',
      email: invite.email,
    })
    if (error || !link.properties?.hashed_token) {
      console.error('Invite link failed', error)
      url.searchParams.set('error', 'invalid')
      return NextResponse.redirect(url)
    }
    const { error: verifyError } = await supabase.auth.verifyOtp({
      type: existing ? 'magiclink' : 'invite',
      token_hash: link.properties.hashed_token,
    })
    if (verifyError) {
      console.error('Invite sign-in failed', verifyError)
      url.searchParams.set('error', 'invalid')
      return NextResponse.redirect(url)
    }
  }

  return NextResponse.redirect(url)
}
