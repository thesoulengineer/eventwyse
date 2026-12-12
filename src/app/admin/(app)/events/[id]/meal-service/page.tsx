import { Suspense } from 'react'
import { getStaff } from '@/lib/auth'
import { TableSkeleton } from '@/components/admin/table-skeleton'
import { loadEvent } from '../../load'
import { MealServiceView } from './meal-service-view'

export default function MealServicePage(props: PageProps<'/admin/events/[id]/meal-service'>) {
  return (
    <Suspense fallback={<TableSkeleton />}>
      <MealService params={props.params} />
    </Suspense>
  )
}

async function MealService({ params }: { params: PageProps<'/admin/events/[id]/meal-service'>['params'] }) {
  const { id } = await params
  await getStaff()
  const event = await loadEvent(id)
  return <MealServiceView eventId={id} phase={event.phase} />
}
