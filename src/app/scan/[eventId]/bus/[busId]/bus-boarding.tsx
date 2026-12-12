'use client'

import { useState } from 'react'
import Link from 'next/link'
import { Phone } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Pill } from '@/components/admin/pill'
import { ScanHeader } from '@/components/scan/scan-header'
import { ConnectionPill, DeviceNameDialog } from '@/components/scan/scan-controls'
import { StationPanel } from '@/components/scan/station-panel'
import { cn } from '@/lib/utils'
import { layoutName } from '@/lib/add-ons'
import { normaliseToken, type EventCopy, type Passenger } from '@/lib/scanning/evaluate'
import { formatClock } from '@/lib/scanning/labels'
import type { ScanEvent } from '@/lib/scanning/stations'
import { useStation } from '@/lib/scanning/use-station'

function onBoard(copy: EventCopy, p: Passenger) {
  return Boolean(copy.boardings[normaliseToken(p.token)])
}

/** Missed = not on board when the bus left (a later boarding doesn't count). */
function missedCount(copy: EventCopy): number {
  const left = copy.bus?.departed_at
  if (!left) return 0
  return copy.passengers.filter((p) => {
    const b = copy.boardings[normaliseToken(p.token)]
    return !b || new Date(b.at) > new Date(left)
  }).length
}

/** BusBoarding: the conductor's roll call for one bus (D16: one boarding per seat). */
export function BusBoarding({ event, busId, userName }: { event: ScanEvent; busId: string; userName: string }) {
  const station = useStation({ eventId: event.event_id, kind: 'board', busId })
  const [filter, setFilter] = useState<'all' | 'not_yet'>('all')
  const [leaving, setLeaving] = useState(false)
  const [boarding, setBoarding] = useState<string | null>(null)
  const copy = station.copy
  const bus = copy?.bus
  const passengers = copy?.passengers ?? []
  const notYet = copy ? passengers.filter((p) => !onBoard(copy, p)) : []
  const shown = filter === 'all' ? passengers : notYet
  const entry = event.stations.find((s) => s.station === 'board' && s.bus_id === busId)
  const busName = bus?.name ?? (entry?.station === 'board' ? entry.name : 'Bus')

  return (
    <>
      <ScanHeader
        subtitle={`${bus?.conductor_name ?? userName} · ${event.title}`}
        userName={userName}
        pill={<ConnectionPill station={station} />}
      />
      <DeviceNameDialog station={station} />
      <main className="mx-auto flex w-full max-w-[640px] flex-col gap-4 p-4 sm:p-6">
        <div className="flex flex-col gap-0.5">
          <h1 className="text-xl font-semibold">
            {busName}
            {bus ? ` · ${layoutName(bus.rows, bus.seats_left, bus.seats_right)}` : ''}
          </h1>
          {bus?.pickup_point ? <span className="text-[13px] text-neutral-600">Pickup: {bus.pickup_point}</span> : null}
          {bus?.departed_at && copy ? (
            <span className="text-[13px] font-medium text-neutral-800" data-testid="departed">
              Left {formatClock(bus.departed_at)} · {missedCount(copy)} missed
            </span>
          ) : null}
        </div>
        {event.phase !== 'event_day' ? (
          <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-900">
            Boarding starts when the organiser turns on event day mode.
          </p>
        ) : null}

        <StationPanel
          station={station}
          camera
          extra={
            <Link href={`/scan?home=1&event=${event.event_id}`} className="ml-auto text-[13px] font-medium underline">
              Change station
            </Link>
          }
        />

        <section aria-labelledby="roll-call" className="flex flex-col gap-2 rounded-lg border border-neutral-200 bg-white p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="roll-call" className="font-semibold">
              Roll call
            </h2>
            <div role="tablist" aria-label="Show" className="flex gap-1">
              {(
                [
                  ['all', 'Everyone'],
                  ['not_yet', `Not yet · ${notYet.length}`],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  role="tab"
                  aria-selected={filter === value}
                  onClick={() => setFilter(value)}
                  className={cn(
                    'h-8 rounded-md px-3 text-[13px] font-medium',
                    filter === value ? 'bg-neutral-900 text-white' : 'text-neutral-600 hover:bg-neutral-100',
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <ul className="flex flex-col">
            {shown.map((p) => {
              const on = copy ? onBoard(copy, p) : false
              return (
                <li key={p.token} className="flex items-center gap-3 border-t border-neutral-100 py-2 first:border-0">
                  <span className="w-8 text-center font-mono text-[13px] font-semibold tabular-nums">{p.seat_number}</span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate font-medium">{p.full_name}</span>
                    <span className="text-xs text-neutral-500">{p.reg_number}</span>
                  </span>
                  {p.whatsapp ? (
                    <a href={`tel:${p.whatsapp}`} className="flex h-8 items-center gap-1 rounded-md px-2 text-[13px] font-medium text-neutral-700 hover:bg-neutral-100">
                      <Phone className="size-3.5" aria-hidden /> Call
                    </a>
                  ) : null}
                  {on ? (
                    <Pill tone="green">On board</Pill>
                  ) : (
                    <button
                      type="button"
                      aria-label={`Board ${p.full_name} by hand`}
                      disabled={boarding === p.token}
                      onClick={async () => {
                        setBoarding(p.token)
                        try {
                          await station.submit(p.token)
                        } finally {
                          setBoarding(null)
                        }
                      }}
                      className="rounded-full border border-neutral-300 bg-white px-2 py-0.5 text-xs font-medium text-neutral-700 hover:bg-neutral-100"
                    >
                      Not yet
                    </button>
                  )}
                </li>
              )
            })}
            {copy && shown.length === 0 ? <li className="py-3 text-neutral-500">{filter === 'all' ? 'No passengers on this bus.' : 'Everyone is on board.'}</li> : null}
          </ul>
          <p className="text-xs text-neutral-500">Tap “Not yet” to mark someone on board by hand. A mistake goes to the organiser: there is no un-board.</p>
        </section>

        {bus && !bus.departed_at && event.phase === 'event_day' ? (
          <Button variant="destructive" className="h-11" onClick={() => setLeaving(true)}>
            Bus is leaving
          </Button>
        ) : null}
      </main>

      <AlertDialog open={leaving} onOpenChange={setLeaving}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Bus is leaving?</AlertDialogTitle>
            <AlertDialogDescription>
              {notYet.length} {notYet.length === 1 ? 'person isn’t' : 'people aren’t'} on board. They’re marked “missed the bus” and the organiser is told. Their
              seat stays theirs for the return trip.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Wait</AlertDialogCancel>
            <AlertDialogAction onClick={() => void station.departBus()}>Leave now</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
