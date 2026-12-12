'use server'

import { redirect } from 'next/navigation'
import { headers } from 'next/headers'
import { createClient } from '@/lib/supabase/server'
import { dbErrorMessage } from '@/lib/errors'

function back(path: string, error: string): never {
  redirect(`${path}${path.includes('?') ? '&' : '?'}error=${encodeURIComponent(error)}`)
}

export async function devSignUp(formData: FormData) {
  const supabase = await createClient()
  const origin = (await headers()).get('origin') ?? process.env.NEXT_PUBLIC_SITE_URL
  const { data, error } = await supabase.auth.signUp({
    email: String(formData.get('email')),
    password: String(formData.get('password')),
    options: {
      data: { full_name: String(formData.get('full_name') ?? '') },
      emailRedirectTo: `${origin}/dev/auth/callback`,
    },
  })
  if (error) back('/dev', error.message)
  redirect(data.session ? '/dev' : '/dev?sent=1')
}

export async function devSignIn(formData: FormData) {
  const supabase = await createClient()
  const { error } = await supabase.auth.signInWithPassword({
    email: String(formData.get('email')),
    password: String(formData.get('password')),
  })
  if (error) back('/dev', error.message)
  redirect('/dev')
}

export async function devSignOut() {
  const supabase = await createClient()
  await supabase.auth.signOut()
  redirect('/dev')
}

export async function devHoldSeat(eventId: string, formData: FormData) {
  const supabase = await createClient()
  const { data: questions } = await supabase
    .from('event_questions')
    .select('id, type')
    .eq('event_id', eventId)

  const answers: Record<string, unknown> = {}
  for (const q of questions ?? []) {
    const key = `q_${q.id}`
    if (q.type === 'multiple_choice') {
      const values = formData.getAll(key).map(String)
      if (values.length) answers[q.id] = values
      continue
    }
    const raw = String(formData.get(key) ?? '').trim()
    if (!raw) continue
    if (q.type === 'yes_no') answers[q.id] = raw === 'yes'
    else if (q.type === 'number') answers[q.id] = Number(raw)
    else answers[q.id] = raw
  }

  const church = String(formData.get('home_church') ?? '')
  const details = {
    full_name: String(formData.get('full_name') ?? ''),
    whatsapp: String(formData.get('whatsapp') ?? ''),
    date_of_birth: String(formData.get('date_of_birth') ?? ''),
    gender: String(formData.get('gender') ?? ''),
    home_church: church === '__other' ? String(formData.get('home_church_other') ?? '') : church,
    guardian_name: String(formData.get('guardian_name') ?? ''),
    guardian_phone: String(formData.get('guardian_phone') ?? ''),
  }

  const optional = (name: string) => (String(formData.get(name) ?? '') || undefined)
  const { error } = await supabase.rpc('hold_seat', {
    p_event_id: eventId,
    p_details: details,
    p_answers: answers as never,
    p_meal_package_id: optional('meal_package_id'),
    p_wants_bus: formData.get('wants_bus') === 'on',
    p_accommodation_option_id: optional('accommodation_option_id'),
  })
  if (error) back(`/dev/events/${eventId}`, `${error.message}: ${dbErrorMessage(error)}`)
  redirect('/dev/registrations')
}

export async function devSubmitProof(paymentId: string, formData: FormData) {
  const supabase = await createClient()
  const file = formData.get('file')
  if (!(file instanceof File) || file.size === 0) back('/dev/registrations', 'Choose a file.')

  const { data: payment } = await supabase
    .from('payments')
    .select('id, registration_id, registrations(event_id)')
    .eq('id', paymentId)
    .single()
  if (!payment) back('/dev/registrations', 'Payment not found.')

  const eventId = (payment.registrations as { event_id: string }).event_id
  const safe = file.name.replace(/[^A-Za-z0-9._-]/g, '_')
  const path = `${eventId}/${payment.registration_id}/${Date.now()}-${safe}`
  const upload = await supabase.storage.from('pop').upload(path, file, { contentType: file.type })
  if (upload.error) back('/dev/registrations', `Upload failed: ${upload.error.message}`)

  const { error } = await supabase.rpc('submit_pop', { p_payment_id: paymentId, p_storage_path: path })
  if (error) back('/dev/registrations', `${error.message}: ${dbErrorMessage(error)}`)
  redirect('/dev/registrations?submitted=1')
}

export async function devCancel(registrationId: string) {
  const supabase = await createClient()
  const { error } = await supabase.rpc('cancel_registration', { p_registration_id: registrationId })
  if (error) back('/dev/registrations', `${error.message}: ${dbErrorMessage(error)}`)
  redirect('/dev/registrations')
}
