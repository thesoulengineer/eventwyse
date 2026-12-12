'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { getStaff, requireSuperAdmin } from '@/lib/auth'
import { createClient } from '@/lib/supabase/server'
import { constraintError, dbErrorMessage } from '@/lib/errors'
import { basicsSchema, toColumns, type BasicsValues } from '@/lib/event-form'
import { fromLocalDate } from '@/lib/datetime'
import type { EventPhase } from '@/lib/roles'
import type { Database, Json } from '@/types/supabase'

export type Result<T = undefined> =
  | ({ ok: true } & (T extends undefined ? { data?: undefined } : { data: T }))
  | { ok: false; error: string; field?: string }

type QuestionType = Database['public']['Enums']['question_type']

const uuid = z.uuid()

function fail(error: { message?: string | null; details?: string | null; code?: string | null } | null, field?: string) {
  const c = constraintError(error)
  return { ok: false as const, error: dbErrorMessage(error), field: c?.field ?? field }
}

function touch(eventId: string) {
  revalidatePath(`/admin/events/${eventId}`, 'layout')
  revalidatePath('/admin')
}

// ---------------------------------------------------------------------------
// Basics & payment (wizard step 1, Settings)
// ---------------------------------------------------------------------------

/**
 * Saves step 1 / Settings. Super admins write the row directly (column grants);
 * organisers go through update_event_settings, which refuses payment fields.
 * With no eventId, creates the draft and returns its id.
 */
export async function saveBasics(eventId: string | null, values: BasicsValues): Promise<Result<{ id: string }>> {
  const staff = await getStaff()
  const parsed = basicsSchema.safeParse(values)
  if (!parsed.success) {
    const i = parsed.error.issues[0]
    return { ok: false, error: i.message, field: String(i.path[0]) }
  }
  const supabase = await createClient()
  const isSuper = staff.role === 'super_admin'

  if (!eventId) {
    if (!isSuper) return { ok: false, error: dbErrorMessage({ message: 'FORBIDDEN' }) }
    const { data, error } = await supabase
      .from('events')
      .insert(toColumns(values, { payment: true }))
      .select('id')
      .single()
    if (error || !data) return fail(error)
    revalidatePath('/admin')
    return { ok: true, data: { id: data.id } }
  }

  if (!uuid.safeParse(eventId).success) return { ok: false, error: dbErrorMessage({ message: 'EVENT_NOT_FOUND' }) }

  if (isSuper) {
    const cols = toColumns(values, { payment: true }) as Partial<ReturnType<typeof toColumns>>
    // The slug is locked once the event has left draft: only send it when it changed.
    const { data: current } = await supabase.from('events').select('slug').eq('id', eventId).single()
    if (current?.slug === cols.slug) delete cols.slug
    const { error } = await supabase.from('events').update(cols).eq('id', eventId)
    if (error) return fail(error)
  } else {
    const { slug: _slug, ...changes } = toColumns(values, { payment: false })
    void _slug
    const { error } = await supabase.rpc('update_event_settings', { p_event_id: eventId, p_changes: changes as Json })
    if (error) return fail(error)
  }
  touch(eventId)
  return { ok: true, data: { id: eventId } }
}

/** Live check for the public link (super admins; RLS hides other drafts). */
export async function checkSlug(slug: string, eventId: string | null): Promise<boolean | null> {
  await requireSuperAdmin()
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('slug_available', {
    p_slug: slug,
    ...(eventId ? { p_event_id: eventId } : {}),
  })
  return error ? null : Boolean(data)
}

/** Cover and logo: the browser uploads to event-media, then this stores the path. */
export async function setEventImage(eventId: string, kind: 'cover' | 'logo', path: string | null): Promise<Result> {
  const staff = await getStaff()
  if (path && !path.startsWith(`${eventId}/`)) return { ok: false, error: dbErrorMessage({ message: 'INVALID_STORAGE_PATH' }) }
  const supabase = await createClient()
  const change = kind === 'cover' ? { cover_path: path } : { logo_path: path }
  const { error } =
    staff.role === 'super_admin'
      ? await supabase.from('events').update(change).eq('id', eventId)
      : await supabase.rpc('update_event_settings', { p_event_id: eventId, p_changes: change })
  if (error) return fail(error)
  touch(eventId)
  return { ok: true }
}

// ---------------------------------------------------------------------------
// Registration form (wizard step 2). Super admins write event_questions directly.
// ---------------------------------------------------------------------------

const CHOICE_TYPES: QuestionType[] = ['single_choice', 'multiple_choice']

const QUESTION_DEFAULT_LABEL: Record<QuestionType, string> = {
  short_text: 'New question',
  long_text: 'New question',
  single_choice: 'New question',
  multiple_choice: 'New question',
  yes_no: 'New yes / no question',
  date: 'New date question',
  number: 'New number question',
  file: 'Upload a file',
}

export async function addQuestion(eventId: string, type: QuestionType): Promise<Result<{ id: string }>> {
  await requireSuperAdmin()
  const supabase = await createClient()
  const { data: last } = await supabase
    .from('event_questions')
    .select('sort_order')
    .eq('event_id', eventId)
    .order('sort_order', { ascending: false })
    .limit(1)
    .maybeSingle()
  const { data, error } = await supabase
    .from('event_questions')
    .insert({
      event_id: eventId,
      type,
      label: QUESTION_DEFAULT_LABEL[type],
      options: CHOICE_TYPES.includes(type) ? ['Option 1', 'Option 2'] : null,
      required: false,
      sort_order: (last?.sort_order ?? 0) + 1,
    })
    .select('id')
    .single()
  if (error || !data) return fail(error)
  touch(eventId)
  return { ok: true, data: { id: data.id } }
}

