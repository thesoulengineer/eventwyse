import type { Metadata } from 'next'
import { Suspense } from 'react'
import { AuthFrame } from '@/components/admin/auth-frame'
import { Button } from '@/components/ui/button'
import { createClient } from '@/lib/supabase/server'
import { dbErrorMessage } from '@/lib/errors'
import { ROLE_LABEL } from '@/lib/roles'
import { signOutForInvite } from '../actions'
import { AcceptInviteFlow } from './accept-invite-flow'

export const metadata: Metadata = { title: 'Accept invite · Sedibeng Events' }

export default function AcceptInvitePage({ searchParams }: PageProps<'/admin/accept-invite'>) {
  return (
    <AuthFrame width={420}>
      <Suspense fallback={<div className="h-96 rounded-lg border border-neutral-200 bg-white" />}>
        <AcceptInvite searchParams={searchParams} />
      </Suspense>
      <p className="text-[13px] text-neutral-500">This invite link works once and expires 7 days after it was sent.</p>
    </AuthFrame>
  )
}

async function AcceptInvite({ searchParams }: { searchParams: PageProps<'/admin/accept-invite'>['searchParams'] }) {
  const params = await searchParams
  const error = typeof params.error === 'string' ? params.error : null
  const inviterParam = typeof params.inviter === 'string' ? params.inviter : undefined

  const supabase = await createClient()
  const { data: userData } = await supabase.auth.getUser()
  const user = userData.user

  if (error === 'other_account' && user) {
    return (
      <Problem title="You’re signed in to another account">
        <p>You&apos;re signed in as {user.email}. Sign out to accept this invite.</p>
        <form action={signOutForInvite}>
          <Button type="submit" className="h-10 px-4 text-sm">Sign out</Button>
        </form>
      </Problem>
    )
  }
  if (error === 'signed_out' || (!user && !error)) {
    return (
      <Problem title="Open your invite link">
        <p>Open the link in your invite email again to set up your account.</p>
      </Problem>
    )
  }
  if (error === 'invalid' || !user) {
    return (
      <Problem title="This invite can’t be used">
        <p>{dbErrorMessage({ message: 'INVITE_INVALID' }, { inviter: inviterParam ?? 'your admin' })}</p>
      </Problem>
    )
  }

  const { data: invites } = await supabase.rpc('my_staff_invite')
  const invite = invites?.[0]

  if (!invite || invite.status !== 'open') {
    // Already accepted on an earlier visit?
    const { data: role } = await supabase.rpc('my_staff_role')
    if (role) {
      return (
        <Problem title="You’re all set">
          <p>Your staff account is ready.</p>
          <Button asChild className="h-10 w-fit px-4 text-sm"><a href="/admin">Go to my events</a></Button>
        </Problem>
      )
    }
    return (
      <Problem title="This invite can’t be used">
        <p>{dbErrorMessage({ message: 'INVITE_INVALID' }, { inviter: invite?.inviter_name ?? 'your admin' })}</p>
      </Problem>
    )
  }

  const { data: profile } = await supabase.from('profiles').select('full_name').eq('id', user.id).single()

  return (
    <AcceptInviteFlow
      email={invite.email}
      inviterName={invite.inviter_name}
      roleLabel={ROLE_LABEL[invite.staff_role]}
      eventTitles={invite.event_titles}
      defaultName={profile?.full_name ?? ''}
    />
  )
}

function Problem({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-neutral-200 bg-white p-6 text-sm text-neutral-700" role="alert">
      <h1 className="text-xl font-semibold text-neutral-950">{title}</h1>
      {children}
    </div>
  )
}
