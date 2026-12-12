import { Suspense } from 'react'
import { getStaff } from '@/lib/auth'
import { createClient } from '@/lib/supabase/server'
import { TableSkeleton } from '@/components/admin/table-skeleton'
import { loadEvent } from '../../load'
import { HelpDeskView } from './help-desk-view'

export default function HelpDeskPage(props: PageProps<'/admin/events/[id]/help-desk'>) {
  return (
    <Suspense fallback={<TableSkeleton />}>
      <HelpDesk params={props.params} searchParams={props.searchParams} />
    </Suspense>
  )
}

async function HelpDesk({
  params,
  searchParams,
}: {
  params: PageProps<'/admin/events/[id]/help-desk'>['params']
  searchParams: PageProps<'/admin/events/[id]/help-desk'>['searchParams']
}) {
  const { id } = await params
  const sp = await searchParams
  await getStaff()
  const event = await loadEvent(id)
  const supabase = await createClient()
  const [{ data: packages }, { data: options }] = await Promise.all([
    supabase.from('meal_packages').select('id, name, price').eq('event_id', id).order('sort_order'),
    supabase.from('accommodation_options').select('id, name, price, gender_rule').eq('event_id', id).order('sort_order'),
  ])
  return (
    <HelpDeskView
      event={{
        id: event.id,
        title: event.title,
        phase: event.phase,
        startsAt: event.starts_at,
        allowWalkIns: event.allow_walk_ins,
        price: Number(event.price),
        busPrice: Number(event.bus_price),
        transport: event.transport_enabled,
      }}
      packages={(packages ?? []).map((p) => ({ ...p, price: Number(p.price) }))}
      options={(options ?? []).map((o) => ({ ...o, price: Number(o.price) }))}
      initialQuery={typeof sp.q === 'string' ? sp.q : ''}
    />
  )
}
