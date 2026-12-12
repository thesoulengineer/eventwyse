import { Suspense } from 'react'
import { getStaff } from '@/lib/auth'
import { createClient } from '@/lib/supabase/server'
import { isEditable } from '@/lib/phases'
import { TableSkeleton } from '@/components/admin/table-skeleton'
import { loadEvent } from '../../load'
import { parseSummary, optionRows } from './summary'
import { AccommodationView } from './accommodation-view'

export default function AccommodationPage(props: PageProps<'/admin/events/[id]/accommodation'>) {
  return (
    <Suspense fallback={<TableSkeleton />}>
      <Accommodation params={props.params} />
    </Suspense>
  )
}

async function Accommodation({ params }: { params: PageProps<'/admin/events/[id]/accommodation'>['params'] }) {
  const { id } = await params
  const staff = await getStaff()
  const event = await loadEvent(id)
  const supabase = await createClient()
  const [{ data, error }, { data: waiting }] = await Promise.all([
    supabase.rpc('accommodation_summary', { p_event_id: id }),
    supabase.rpc('beds_waiting', { p_event_id: id }),
  ])
  if (error) throw new Error(error.message)
  const summary = parseSummary(data)
  const editable = isEditable(event.phase)
  return (
    <AccommodationView
      eventId={id}
      closeAt={event.add_ons_close_at}
      canSetUp={staff.role === 'super_admin' && editable}
      editable={editable}
      options={optionRows(data)}
      summary={summary}
      waiting={(waiting ?? []).map((w) => ({
        registrationId: w.registration_id,
        ref: w.reg_number,
        name: w.full_name,
        gender: w.gender,
        option: w.accommodation,
      }))}
    />
  )
}
