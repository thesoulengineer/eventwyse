'use server'

import { revalidatePath } from 'next/cache'
import { render } from '@react-email/components'
import { z } from 'zod'
import { getStaff, requireSuperAdmin } from '@/lib/auth'
import { createClient } from '@/lib/supabase/server'
import { constraintError, dbErrorMessage } from '@/lib/errors'
import { fromLocalInput } from '@/lib/datetime'
import { sendEmail } from '@/lib/email'
import { firstName } from '@/lib/format'
import { ROLE_LABEL } from '@/lib/roles'
import { eventDays, defaultSlots, DEFAULT_PACKAGES, type Meal } from '@/lib/add-ons'
import { StaffInviteEmail, staffInviteText } from '@/emails/staff-invite'
import type { Database } from '@/types/supabase'
import type { Result } from '../actions'

/**
 * Slice 4 writes. Meal and accommodation setup tables, transport_enabled and
 * bus_price are written directly by super admins (RLS); buses and held seats
 * by managers. Seats, beds, badge roles, seat switches and conductor invites
 * go through RPCs (CLAUDE.md rule 1).
 */

type DbError = { message?: string | null; details?: string | null; code?: string | null } | null
type GenderRule = Database['public']['Enums']['gender_rule']
type BadgeRole = Database['public']['Enums']['badge_role']

const uuid = z.uuid()

function fail(error: DbError, field?: string) {
  const c = constraintError(error)
  return { ok: false as const, error: dbErrorMessage(error), field: c?.field ?? field }
}
function bad(): { ok: false; error: string } {
  return { ok: false, error: 'Something went wrong. Refresh and try again.' }
}
function touch(eventId: string) {
  revalidatePath(`/admin/events/${eventId}`, 'layout')
}

// ---------------------------------------------------------------------------
// Add-ons close (steps 3 and 4 share it). The end of the chosen day, Gaborone.
// ---------------------------------------------------------------------------
export async function setAddOnsClose(eventId: string, date: string | null): Promise<Result> {
  await requireSuperAdmin()
  if (!uuid.safeParse(eventId).success) return bad()
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ok: false, error: 'Enter a date.', field: 'add_ons_close_at' }
  const supabase = await createClient()
  const { error } = await supabase
    .from('events')
    .update({ add_ons_close_at: date ? fromLocalInput(`${date}T23:59`) : null })
    .eq('id', eventId)
  if (error) return fail(error, 'add_ons_close_at')
  touch(eventId)
  return { ok: true }
}

// ---------------------------------------------------------------------------
// Catering setup (wizard step 3). Super admins.
// ---------------------------------------------------------------------------

/** On: create the default slots and four packages. Off: remove them all. */
export async function setMealsOffered(eventId: string, on: boolean): Promise<Result> {
  await requireSuperAdmin()
  if (!uuid.safeParse(eventId).success) return bad()
  const supabase = await createClient()

  if (!on) {
    const { error } = await supabase.from('meal_packages').delete().eq('event_id', eventId)
    if (error) return fail(error)
    const { error: e2 } = await supabase.from('meal_slots').delete().eq('event_id', eventId)
    if (e2) return fail(e2)
    touch(eventId)
    return { ok: true }
  }

  const { data: event } = await supabase.from('events').select('starts_at, ends_at').eq('id', eventId).single()
  if (!event) return bad()
  const { count } = await supabase.from('meal_packages').select('id', { count: 'exact', head: true }).eq('event_id', eventId)
  if (count) return { ok: true }

  const days = eventDays(event.starts_at, event.ends_at)
  const { data: existing } = await supabase.from('meal_slots').select('id, day, meal').eq('event_id', eventId)
  let slots = existing ?? []
  if (!slots.length) {
    const { data, error } = await supabase
      .from('meal_slots')
      .insert(defaultSlots(days).map((s) => ({ event_id: eventId, ...s })))
      .select('id, day, meal')
    if (error) return fail(error)
    slots = data ?? []
  }

  const { data: packages, error } = await supabase
    .from('meal_packages')
    .insert(DEFAULT_PACKAGES.map((p, i) => ({ event_id: eventId, name: p.name, price: 0, sort_order: i + 1 })))
    .select('id, name')
  if (error) return fail(error)

  const links = (packages ?? []).flatMap((p) => {
    const def = DEFAULT_PACKAGES.find((d) => d.name === p.name)!
    return slots.filter((s) => def.includes(s.meal as Meal, s.day, days)).map((s) => ({ package_id: p.id, meal_slot_id: s.id }))
  })
  if (links.length) {
    const { error: e3 } = await supabase.from('meal_package_slots').insert(links)
    if (e3) return fail(e3)
  }
  touch(eventId)
  return { ok: true }
}

