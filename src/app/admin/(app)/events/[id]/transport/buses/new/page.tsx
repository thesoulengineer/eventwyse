import { Suspense } from 'react'
import { redirect } from 'next/navigation'
import { getStaff } from '@/lib/auth'
import { createClient } from '@/lib/supabase/server'
import { isEditable } from '@/lib/phases'
import { TableSkeleton } from '@/components/admin/table-skeleton'
import { loadEvent } from '../../../../load'
import { BusForm } from '../bus-form'

export default function NewBusPage(props: PageProps<'/admin/events/[id]/transport/buses/new'>) {
  return (
    <Suspense fallback={<TableSkeleton />}>
      <NewBus params={props.params} />
    </Suspense>
  )
}

async function NewBus({ params }: { params: PageProps<'/admin/events/[id]/transport/buses/new'>['params'] }) {
  const { id } = await params
  await getStaff()
  const event = await loadEvent(id)
  if (!isEditable(event.phase)) redirect(`/admin/events/${id}/transport`)
  const supabase = await createClient()
  const { count } = await supabase.from('buses').select('id', { count: 'exact', head: true }).eq('event_id', id)
  return (
    <BusForm
      eventId={id}
      busId={null}
      initial={{
        name: `Bus ${(count ?? 0) + 1}`,
        plate: '',
        rows: 15,
        seats_left: 2,
        seats_right: 2,
        departs_at: '',
        pickup_point: '',
        conductor_name: '',
        conductor_phone: '',
      }}
      held={[]}
      taken={[]}
      passengers={0}
    />
  )
}
