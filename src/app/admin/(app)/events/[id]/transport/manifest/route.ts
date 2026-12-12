import { z } from 'zod'
import { getStaff } from '@/lib/auth'
import { createClient } from '@/lib/supabase/server'
import { csvResponse, fileSlug } from '@/lib/csv'
import { formatDateTime } from '@/lib/format'

/** Download manifest: one bus, from bus_manifest (managers and scanners). */
export async function GET(request: Request, ctx: RouteContext<'/admin/events/[id]/transport/manifest'>) {
  await getStaff()
  const { id } = await ctx.params
  const busId = new URL(request.url).searchParams.get('bus')
  if (!z.uuid().safeParse(id).success || !z.uuid().safeParse(busId).success) return new Response('Not found', { status: 404 })
  const supabase = await createClient()
  const { data: bus } = await supabase.from('buses').select('name, events!inner(title)').eq('id', busId!).eq('event_id', id).maybeSingle()
  if (!bus) return new Response('Not found', { status: 404 })
  const { data, error } = await supabase.rpc('bus_manifest', { p_bus_id: busId! })
  if (error) return new Response('Not allowed', { status: 403 })
  return csvResponse(`${fileSlug(bus.events.title)}-${fileSlug(bus.name)}-manifest.csv`, [
    ['Seat', 'Ref', 'Name', 'WhatsApp', 'Boarded'],
    ...(data ?? []).map((r) => [r.seat_number, r.reg_number, r.full_name, r.whatsapp, r.boarded_at ? formatDateTime(r.boarded_at) : '']),
  ])
}