const mealSchema = z.enum(['breakfast', 'lunch', 'supper'])

/** A meal served or not, for the whole event (the grid's header cells). */
export async function setSlot(eventId: string, day: string, meal: Meal, on: boolean): Promise<Result> {
  await requireSuperAdmin()
  if (!uuid.safeParse(eventId).success || !/^\d{4}-\d{2}-\d{2}$/.test(day) || !mealSchema.safeParse(meal).success) return bad()
  const supabase = await createClient()
  const { error } = on
    ? await supabase.from('meal_slots').insert({ event_id: eventId, day, meal })
    : await supabase.from('meal_slots').delete().eq('event_id', eventId).eq('day', day).eq('meal', meal)
  if (error && error.code !== '23505') return fail(error)
  touch(eventId)
  return { ok: true }
}

/** Remove slots that fall outside the event's dates (after the dates changed). */
export async function removeSlots(eventId: string, ids: string[]): Promise<Result> {
  await requireSuperAdmin()
  if (!uuid.safeParse(eventId).success || !ids.every((i) => uuid.safeParse(i).success)) return bad()
  const supabase = await createClient()
  const { error } = await supabase.from('meal_slots').delete().eq('event_id', eventId).in('id', ids)
  if (error) return fail(error)
  touch(eventId)
  return { ok: true }
}

export async function addPackage(eventId: string): Promise<Result<{ id: string }>> {
  await requireSuperAdmin()
  if (!uuid.safeParse(eventId).success) return bad()
  const supabase = await createClient()
  const { data: rows } = await supabase.from('meal_packages').select('name, sort_order').eq('event_id', eventId)
  const names = new Set((rows ?? []).map((r) => r.name))
  let n = 1
  while (names.has(n === 1 ? 'New package' : `New package ${n}`)) n++
  const { data, error } = await supabase
    .from('meal_packages')
    .insert({
      event_id: eventId,
      name: n === 1 ? 'New package' : `New package ${n}`,
      price: 0,
      sort_order: Math.max(0, ...(rows ?? []).map((r) => r.sort_order)) + 1,
    })
    .select('id')
    .single()
  if (error || !data) return fail(error)
  touch(eventId)
  return { ok: true, data: { id: data.id } }
}

const packageSchema = z.object({
  name: z.string().trim().min(1, 'Enter a package name.').max(80),
  price: z.coerce.number({ error: 'Enter a price.' }).min(0, 'The price can’t be negative.').max(100000),
})

export async function updatePackage(eventId: string, packageId: string, values: { name: string; price: string | number }): Promise<Result> {
  await requireSuperAdmin()
  if (!uuid.safeParse(eventId).success || !uuid.safeParse(packageId).success) return bad()
  const parsed = packageSchema.safeParse(values)
  if (!parsed.success) {
    const i = parsed.error.issues[0]
    return { ok: false, error: i.message, field: String(i.path[0]) }
  }
  const supabase = await createClient()
  const { error } = await supabase.from('meal_packages').update(parsed.data).eq('id', packageId).eq('event_id', eventId)
  if (error) return fail(error)
  touch(eventId)
  return { ok: true }
}

export async function deletePackage(eventId: string, packageId: string): Promise<Result> {
  await requireSuperAdmin()
  if (!uuid.safeParse(eventId).success || !uuid.safeParse(packageId).success) return bad()
  const supabase = await createClient()
  const { error } = await supabase.from('meal_packages').delete().eq('id', packageId).eq('event_id', eventId)
  if (error) return fail(error)
  touch(eventId)
  return { ok: true }
}

