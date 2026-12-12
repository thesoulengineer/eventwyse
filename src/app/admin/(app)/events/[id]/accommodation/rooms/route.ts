import { z } from 'zod'
import { getStaff } from '@/lib/auth'
import { createClient } from '@/lib/supabase/server'
import { csvResponse, fileSlug } from '@/lib/csv'

/** Export room list, from room_list (managers). */
export async function GET(_request: Request, ctx: RouteContext<'/admin/events/[id]/accommodation/rooms'>) {
  await getStaff()
  const { id } = await ctx.params
  if (!z.uuid().safeParse(id).success) return new Response('Not found', { status: 404 })
  const supabase = await createClient()
  const [{ data: event }, { data, error }] = await Promise.all([
    supabase.from('events').select('title').eq('id', id).maybeSingle(),
    supabase.rpc('room_list', { p_event_id: id }),
  ])
  if (!event || error) return new Response('Not allowed', { status: 403 })
  return csvResponse(`${fileSlug(event.title)}-rooms.csv`, [
    ['Option', 'Room', 'Bed', 'Ref', 'Name', 'Gender', 'WhatsApp'],
    ...(data ?? []).map((r) => [r.accommodation, r.block, r.bed_number, r.reg_number, r.full_name, r.gender === 'female' ? 'Female' : 'Male', r.whatsapp]),
  ])
}
