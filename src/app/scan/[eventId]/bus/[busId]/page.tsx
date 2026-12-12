import { Suspense } from 'react'
import { getScanStaff } from '@/lib/auth'
import { loadScanEvent } from '../../load'
import { NotAllowed } from '../../not-allowed'
import { BusBoarding } from './bus-boarding'

export default function BusBoardingPage(props: PageProps<'/scan/[eventId]/bus/[busId]'>) {
  return (
    <Suspense fallback={<p className="p-6 text-neutral-500">Opening the roll call…</p>}>
      <Boarding params={props.params} />
    </Suspense>
  )
}

async function Boarding({ params }: { params: PageProps<'/scan/[eventId]/bus/[busId]'>['params'] }) {
  const { eventId, busId } = await params
  const staff = await getScanStaff()
  const event = await loadScanEvent(eventId)
  if (!event || !event.stations.some((s) => s.station === 'board' && s.bus_id === busId)) return <NotAllowed userName={staff.name} />
  return <BusBoarding event={event} busId={busId} userName={staff.name} />
}