export async function setPackageSlot(eventId: string, packageId: string, slotId: string, included: boolean): Promise<Result> {
  await requireSuperAdmin()
  if (![eventId, packageId, slotId].every((i) => uuid.safeParse(i).success)) return bad()
  const supabase = await createClient()
  const { error } = included
    ? await supabase.from('meal_package_slots').insert({ package_id: packageId, meal_slot_id: slotId })
    : await supabase.from('meal_package_slots').delete().eq('package_id', packageId).eq('meal_slot_id', slotId)
  if (error && error.code !== '23505') return fail(error)
  touch(eventId)
  return { ok: true }
}

export async function reorderPackages(eventId: string, ids: string[]): Promise<Result> {
  await requireSuperAdmin()
  if (!uuid.safeParse(eventId).success || !ids.every((i) => uuid.safeParse(i).success)) return bad()
  const supabase = await createClient()
  for (const [i, id] of ids.entries()) {
    const { error } = await supabase.from('meal_packages').update({ sort_order: i + 1 }).eq('id', id).eq('event_id', eventId)
    if (error) return fail(error)
  }
  touch(eventId)
  return { ok: true }
}

// ---------------------------------------------------------------------------
// Stay & travel (wizard step 4). Super admins.
// ---------------------------------------------------------------------------

const DEFAULT_OPTIONS: { name: string; gender_rule: GenderRule; capacity: number | null }[] = [
  { name: 'Dorm bed · women', gender_rule: 'women', capacity: null },
  { name: 'Dorm bed · men', gender_rule: 'men', capacity: null },
  { name: 'Not staying', gender_rule: 'none', capacity: null },
]

/** On: a starting set (two dorms and "Not staying"). Off: remove every option. */
export async function setAccommodationOffered(eventId: string, on: boolean): Promise<Result> {
  await requireSuperAdmin()
  if (!uuid.safeParse(eventId).success) return bad()
  const supabase = await createClient()
  if (!on) {
    const { error } = await supabase.from('accommodation_options').delete().eq('event_id', eventId)
    if (error) return fail(error)
  } else {
    const { count } = await supabase.from('accommodation_options').select('id', { count: 'exact', head: true }).eq('event_id', eventId)
    if (!count) {
      const { error } = await supabase
        .from('accommodation_options')
        .insert(DEFAULT_OPTIONS.map((o, i) => ({ event_id: eventId, ...o, price: 0, sort_order: i + 1 })))
      if (error) return fail(error)
    }
  }
  touch(eventId)
  return { ok: true }
}

const blockSchema = z.object({
  id: z.uuid().nullable(),
  name: z.string().trim().min(1, 'Every room needs a name.').max(60),
  capacity: z.coerce.number().int('Beds must be a whole number.').min(1, 'Every room needs at least 1 bed.').max(500),
})
const optionSchema = z.object({
  id: z.uuid().nullable(),
  name: z.string().trim().min(1, 'Enter a name.').max(80),
  price: z.coerce.number({ error: 'Enter a price.' }).min(0, 'The price can’t be negative.').max(100000),
  gender_rule: z.enum(['none', 'women', 'men', 'same_gender']),
  capacity: z.coerce.number().int().min(1, 'The limit must be at least 1.').max(10000).nullable(),
  blocks: z.array(blockSchema).max(200),
})
export type OptionInput = z.input<typeof optionSchema>

