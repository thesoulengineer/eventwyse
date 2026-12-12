'use client'

import { PageHeader } from '@/components/admin/page-header'
import { Pill } from '@/components/admin/pill'
import { DeviceNameDialog } from '@/components/scan/scan-controls'
import { StationPanel } from '@/components/scan/station-panel'
import { useStation } from '@/lib/scanning/use-station'

/** Checkin: a gate scanner on an organiser's laptop. */
export function CheckinView({ eventId, phase }: { eventId: string; phase: string }) {
  const station = useStation({ eventId, kind: 'gate' })
  const name = station.device?.name ?? 'this laptop'
  return (
    <>
      <PageHeader
        title="Check-in"
        description="Scan tickets at the gate. Works offline: scans upload when the internet is back."
        actions={
          station.online ? (
            <Pill tone="green">Online{station.pending ? ` · uploading ${station.pending}` : ''}</Pill>
          ) : (
            <Pill tone="amber">
              Offline · this laptop is {name}
              {station.pending ? ` · ${station.pending} to upload` : ''}
            </Pill>
          )
        }
      />
      <DeviceNameDialog station={station} />
      {phase !== 'event_day' ? (
        <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-900">
          {phase === 'wrapped_up' ? 'This event is wrapped up: scanning has stopped.' : 'Scanning starts when the event is in event day mode.'}
        </p>
      ) : null}
      <div className="max-w-[720px]">
        <StationPanel station={station} recent findLabel="Find by name instead" />
      </div>
    </>
  )
}
