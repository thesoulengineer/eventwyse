import { Suspense } from 'react'
import { getStaff } from '@/lib/auth'
import { TableSkeleton } from '@/components/admin/table-skeleton'
import { loadEvent } from '../../load'
import { EventDayView } from './event-day-view'

export default function EventDayPage(props: PageProps<'/admin/events/[id]/event-day'>) {
  return (
    <Suspense fallback={<TableSkeleton />}>
      <EventDay params={props.params} />
    </Suspense>
  )
}

async function EventDay({ params }: { params: PageProps<'/admin/events/[id]/event-day'>['params'] }) {
  const { id } = await params
  await getStaff()
  const event = await loadEvent(id)
  return (
    <EventDayView
      event={{ id: event.id, title: event.title, startsAt: event.starts_at, endsAt: event.ends_at, phase: event.phase }}
    />
  )
}