/** Saves an option and its rooms: new rooms are added, missing ones removed. */
export async function saveOption(eventId: string, input: OptionInput): Promise<Result<{ id: string }>> {
  await requireSuperAdmin()
  if (!uuid.safeParse(eventId).success) return bad()
  const parsed = optionSchema.safeParse(input)
  if (!parsed.success) {
    const i = parsed.error.issues[0]
    return { ok: false, error: i.message, field: i.path[0] === 'blocks' ? 'blocks' : String(i.path[0]) }
  }
  const { id, blocks, ...option } = parsed.data
  const names = blocks.map((b) => b.name.toLowerCase())
  if (new Set(names).size !== names.length) return { ok: false, error: 'Two rooms have the same name.', field: 'blocks' }

  const supabase = await createClient()
  let optionId = id
  if (optionId) {
    const { error } = await supabase.from('accommodation_options').update(option).eq('id', optionId).eq('event_id', eventId)
    if (error) return fail(error)
  } else {
    const { data: last } = await supabase
      .from('accommodation_options')
      .select('sort_order')
      .eq('event_id', eventId)
      .order('sort_order', { ascending: false })
      .limit(1)
      .maybeSingle()
    const { data, error } = await supabase
      .from('accommodation_options')
      .insert({ event_id: eventId, ...option, sort_order: (last?.sort_order ?? 0) + 1 })
      .select('id')
      .single()
    if (error || !data) return fail(error)
    optionId = data.id
  }

  const { data: current } = await supabase.from('accommodation_blocks').select('id').eq('option_id', optionId)
  const keep = new Set(blocks.filter((b) => b.id).map((b) => b.id))
  const gone = (current ?? []).filter((b) => !keep.has(b.id)).map((b) => b.id)
  if (gone.length) {
    // bed_assignments cascade on block delete: refuse while anyone sleeps there.
    const { count } = await supabase.from('bed_assignments').select('block_id', { count: 'exact', head: true }).in('block_id', gone)
    if (count) return { ok: false, error: 'Someone has a bed in a room you removed. Move them first.', field: 'blocks' }
    const { error } = await supabase.from('accommodation_blocks').delete().in('id', gone)
    if (error) return fail(error, 'blocks')
  }
  for (const [i, b] of blocks.entries()) {
    const row = { name: b.name, capacity: b.capacity, sort_order: i + 1 }
    const { error } = b.id
      ? await supabase.from('accommodation_blocks').update(row).eq('id', b.id).eq('option_id', optionId)
      : await supabase.from('accommodation_blocks').insert({ option_id: optionId, ...row })
    if (error) return fail(error, 'blocks')
  }
  touch(eventId)
  return { ok: true, data: { id: optionId } }
}

export async function deleteOption(eventId: string, optionId: string): Promise<Result> {
  await requireSuperAdmin()
  if (!uuid.safeParse(eventId).success || !uuid.safeParse(optionId).success) return bad()
  const supabase = await createClient()
  const { error } = await supabase.from('accommodation_options').delete().eq('id', optionId).eq('event_id', eventId)
  if (error) return fail(error)
  touch(eventId)
  return { ok: true }
}

export async function setTransport(eventId: string, values: { enabled: boolean; price: string | number }): Promise<Result> {
  await requireSuperAdmin()
  if (!uuid.safeParse(eventId).success) return bad()
  const price = Number(values.price)
  if (!Number.isFinite(price) || price < 0) return { ok: false, error: 'The price can’t be negative.', field: 'bus_price' }
  const supabase = await createClient()
  const { error } = await supabase
    .from('events')
    .update({ transport_enabled: values.enabled, bus_price: price })
    .eq('id', eventId)
  if (error) return fail(error, 'bus_price')
  touch(eventId)
  return { ok: true }
}

// ---------------------------------------------------------------------------
// Buses (managers)
// ---------------------------------------------------------------------------

const busSchema = z.object({
  name: z.string().trim().min(1, 'Enter a name.').max(40),
  plate: z.string().trim().max(20).optional().default(''),
  rows: z.coerce.number().int().min(4, 'Between 4 and 20 rows.').max(20, 'Between 4 and 20 rows.'),
  seats_left: z.coerce.number().int().min(1).max(3),
  seats_right: z.coerce.number().int().min(1).max(3),
  departs_at: z.string().optional().default(''),
  pickup_point: z.string().trim().max(120).optional().default(''),
  conductor_name: z.string().trim().max(80).optional().default(''),
  conductor_phone: z.string().trim().max(30).optional().default(''),
  held: z.array(z.number().int().min(1)).max(60),
  invite: z.boolean().default(false),
  conductor_email: z.string().trim().toLowerCase().optional().default(''),
})
export type BusInput = z.input<typeof busSchema>
export type BusResult = Result<{ id: string; inviteMessage?: string; inviteLink?: string }>