const questionPatch = z
  .object({
    label: z.string().trim().min(1, 'Enter the question.').max(120, 'Keep the question under 120 characters.'),
    help_text: z.string().max(300).nullable(),
    type: z.enum(['short_text', 'long_text', 'single_choice', 'multiple_choice', 'yes_no', 'date', 'number', 'file']),
    options: z.array(z.string().trim().min(1, 'Options can’t be blank.').max(80)).nullable(),
    required: z.boolean(),
    is_dietary: z.boolean(),
    show_if: z.object({ question_id: z.uuid(), equals: z.union([z.string(), z.boolean()]) }).nullable(),
  })
  .partial()

export async function updateQuestion(
  eventId: string,
  questionId: string,
  patch: z.input<typeof questionPatch>,
): Promise<Result> {
  await requireSuperAdmin()
  const parsed = questionPatch.safeParse(patch)
  if (!parsed.success) {
    const i = parsed.error.issues[0]
    return { ok: false, error: i.message, field: String(i.path[0]) }
  }
  const p = parsed.data
  if (p.options && p.options.length < 2) return { ok: false, error: 'Add at least two options.', field: 'options' }
  if (p.options && new Set(p.options.map((o) => o.toLowerCase())).size !== p.options.length)
    return { ok: false, error: 'Each option must be different.', field: 'options' }
  const supabase = await createClient()

  // Only one question per event feeds the kitchen totals: turning it on here turns it off elsewhere.
  if (p.is_dietary) {
    const { error } = await supabase
      .from('event_questions')
      .update({ is_dietary: false })
      .eq('event_id', eventId)
      .eq('is_dietary', true)
      .neq('id', questionId)
    if (error) return fail(error)
  }
  const { error } = await supabase
    .from('event_questions')
    .update(p as Database['public']['Tables']['event_questions']['Update'])
    .eq('id', questionId)
    .eq('event_id', eventId)
  if (error) return fail(error)
  touch(eventId)
  return { ok: true }
}

export async function deleteQuestion(eventId: string, questionId: string): Promise<Result> {
  await requireSuperAdmin()
  const supabase = await createClient()
  // Later questions that only show for this one would point at nothing: show them always.
  const { error: e1 } = await supabase
    .from('event_questions')
    .update({ show_if: null })
    .eq('event_id', eventId)
    .filter('show_if->>question_id', 'eq', questionId)
  if (e1) return fail(e1)
  const { error } = await supabase.from('event_questions').delete().eq('id', questionId).eq('event_id', eventId)
  if (error) return fail(error)
  touch(eventId)
  return { ok: true }
}

export async function reorderQuestions(eventId: string, ids: string[]): Promise<Result> {
  await requireSuperAdmin()
  const supabase = await createClient()
  const { error } = await supabase.rpc('reorder_event_questions', { p_event_id: eventId, p_ids: ids })
  if (error) return fail(error)
  touch(eventId)
  return { ok: true }
}

// ---------------------------------------------------------------------------
// Organisers & publish (wizard step 5)
// ---------------------------------------------------------------------------

export async function setAssigned(eventId: string, profileId: string, assigned: boolean): Promise<Result> {
  await requireSuperAdmin()
  const supabase = await createClient()
  const { error } = assigned
    ? await supabase.from('event_staff').insert({ event_id: eventId, profile_id: profileId })
    : await supabase.from('event_staff').delete().eq('event_id', eventId).eq('profile_id', profileId)
  if (error && error.code !== '23505') return fail(error)
  touch(eventId)
  revalidatePath('/admin/people')
  return { ok: true }
}

/**
 * Publish now (set_event_phase → registration_open) or on a date (stores
 * registration_opens_at; pg_cron opens it). Super admin only (decision D9).
 */
export async function publishEvent(eventId: string, opensOn: string | null): Promise<Result<{ scheduled: boolean }>> {
  await requireSuperAdmin()
  const supabase = await createClient()
  const opensAt = fromLocalDate(opensOn)
  if (opensAt && new Date(opensAt).getTime() > Date.now()) {
    const { error } = await supabase.from('events').update({ registration_opens_at: opensAt }).eq('id', eventId)
    if (error) return fail(error)
    touch(eventId)
    return { ok: true, data: { scheduled: true } }
  }
  const { error: e1 } = await supabase.from('events').update({ registration_opens_at: null }).eq('id', eventId)
  if (e1) return fail(e1)
  const { error } = await supabase.rpc('set_event_phase', { p_event_id: eventId, p_phase: 'registration_open' })
  if (error) return fail(error)
  touch(eventId)
  return { ok: true, data: { scheduled: false } }
}

// ---------------------------------------------------------------------------
// Phases (Overview)
// ---------------------------------------------------------------------------

export async function changePhase(eventId: string, phase: EventPhase, notify = false): Promise<Result> {
  await getStaff()
  const supabase = await createClient()
  const { error } = await supabase.rpc('set_event_phase', { p_event_id: eventId, p_phase: phase, p_notify: notify })
  if (error) return fail(error)
  touch(eventId)
  return { ok: true }
}
