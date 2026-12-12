import { Suspense } from 'react'
import { getStaff } from '@/lib/auth'
import { createClient } from '@/lib/supabase/server'
import { isEditable } from '@/lib/phases'
import { regCode } from '@/lib/registrations'
import { toLocalDate } from '@/lib/datetime'
import { TableSkeleton } from '@/components/admin/table-skeleton'
import { loadEvent } from '../../load'
import { TransportView, type BusSummary, type Missed, type Passenger, type Rider } from './transport-view'

export default function TransportPage(props: PageProps<'/admin/events/[id]/transport'>) {
  return (
    <Suspense fallback={<TableSkeleton />}>
      <Transport params={props.params} searchParams={props.searchParams} />
    </Suspense>
  )
}

async function Transport({
  params,
  searchParams,
}: {
  params: PageProps<'/admin/events/[id]/transport'>['params']
  searchParams: PageProps<'/admin/events/[id]/transport'>['searchParams']
}) {
  const { id } = await params
  const sp = await searchParams
  const staff = await getStaff()
  const event = await loadEvent(id)
  const supabase = await createClient()
  const { data: summary, error } = await supabase.rpc('transport_summary', { p_event_id: id })
  if (error) throw new Error(error.message)
  const s = (summary ?? {}) as { buses?: BusSummary[]; riders?: number; without_seat?: Rider[]; missed?: Missed[] }
  const buses = s.buses ?? []
  const busId = typeof sp.bus === 'string' && buses.some((b) => b.id === sp.bus) ? sp.bus : (buses[0]?.id ?? null)

  let passengers: Passenger[] = []
  if (busId) {
    const { data } = await supabase
      .from('seat_assignments')
      .select('seat_number, boarded_at, registrations!inner(id, reg_number, full_name, whatsapp)')
      .eq('bus_id', busId)
      .order('seat_number')
    passengers = (data ?? []).map((p) => ({
      seat: p.seat_number,
      boardedAt: p.boarded_at,
      registrationId: p.registrations.id,
      ref: regCode(p.registrations.reg_number),
      name: p.registrations.full_name,
      whatsapp: p.registrations.whatsapp,
    }))
  }

  return (
    <TransportView
      eventId={id}
      editable={isEditable(event.phase)}
      isSuperAdmin={staff.role === 'super_admin'}
      transport={event.transport_enabled}
      busPrice={Number(event.bus_price)}
      closeDate={toLocalDate(event.add_ons_close_at)}
      switches={{
        seat_self_pick: event.seat_self_pick,
        seat_holds_on: event.seat_holds_on,
        seat_changes_staff_only: event.seat_changes_staff_only,
      }}
      buses={buses}
      busId={busId}
      passengers={passengers}
      withoutSeat={s.without_seat ?? []}
      missed={s.missed ?? []}
      tab={sp.tab === 'no-seat' ? 'no-seat' : sp.tab === 'missed' ? 'missed' : 'manifest'}
    />
  )
}