export async function saveBus(eventId: string, busId: string | null, input: BusInput): Promise<BusResult> {
  const staff = await getStaff()
  if (!uuid.safeParse(eventId).success || (busId && !uuid.safeParse(busId).success)) return bad()
  const parsed = busSchema.safeParse(input)
  if (!parsed.success) {
    const i = parsed.error.issues[0]
    return { ok: false, error: i.message, field: String(i.path[0]) }
  }
  const v = parsed.data
  if (v.invite && !z.email().safeParse(v.conductor_email).success) {
    return { ok: false, error: 'Enter a valid email address.', field: 'conductor_email' }
  }
  const seatCount = v.rows * (v.seats_left + v.seats_right)
  const held = [...new Set(v.held)].filter((n) => n <= seatCount)

  const row = {
    name: v.name,
    plate: v.plate || null,
    rows: v.rows,
    seats_left: v.seats_left,
    seats_right: v.seats_right,
    departs_at: v.departs_at ? fromLocalInput(v.departs_at) : null,
    pickup_point: v.pickup_point || null,
    conductor_name: v.conductor_name || null,
    conductor_phone: v.conductor_phone || null,
  }
  const supabase = await createClient()
  let id = busId
  if (id) {
    const { error } = await supabase.from('buses').update(row).eq('id', id).eq('event_id', eventId)
    if (error) return fail(error)
  } else {
    const { data, error } = await supabase.from('buses').insert({ event_id: eventId, ...row }).select('id').single()
    if (error || !data) return fail(error)
    id = data.id
  }

  // Held seats: replace the set. Taken seats can't be held (the plan disables them).
  const { data: taken } = await supabase.rpc('bus_seat_map', { p_bus_id: id })
  const takenSet = new Set((taken ?? []).filter((s) => s.state === 'taken' || s.state === 'mine').map((s) => s.seat_number))
  const { error: delErr } = await supabase.from('bus_held_seats').delete().eq('bus_id', id)
  if (delErr) return fail(delErr)
  const holds = held.filter((n) => !takenSet.has(n)).map((n) => ({ bus_id: id!, seat_number: n }))
  if (holds.length) {
    const { error } = await supabase.from('bus_held_seats').insert(holds)
    if (error) return fail(error)
  }
  touch(eventId)

  if (!v.invite) return { ok: true, data: { id } }
  const invited = await inviteConductor(eventId, id, v.conductor_email, staff.name)
  if (!invited.ok) {
    return { ok: true, data: { id, inviteMessage: `The bus was saved, but the invite wasn’t: ${invited.error}` } }
  }
  return { ok: true, data: { id, ...invited.data } }
}

async function inviteConductor(
  eventId: string,
  busId: string,
  email: string,
  inviter: string,
): Promise<Result<{ inviteMessage: string; inviteLink?: string }>> {
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('invite_conductor', { p_bus_id: busId, p_email: email })
  if (error || !data?.[0]) {
    if (error?.message === 'ALREADY_STAFF') return { ok: false, error: dbErrorMessage({ message: 'CONDUCTOR_ALREADY_STAFF' }, { email }) }
    return fail(error)
  }
  const invite = data[0]
  if (!invite.token) return { ok: true, data: { inviteMessage: `Added ${email} to this bus.` } }

  const [{ data: event }, { data: bus }] = await Promise.all([
    supabase.from('events').select('title').eq('id', eventId).single(),
    supabase.from('buses').select('name').eq('id', busId).single(),
  ])
  const site =
    process.env.NEXT_PUBLIC_SITE_URL ??
    (process.env.VERCEL_BRANCH_URL ? `https://${process.env.VERCEL_BRANCH_URL}` : 'http://127.0.0.1:3000')
  const url = `${site}/admin/invite?token=${invite.token}`
  const props = {
    inviterName: firstName(inviter) || 'Your organiser',
    roleLabel: `${ROLE_LABEL.checkin} · ${bus?.name ?? 'bus'} roll call`,
    eventNames: event ? [event.title] : [],
    url,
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
    console.error('Conductor invite email failed', e)
    return { ok: true, data: { inviteMessage: `The email didn’t send. Copy the invite link and send it to ${email} yourself.`, inviteLink: url } }
  }
  return { ok: true, data: { inviteMessage: `Invite sent to ${email}.` } }
}

export async function deleteBus(eventId: string, busId: string): Promise<Result> {
  await getStaff()
  if (!uuid.safeParse(eventId).success || !uuid.safeParse(busId).success) return bad()
  const supabase = await createClient()
  const { error } = await supabase.from('buses').delete().eq('id', busId).eq('event_id', eventId)
  if (error) return fail(error)
  touch(eventId)
  return { ok: true }
}

