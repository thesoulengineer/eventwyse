import { Suspense } from 'react'
import { redirect } from 'next/navigation'
import { getScanStaff } from '@/lib/auth'
import { createClient } from '@/lib/supabase/server'
import { ROLE_LABEL } from '@/lib/roles'
import { stationHref, type ScanEvent } from '@/lib/scanning/stations'
import { HomeView } from './home-view'

export default function ScanHomePage(props: PageProps<'/scan'>) {
  return (
    <Suspense fallback={<p className="p-6 text-neutral-500">Loading your stations…</p>}>
      <ScanHome searchParams={props.searchParams} />
    </Suspense>
  )
}

async function ScanHome({ searchParams }: { searchParams: PageProps<'/scan'>['searchParams'] }) {
  const staff = await getScanStaff()
  const sp = await searchParams
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('my_scan_stations')
  if (error) throw new Error(error.message)
  const events = (data ?? []) as unknown as ScanEvent[]

  // One event with one station: go straight to it (unless coming back from it).
  if (!sp.home && events.length === 1 && events[0].stations.length === 1)
    redirect(stationHref(events[0].event_id, events[0].stations[0]))

  const chosen = typeof sp.event === 'string' ? events.find((e) => e.event_id === sp.event) : events.length === 1 ? events[0] : undefined
  return <HomeView events={events} event={chosen ?? null} userName={staff.name} roleLabel={ROLE_LABEL[staff.role]} />
}
