import { Suspense } from 'react'
import { createClient } from '@/lib/supabase/server'
import { TableSkeleton } from '@/components/admin/table-skeleton'
import { loadEvent } from '../../load'
import { ReviewView, type QueueItem } from './review-view'

export default function ReviewPage(props: PageProps<'/admin/events/[id]/review'>) {
  return (
    <Suspense fallback={<TableSkeleton />}>
      <Review params={props.params} />
    </Suspense>
  )
}

async function Review({ params }: { params: PageProps<'/admin/events/[id]/review'>['params'] }) {
  const { id } = await params
  await loadEvent(id)
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('pop_review_queue')
    .select('proof_id, payment_id, kind, reference, amount_due, line_items, storage_path, uploaded_at, remaining_seconds_at_submit, registration_id, reg_number, full_name, whatsapp')
    .eq('event_id', id)
    .order('uploaded_at')
  if (error) throw new Error(error.message)

  // Links last 15 minutes; the page reloads after every decision.
  const paths = (data ?? []).map((r) => r.storage_path!)
  const { data: signed } = paths.length
    ? await supabase.storage.from('pop').createSignedUrls(paths, 900)
    : { data: [] }
  const urls = new Map((signed ?? []).map((s) => [s.path, s.error ? null : s.signedUrl]))

  const items: QueueItem[] = (data ?? []).map((r) => ({
    proofId: r.proof_id!,
    kind: r.kind!,
    reference: r.reference!,
    amountDue: Number(r.amount_due),
    lineItems: r.line_items,
    path: r.storage_path!,
    url: urls.get(r.storage_path!) ?? null,
    uploadedAt: r.uploaded_at!,
    secondsLeft: r.remaining_seconds_at_submit,
    regNumber: r.reg_number!,
    name: r.full_name!,
    whatsapp: r.whatsapp!,
  }))

  return <ReviewView eventId={id} items={items} />
}
