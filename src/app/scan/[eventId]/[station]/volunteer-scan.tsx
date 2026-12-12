'use client'

import { useState } from 'react'
import Link from 'next/link'
import { cn } from '@/lib/utils'
import { ScanHeader } from '@/components/scan/scan-header'
import { ConnectionPill, DeviceNameDialog } from '@/components/scan/scan-controls'
import { StationPanel } from '@/components/scan/station-panel'
import { MealTabs } from '@/components/scan/meal-tabs'
import { currentMealSlot } from '@/lib/scanning/evaluate'
import { mealName } from '@/lib/scanning/labels'
import { stationHref, stationShort, type ScanEvent } from '@/lib/scanning/stations'
import { useStation } from '@/lib/scanning/use-station'

/** VolunteerScan: the gate or meal scanner, phone layout first, centred at 640px. */
export function VolunteerScan({ event, kind, userName, roleLabel }: { event: ScanEvent; kind: 'gate' | 'meal'; userName: string; roleLabel: string }) {
  const [picked, setPicked] = useState<string | null>(null)
  const [opened] = useState(() => new Date())
  const base = useStation({ eventId: event.event_id, kind })
  const slots = base.copy?.mealSlots ?? []
  const slot = kind === 'meal' ? (slots.find((s) => s.id === picked) ?? currentMealSlot(slots, opened)) : null
  // Meal scans go to the selected meal (the current one until a tab is picked).
  const station = kind === 'meal' ? { ...base, submit: (t: string) => base.submit(t, slot?.id ?? null) } : base
  return (
    <>
      <ScanHeader
        subtitle={`${event.title} · ${roleLabel} · ${station.device ? `this device is ${station.device.name}` : 'scanner'}`}
        userName={userName}
        pill={<ConnectionPill station={station} />}
      />
      <DeviceNameDialog station={station} />
      <main className="mx-auto flex w-full max-w-[640px] flex-col gap-4 p-4 sm:p-6">
        <nav aria-label="Your stations" className="flex flex-wrap gap-1.5">
          {event.stations.map((s) => {
            const active = s.station === kind
            const label = s.station === 'meal' ? `Meal · ${mealName(slot ?? currentMealSlot(slots, opened))}` : stationShort(s)
            return (
              <Link
                key={s.station === 'board' ? s.bus_id : s.station}
                href={stationHref(event.event_id, s)}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'flex h-9 items-center rounded-md border px-3 text-[13px] font-medium',
                  active ? 'border-neutral-900 bg-neutral-900 text-white' : 'border-neutral-200 bg-white hover:bg-neutral-50',
                )}
              >
                {label}
              </Link>
            )
          })}
        </nav>
        {event.phase !== 'event_day' ? (
          <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-900">
            Scanning starts when the organiser turns on event day mode.
          </p>
        ) : null}
        {kind === 'meal' ? <MealTabs slots={slots} value={slot?.id ?? null} onChange={setPicked} /> : null}
        <StationPanel
          station={station}
          slot={slot}
          scanLabel={kind === 'meal' ? 'Scan a ticket or badge' : undefined}
          camera
          extra={
            <Link href={`/scan?home=1&event=${event.event_id}`} className="ml-auto text-[13px] font-medium underline">
              Change station
            </Link>
          }
        />
      </main>
    </>
  )
}
