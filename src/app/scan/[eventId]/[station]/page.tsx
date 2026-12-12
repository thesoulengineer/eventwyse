import { Suspense } from 'react'
import { getScanStaff } from '@/lib/auth'
import { ROLE_LABEL } from '@/lib/roles'
import { loadScanEvent } from '../load'
import { NotAllowed } from '../not-allowed'
import { VolunteerScan } from './volunteer-scan'

export default function VolunteerScanPage(props: PageProps<'/scan/[eventId]/[station]'>) {
  return (
    <Suspense fallback={<p className="p-6 text-neutral-500">Opening the scanner…</p>}>
      <Scanner params={props.params} />
    </Suspense>
  )
}

async function Scanner({ params }: { params: PageProps<'/scan/[eventId]/[station]'>['params'] }) {
  const { eventId, station } = await params
  const staff = await getScanStaff()
  const event = await loadScanEvent(eventId)
  const kind = station === 'gate' || station === 'meal' ? station : null
  if (!event || !kind || !event.stations.some((s) => s.station === kind)) return <NotAllowed userName={staff.name} />
  return <VolunteerScan event={event} kind={kind} userName={staff.name} roleLabel={ROLE_LABEL[staff.role]} />
}
