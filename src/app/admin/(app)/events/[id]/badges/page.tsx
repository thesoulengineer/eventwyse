import { Suspense } from 'react'
import { createClient } from '@/lib/supabase/server'
import { barcodeSvg } from '@/lib/barcode'
import { TableSkeleton } from '@/components/admin/table-skeleton'
import { loadEvent } from '../../load'
import { BadgesView } from './badges-view'

export default function BadgesPage(props: PageProps<'/admin/events/[id]/badges'>) {
  return (
    <Suspense fallback={<TableSkeleton />}>
      <Badges params={props.params} />
    </Suspense>
  )
}

async function Badges({ params }: { params: PageProps<'/admin/events/[id]/badges'>['params'] }) {
  const { id } = await params
  const event = await loadEvent(id)
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('badge_list', { p_event_id: id })
  if (error) throw new Error(error.message)
  return (
    <BadgesView
      eventId={id}
      event={{ title: event.title, startsAt: event.starts_at, endsAt: event.ends_at, venue: event.venue }}
      people={(data ?? []).map((r) => ({
        id: r.registration_id,
        ref: r.reg_number,
        name: r.full_name,
        church: r.home_church,
        role: r.badge_role,
      }))}
      sampleBarcode={barcodeSvg('SAMPLE00TOKN')}
    />
  )
}
