'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { getStaff } from '@/lib/auth'
import { createClient } from '@/lib/supabase/server'
import { constraintError, dbErrorMessage } from '@/lib/errors'
import { isStatus, type RegistrationStatus } from '@/lib/registrations'
import type { MessageKey } from '@/lib/messages'
import type { Result } from '../actions'

/**
 * Server actions for the payment loop screens: Approvals, Review,
 * Registrations, the attendee record and Messages. Every write is an RPC
 * (CLAUDE.md rule 1) except message_templates, which managers may write.
 */

const uuid = z.uuid()

type DbError = { message?: string | null; details?: string | null; code?: string | null } | null

function fail(error: DbError) {
  const c = constraintError(error)
  return { ok: false as const, error: dbErrorMessage(error), code: error?.message ?? undefined, field: c?.field }
}

function touch(eventId: string) {
  revalidatePath(`/admin/events/${eventId}`, 'layout')
}

function bad(): { ok: false; error: string } {
  return { ok: false, error: 'Something went wrong. Refresh and try again.' }
}

// ---- Approvals ------------------------------------------------------------

export async function decideRegistration(
  eventId: string,
  registrationId: string,
  approve: boolean,
  reason?: string,
): Promise<Result> {
  if (!uuid.safeParse(registrationId).success) return bad()
  await getStaff()
  const supabase = await createClient()
  const { error } = await supabase.rpc('approve_registration', {
    p_registration_id: registrationId,
    p_approve: approve,
    p_reason: reason?.trim() || undefined,
  })
  if (error) return fail(error)
  touch(eventId)
  return { ok: true }
}

// ---- Review -----------------------------------------------------------------

export async function reviewProof(
  eventId: string,
  proofId: string,
  accept: boolean,
  reason?: string,
): Promise<Result & { code?: string }> {
  if (!uuid.safeParse(proofId).success) return bad()
  await getStaff()
  const supabase = await createClient()
  const { error } = await supabase.rpc('review_pop', {
    p_proof_id: proofId,
    p_accept: accept,
    p_reason: reason?.trim() || undefined,
  })
  if (error) return fail(error)
  touch(eventId)
  return { ok: true }
}

/** Short-lived link to a proof file (managers can read proofs of their events). */
export async function proofUrl(path: string): Promise<Result<{ url: string }>> {
  await getStaff()
  const supabase = await createClient()
  const { data, error } = await supabase.storage.from('pop').createSignedUrl(path, 120)
  if (error || !data) return { ok: false, error: 'This file couldn’t be loaded.' }
  return { ok: true, data: { url: data.signedUrl } }
}

// ---- Attendee record ----------------------------------------------------------

export async function cancelRegistration(eventId: string, registrationId: string): Promise<Result> {
  if (!uuid.safeParse(registrationId).success) return bad()
  await getStaff()
  const supabase = await createClient()
  const { error } = await supabase.rpc('cancel_registration', { p_registration_id: registrationId })
  if (error) return fail(error)
  touch(eventId)
  return { ok: true }
}

export async function resendTicket(eventId: string, registrationId: string): Promise<Result> {
  if (!uuid.safeParse(registrationId).success) return bad()
  await getStaff()
  const supabase = await createClient()
  const { error } = await supabase.rpc('resend_ticket', { p_registration_id: registrationId })
  if (error) return fail(error)
  touch(eventId)
  return { ok: true }
}

export async function messageAttendee(
  eventId: string,
  registrationId: string,
  subject: string,
  body: string,
): Promise<Result> {
  if (!uuid.safeParse(registrationId).success) return bad()
  await getStaff()
  const supabase = await createClient()
  const { error } = await supabase.rpc('message_attendee', {
    p_registration_id: registrationId,
    p_subject: subject,
    p_body: body,
  })
  if (error) return fail(error)
  touch(eventId)
  return { ok: true }
}

export async function addNote(eventId: string, registrationId: string, body: string): Promise<Result> {
  if (!uuid.safeParse(registrationId).success) return bad()
  await getStaff()
  const supabase = await createClient()
  const { error } = await supabase.rpc('add_registration_note', { p_registration_id: registrationId, p_body: body })
  if (error) return fail(error)
  touch(eventId)
  return { ok: true }
}

export async function answerFileUrl(path: string): Promise<Result<{ url: string }>> {
  await getStaff()
  const supabase = await createClient()
  const { data, error } = await supabase.storage.from('answers').createSignedUrl(path, 120)
  if (error || !data) return { ok: false, error: 'This file couldn’t be loaded.' }
  return { ok: true, data: { url: data.signedUrl } }
}

// ---- Registrations: CSV ---------------------------------------------------------

const RISKY = /^[=+\-@\t\r]/