// ---------------------------------------------------------------------------
// Running add-ons (managers): seats, beds, badge roles, seat switches
// ---------------------------------------------------------------------------

export async function moveSeat(eventId: string, registrationId: string, busId: string, seat: number): Promise<Result> {
  await getStaff()
  if (![eventId, registrationId, busId].every((i) => uuid.safeParse(i).success) || !Number.isInteger(seat)) return bad()
  const supabase = await createClient()
  const { error } = await supabase.rpc('move_seat', { p_registration_id: registrationId, p_bus_id: busId, p_seat_number: seat })
  if (error) return fail(error)
  touch(eventId)
  return { ok: true }
}

export async function unassignSeat(eventId: string, registrationId: string): Promise<Result> {
  await getStaff()
  if (!uuid.safeParse(eventId).success || !uuid.safeParse(registrationId).success) return bad()
  const supabase = await createClient()
  const { error } = await supabase.rpc('unassign_seat', { p_registration_id: registrationId })
  if (error) return fail(error)
  touch(eventId)
  return { ok: true }
}

const switchKeys = ['seat_self_pick', 'seat_holds_on', 'seat_changes_staff_only'] as const
export type SeatSwitch = (typeof switchKeys)[number]

export async function setSeatSwitch(eventId: string, key: SeatSwitch, on: boolean): Promise<Result> {
  await getStaff()
  if (!uuid.safeParse(eventId).success || !switchKeys.includes(key)) return bad()
  const supabase = await createClient()
  const { error } = await supabase.rpc('update_event_settings', { p_event_id: eventId, p_changes: { [key]: on } })
  if (error) return fail(error)
  touch(eventId)
  return { ok: true }
}

export async function assignBed(eventId: string, registrationId: string, blockId: string, bed: number): Promise<Result> {
  await getStaff()
  if (![eventId, registrationId, blockId].every((i) => uuid.safeParse(i).success) || !Number.isInteger(bed)) return bad()
  const supabase = await createClient()
  const { error } = await supabase.rpc('assign_bed', { p_registration_id: registrationId, p_block_id: blockId, p_bed_number: bed })
  if (error) return fail(error)
  touch(eventId)
  return { ok: true }
}

export async function unassignBed(eventId: string, registrationId: string): Promise<Result> {
  await getStaff()
  if (!uuid.safeParse(eventId).success || !uuid.safeParse(registrationId).success) return bad()
  const supabase = await createClient()
  const { error } = await supabase.rpc('unassign_bed', { p_registration_id: registrationId })
  if (error) return fail(error)
  touch(eventId)
  return { ok: true }
}

export async function autoAssignBeds(eventId: string): Promise<Result<{ count: number }>> {
  await getStaff()
  if (!uuid.safeParse(eventId).success) return bad()
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('auto_assign_beds', { p_event_id: eventId })
  if (error) return fail(error)
  touch(eventId)
  return { ok: true, data: { count: data ?? 0 } }
}

export async function blockBeds(blockId: string) {
  await getStaff()
  if (!uuid.safeParse(blockId).success) return []
  const supabase = await createClient()
  const { data } = await supabase.rpc('block_beds', { p_block_id: blockId })
  return data ?? []
}

export async function seatMap(busId: string) {
  await getStaff()
  if (!uuid.safeParse(busId).success) return []
  const supabase = await createClient()
  const { data } = await supabase.rpc('bus_seat_map', { p_bus_id: busId })
  return data ?? []
}

export async function setBadgeRole(eventId: string, registrationId: string, role: BadgeRole): Promise<Result> {
  await getStaff()
  if (!uuid.safeParse(eventId).success || !uuid.safeParse(registrationId).success) return bad()
  if (!['attendee', 'leader', 'volunteer', 'speaker'].includes(role)) return bad()
  const supabase = await createClient()
  const { error } = await supabase.rpc('set_badge_role', { p_registration_id: registrationId, p_role: role })
  if (error) return fail(error)
  revalidatePath(`/admin/events/${eventId}/badges`)
  return { ok: true }
}
