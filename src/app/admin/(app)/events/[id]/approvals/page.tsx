import { Suspense } from 'react'
import { createClient } from '@/lib/supabase/server'
import { TableSkeleton } from '@/components/admin/table-skeleton'
import { PageHeader } from '@/components/admin/page-header'
import { loadEvent } from '../../load'
import { ApprovalsView } from './approvals-view'

export default function ApprovalsPage(props: PageProps<'/admin/events/[id]/approvals'>) {
  return (
    <Suspense fallback={<TableSkeleton />}>
      <Approvals params={props.params} />
    </Suspense>
  )
}

async function Approvals({ params }: { params: PageProps<'/admin/events/[id]/approvals'>['params'] }) {
  const { id } = await params
  const event = await loadEvent(id)
  if (!event.requires_approval) {
    return (
      <>
        <PageHeader title="Approvals" />
        <p className="rounded-lg border border-dashed border-neutral-300 bg-white p-5 text-neutral-600">
          This event doesn’t approve registrations. Turn on “Approve each registration” in Settings to use this page.
        </p>
      </>
    )
  }
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('approval_queue', { p_event_id: id })
  if (error) throw new Error(error.message)
  return <ApprovalsView eventId={id} rows={data ?? []} />
}