function cell(value: unknown): string {
  let s: string
  if (value === null || value === undefined) s = ''
  else if (Array.isArray(value)) s = value.map(String).join(', ')
  else if (typeof value === 'boolean') s = value ? 'Yes' : 'No'
  else s = String(value)
  // Attendee-typed text: never let a spreadsheet read it as a formula.
  if (RISKY.test(s)) s = `'${s}`
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export async function exportCsv(
  eventId: string,
  status: string | null,
): Promise<Result<{ filename: string; csv: string }>> {
  if (!uuid.safeParse(eventId).success) return bad()
  await getStaff()
  const supabase = await createClient()
  const [{ data: rows, error }, { data: questions }, { data: event }] = await Promise.all([
    supabase.rpc('export_registrations', { p_event_id: eventId }),
    supabase.from('event_questions').select('label').eq('event_id', eventId).order('sort_order'),
    supabase.from('events').select('slug').eq('id', eventId).single(),
  ])
  if (error || !rows) return fail(error)

  const filter: RegistrationStatus | null = isStatus(status) ? status : null
  const labels = (questions ?? []).map((q) => q.label)
  const header = [
    'Ref', 'Status', 'Name', 'Email', 'WhatsApp', 'Date of birth', 'Gender', 'Home church', 'Meal package',
    'Bus', 'Accommodation', 'Bed', 'Amount paid (BWP)', 'Walk-in', 'Registered', ...labels,
  ]
  const lines = rows
    .filter((r) => !filter || r.status === filter)
    .map((r) => {
      const answers = (r.answers ?? {}) as Record<string, unknown>
      return [
        r.reg_number, r.status, r.full_name, r.email, r.whatsapp, r.date_of_birth, r.gender, r.home_church,
        r.meal_package, r.bus, r.accommodation, r.bed, Number(r.amount_paid).toFixed(2), r.walk_in,
        r.registered_at, ...labels.map((l) => answers[l]),
      ]
        .map(cell)
        .join(',')
    })
  const csv = '﻿' + [header.map(cell).join(','), ...lines].join('\r\n') + '\r\n'
  const stamp = new Date().toISOString().slice(0, 10)
  return { ok: true, data: { filename: `${event?.slug ?? 'registrations'}-${filter ?? 'all'}-${stamp}.csv`, csv } }
}

// ---- Messages --------------------------------------------------------------------

const templateSchema = z.object({
  subject: z.string().trim().min(1, 'Add a subject.').max(200),
  body: z.string().trim().min(1, 'Write the message.').max(5000),
})

/** Saves the event's copy of a template (inserting it on first edit). */
export async function saveTemplate(
  eventId: string,
  key: MessageKey,
  values: { subject: string; body: string; autoSend: boolean },
): Promise<Result> {
  const parsed = templateSchema.safeParse(values)
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message }
  await getStaff()
  const supabase = await createClient()
  const row = { subject: parsed.data.subject, body: parsed.data.body, auto_send: values.autoSend }
  const { data: existing } = await supabase
    .from('message_templates')
    .select('id')
    .eq('event_id', eventId)
    .eq('key', key)
    .eq('channel', 'email')
    .maybeSingle()
  const { error } = existing
    ? await supabase.from('message_templates').update(row).eq('id', existing.id)
    : await supabase.from('message_templates').insert({ ...row, event_id: eventId, key, channel: 'email' })
  if (error) return fail(error)
  touch(eventId)
  return { ok: true }
}

/** The On/Off switch: copies the default on first change. */
export async function setAutoSend(
  eventId: string,
  key: MessageKey,
  template: { subject: string; body: string },
  on: boolean,
): Promise<Result> {
  return saveTemplate(eventId, key, { ...template, autoSend: on })
}

export async function resetTemplate(eventId: string, key: MessageKey): Promise<Result> {
  await getStaff()
  const supabase = await createClient()
  const { error } = await supabase
    .from('message_templates')
    .delete()
    .eq('event_id', eventId)
    .eq('key', key)
    .eq('channel', 'email')
  if (error) return fail(error)
  touch(eventId)
  return { ok: true }
}

export async function setReminderHours(eventId: string, hours: number): Promise<Result> {
  if (!Number.isInteger(hours) || hours < 1 || hours > 168) return { ok: false, error: 'Enter between 1 and 168 hours.' }
  await getStaff()
  const supabase = await createClient()
  const { error } = await supabase.rpc('update_event_settings', {
    p_event_id: eventId,
    p_changes: { reminder_hours: hours },
  })
  if (error) return fail(error)
  touch(eventId)
  return { ok: true }
}

const statusList = z.array(z.string().refine(isStatus)).min(1)

export async function countRecipients(eventId: string, statuses: string[]): Promise<number> {
  if (!statusList.safeParse(statuses).success) return 0
  await getStaff()
  const supabase = await createClient()
  const { data } = await supabase.rpc('broadcast_recipients', {
    p_event_id: eventId,
    p_statuses: statuses as RegistrationStatus[],
  })
  return data ?? 0
}

export async function sendBroadcast(
  eventId: string,
  statuses: string[],
  subject: string,
  body: string,
): Promise<Result<{ count: number }>> {
  if (!statusList.safeParse(statuses).success) return { ok: false, error: 'Choose who gets this message.' }
  await getStaff()
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('send_broadcast', {
    p_event_id: eventId,
    p_statuses: statuses as RegistrationStatus[],
    p_subject: subject,
    p_body: body,
  })
  if (error) return fail(error)
  touch(eventId)
  return { ok: true, data: { count: data ?? 0 } }
}

// ---- Overview ------------------------------------------------------------------------

export async function sendRemindersNow(eventId: string): Promise<Result<{ count: number }>> {
  await getStaff()
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('send_payment_reminders_now', { p_event_id: eventId })
  if (error) return fail(error)
  touch(eventId)
  return { ok: true, data: { count: data ?? 0 } }
}
