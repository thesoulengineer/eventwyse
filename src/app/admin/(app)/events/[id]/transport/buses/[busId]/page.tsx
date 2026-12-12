import { Suspense } from 'react'
import { notFound, redirect } from 'next/navigation'
import { z } from 'zod'
import { getStaff } from '@/lib/auth'
import { createClient } from '@/lib/supabase/server'
import { isEditable } from '@/lib/phases'
import { toLocalInput } from '@/lib/datetime'
import { TableSkeleton } from '@/components/admin/table-skeleton'
import { loadEvent } from '../../../../load'
import { BusForm } from '../bus-form'

export default function EditBusPage(props: PageProps<'/admin/events/[id]/transport/buses/[busId]'>) {
  return (
    <Suspense fallback={<TableSkeleton />}>
      <EditBus params={props.params} />
    </Suspense>
  )
}

async function EditBus({ params }: { params: PageProps<'/admin/events/[id]/transport/buses/[busId]'>['params'] }) {
  const { id, busId } = await params
  if (!z.uuid().safeParse(busId).success) notFound()
  await getStaff()
  const event = await loadEvent(id)
  if (!isEditable(event.phase)) redirect(`/admin/events/${id}/transport?bus=${busId}`)
  const supabase = await createClient()
  const [{ data: bus }, { data: held }, { data: map }] = await Promise.all([
    supabase.from('buses').select('*').eq('id', busId).eq('event_id', id).maybeSingle(),
    supabase.from('bus_held_seats').select('seat_number').eq('bus_id', busId),
    supabase.rpc('bus_seat_map', { p_bus_id: busId }),
  ])
  if (!bus) notFound()
  const taken = (map ?? []).filter((s) => s.state === 'taken' || s.state === 'mine').map((s) => s.seat_number)
  return (
    <BusForm
      eventId={id}
      busId={busId}
      initial={{
        name: bus.name,
        plate: bus.plate ?? '',
        rows: bus.rows,
        seats_left: bus.seats_left,
        seats_right: bus.seats_right,
        departs_at: toLocalInput(bus.departs_at),
        pickup_point: bus.pickup_point ?? '',
        conductor_name: bus.conductor_name ?? '',
        conductor_phone: bus.conductor_phone ?? '',
      }}
      held={(held ?? []).map((h) => h.seat_number)}
      taken={taken}
      passengers={taken.length}
    />
  )
}
