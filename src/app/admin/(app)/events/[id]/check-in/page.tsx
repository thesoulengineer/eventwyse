import { Suspense } from 'react'
import { getStaff } from '@/lib/auth'
import { TableSkeleton } from '@/components/admin/table-skeleton'
import { loadEvent } from '../../load'
import { CheckinView } from './checkin-view'

export default function CheckinPage(props: PageProps<'/admin/events/[id]/check-in'>) {
  return (
    <Suspense fallback={<TableSkeleton />}>
      <Checkin params={props.params} />
    </Suspense>
  )
}

async function Checkin({ params }: { params: PageProps<'/admin/events/[id]/check-in'>['params'] }) {
  const { id } = await params
  await getStaff()
  const event = await loadEvent(id)
  return <CheckinView eventId={id} phase={event.phase} />
}
