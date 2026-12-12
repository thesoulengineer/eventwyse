import { Suspense } from 'react'
import { getStaff } from '@/lib/auth'
import { actionLabel, fieldLabel } from '@/lib/audit'
import { createClient } from '@/lib/supabase/server'
import { PHASE_LABEL } from '@/lib/phases'
import type { EventPhase } from '@/lib/roles'
import { TableSkeleton } from '@/components/admin/table-skeleton'
import { loadEvent } from '../load'
import { OverviewView, type Overview } from './overview-view'

export default function EventOverviewPage(props: PageProps<'/admin/events/[id]'>) {
  return (
    <Suspense fallback={<TableSkeleton />}>
      <EventOverview params={props.params} />
    </Suspense>
  )
}

type RawOverview = Omit<Overview, 'recent'> & {
  recent: { id: number; at: string; action: string; details: Record<string, { old?: unknown; new?: unknown }> | null; actor_name: string }[]
}

async function EventOverview({ params }: { params: PageProps<'/admin/events/[id]'>['params'] }) {
  const { id } = await params
  const staff = await getStaff()
  const event = await loadEvent(id)
  const supabase = await createClient()

  const [{ data, error }, unpaidAddOns] = await Promise.all([
    supabase.rpc('event_overview', { p_event_id: id }),
    supabase
      .from('payments')
      .select('id, registrations!inner(event_id)', { count: 'exact', head: true })
      .eq('registrations.event_id', id)
      .eq('status', 'awaiting_payment')
      .neq('kind', 'registration'),
  ])
  if (error || !data) throw new Error(error?.message ?? 'No overview')
  const raw = data as unknown as RawOverview

  const recent = raw.recent.map((r) => {
    const phase = r.details?.phase?.new as EventPhase | undefined
    return {
      id: r.id,
      at: r.at,
      text: phase
        ? `${r.actor_name} moved the event to ${PHASE_LABEL[phase]}`
        : r.action === 'event.settings_changed' && r.details
          ? `${r.actor_name} changed ${Object.keys(r.details).map(fieldLabel).join(', ').toLowerCase()}`
          : `${r.actor_name} · ${actionLabel(r.action)}`,
    }
  })

  return (
    <OverviewView
      event={event}
      overview={{ ...raw, recent }}
      unpaidAddOns={unpaidAddOns.count ?? 0}
      isSuperAdmin={staff.role === 'super_admin'}
    />
  )
}
