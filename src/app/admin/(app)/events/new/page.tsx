import { Suspense } from 'react'
import { requireSuperAdmin } from '@/lib/auth'
import { emptyBasics } from '@/lib/event-form'
import { TableSkeleton } from '@/components/admin/table-skeleton'
import { BasicsForm } from '../basics-form'

export default function NewEventPage() {
  return (
    <Suspense fallback={<TableSkeleton />}>
      <NewEvent />
    </Suspense>
  )
}

async function NewEvent() {
  await requireSuperAdmin()
  return <BasicsForm mode="wizard" eventId={null} initial={emptyBasics()} slugLocked={false} canEditPayment />
}
