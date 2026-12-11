'use server'

import { revalidatePath } from 'next/cache'
import { render } from '@react-email/components'
import { z } from 'zod'
import { requireSuperAdmin } from '@/lib/auth'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { sendEmail } from '@/lib/email'
import { dbErrorMessage } from '@/lib/errors'
import { ROLE_LABEL } from '@/lib/roles'
import { firstName } from '@/lib/format'
import { StaffInviteEmail, staffInviteText } from '@/emails/staff-invite'

export type ActionResult = { ok: true; message?: string } | { ok: false; error: string; field?: string }

const roleSchema = z.enum(['super_admin', 'organiser', 'checkin'])

const inviteSchema = z.object({
  email: z.string().trim().toLowerCase().email('Enter a valid email address.'),
  role: roleSchema,
  eventIds: z.array(z.uuid()),
  stations: z.array(z.string()),
})

/** Create the invite (RPC, as the super admin) and email the link. */
export async function inviteStaff(input: z.input<typeof inviteSchema>): Promise<ActionResult> {
  const staff = await requireSuperAdmin()
  const parsed = inviteSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message, field: 'email' }
  const { email, role, eventIds, stations } = parsed.data

  const supabase = await createClient()
  const { data, error } = await supabase.rpc('create_staff_invite', {
    p_email: email,
    p_role: role,
    p_event_ids: eventIds,
    p_stations: stations,
  })
  if (error || !data?.[0]) return { ok: false, error: dbErrorMessage(error, { email }), field: fieldFor(error?.message) }
  const invite = data[0]

  const { data: events } = eventIds.length
    ? await supabase.from('events').select('title, starts_at').in('id', eventIds).order('starts_at')
    : { data: [] as { title: string }[] }

  // Production sets NEXT_PUBLIC_SITE_URL; Vercel previews use their branch URL.
  const site =
    process.env.NEXT_PUBLIC_SITE_URL ??
    (process.env.VERCEL_BRANCH_URL ? `https://${process.env.VERCEL_BRANCH_URL}` : 'http://127.0.0.1:3000')
  const props = {
    inviterName: firstName(staff.name) || 'Your admin',
    roleLabel: ROLE_LABEL[role],
    eventNames: (events ?? []).map((e) => e.title),
    url: `${site}/admin/invite?token=${invite.token}`,
    hasAccount: invite.has_account,
  }
  try {
    await sendEmail({
      to: email,
      subject: `${props.inviterName} invited you to Sedibeng Events`,
      html: await render(StaffInviteEmail(props)),
      text: staffInviteText(props),
    })
  } catch (e) {
    console.error('Invite email failed', e)
    revalidatePath('/admin/people')
    return { ok: false, error: `The invite was saved but the email didn’t send. Use Resend invite to try again.` }
  }

  revalidatePath('/admin/people')
  revalidatePath('/admin')
  return { ok: true, message: `Invite sent to ${email}.` }
}

function fieldFor(code?: string | null) {
  if (code === 'EVENT_REQUIRED') return 'events'
  if (code === 'STATION_REQUIRED' || code === 'INVALID_STATION') return 'stations'
  return 'email'
}

const accessSchema = z.object({
  profileId: z.uuid(),
  role: roleSchema,
  eventIds: z.array(z.uuid()),
  stations: z.array(z.string()),
})

/** Edit sheet "Save": role first (set_staff_role), then events and stations (set_event_staff). */
export async function updateAccess(input: z.input<typeof accessSchema>): Promise<ActionResult> {
  await requireSuperAdmin()
  const parsed = accessSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: 'Something went wrong. Try again.' }
  const { profileId, role, eventIds, stations } = parsed.data
  const supabase = await createClient()

  const { data: current } = await supabase.from('profiles').select('staff_role').eq('id', profileId).single()
  if (current?.staff_role !== role) {
    const { error } = await supabase.rpc('set_staff_role', { p_user_id: profileId, p_role: role })
    if (error) return { ok: false, error: dbErrorMessage(error) }
  }
  const { error } = await supabase.rpc('set_event_staff', {
    p_profile_id: profileId,
    p_event_ids: role === 'super_admin' ? [] : eventIds,
    p_stations: role === 'checkin' ? stations : [],
  })
  if (error) return { ok: false, error: dbErrorMessage(error), field: fieldFor(error.message) }

  revalidatePath('/admin/people')
  revalidatePath('/admin')
  return { ok: true, message: 'Access updated.' }
}

/** Remove staff access entirely (set_staff_role null also clears assignments). */
export async function removeAccess(profileId: string): Promise<ActionResult> {
  await requireSuperAdmin()
  const supabase = await createClient()
  const { error } = await supabase.rpc('set_staff_role', { p_user_id: profileId, p_role: null as never })
  if (error) return { ok: false, error: dbErrorMessage(error) }
  revalidatePath('/admin/people')
  return { ok: true, message: 'Staff access removed.' }
}

/** Remove from one event: super admins may delete event_staff rows directly (RLS). */
export async function removeFromEvent(profileId: string, eventId: string): Promise<ActionResult> {
  await requireSuperAdmin()
  const supabase = await createClient()
  const { error } = await supabase.from('event_staff').delete().eq('profile_id', profileId).eq('event_id', eventId)
  if (error) return { ok: false, error: dbErrorMessage(error) }
  revalidatePath('/admin/people')
  return { ok: true, message: 'Removed from the event.' }
}

export async function revokeInvite(inviteId: string): Promise<ActionResult> {
  await requireSuperAdmin()
  const supabase = await createClient()
  const { error } = await supabase.rpc('revoke_staff_invite', { p_invite_id: inviteId })
  if (error) return { ok: false, error: dbErrorMessage(error) }
  revalidatePath('/admin/people')
  return { ok: true, message: 'Invite revoked.' }
}

/** Resend: a fresh invite with the same access replaces the old one (create_staff_invite revokes it). */
export async function resendInvite(input: z.input<typeof inviteSchema>): Promise<ActionResult> {
  return inviteStaff(input)
}

/**
 * Decision D1b. log_authenticator_reset runs with the caller's own session, so
 * only a real super admin (aal2) gets past it; then the factors are deleted
 * with the service role. The person sets up a new authenticator at next sign-in.
 */
export async function resetAuthenticator(profileId: string): Promise<ActionResult> {
  await requireSuperAdmin()
  const supabase = await createClient()
  const { error } = await supabase.rpc('log_authenticator_reset', { p_user_id: profileId })
  if (error) return { ok: false, error: dbErrorMessage(error) }

  const admin = createAdminClient()
  const { data, error: listError } = await admin.auth.admin.mfa.listFactors({ userId: profileId })
  if (listError) return { ok: false, error: 'Something went wrong. Try again.' }
  for (const f of data.factors) {
    const { error: delError } = await admin.auth.admin.mfa.deleteFactor({ userId: profileId, id: f.id })
    if (delError) return { ok: false, error: 'Something went wrong. Try again.' }
  }
  revalidatePath('/admin/people')
  return { ok: true, message: 'Authenticator reset. They’ll set up a new one next time they sign in.' }
}
