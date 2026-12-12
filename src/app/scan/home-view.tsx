'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Bus, DoorOpen, RefreshCw, UtensilsCrossed } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Pill } from '@/components/admin/pill'
import { ScanHeader } from '@/components/scan/scan-header'
import { DeviceNameDialog } from '@/components/scan/scan-controls'
import { formatDateRange } from '@/lib/format'
import { createClient } from '@/lib/supabase/client'
import { currentMealSlot, gateCounts } from '@/lib/scanning/evaluate'
import { ago, formatClock, mealName } from '@/lib/scanning/labels'
import { stationHref, stationShort, stationTitle, type ScanEvent, type StationEntry } from '@/lib/scanning/stations'
import { useStation } from '@/lib/scanning/use-station'

/** VolunteerHome: the stations an organiser gave this person, and offline readiness. */
export function HomeView({ events, event, userName, roleLabel }: { events: ScanEvent[]; event: ScanEvent | null; userName: string; roleLabel: string }) {
  if (events.length === 0)
    return (
      <>
        <ScanHeader subtitle={roleLabel} userName={userName} />
        <main className="mx-auto flex w-full max-w-[640px] flex-col gap-3 p-6">
          <h1 className="text-xl font-semibold">No stations yet</h1>
          <p className="text-neutral-600">No stations yet. Ask an organiser to add you to an event.</p>
        </main>
      </>
    )

  if (!event)
    return (
      <>
        <ScanHeader subtitle={roleLabel} userName={userName} />
        <main className="mx-auto flex w-full max-w-[640px] flex-col gap-4 p-6">
          <h1 className="text-xl font-semibold">Pick an event</h1>
          <ul className="flex flex-col gap-2">
            {events.map((e) => (
              <li key={e.event_id}>
                <Link href={`/scan?event=${e.event_id}`} className="flex flex-col rounded-lg border border-neutral-200 bg-white p-4 hover:border-neutral-300">
                  <span className="font-semibold">{e.title}</span>
                  <span className="text-[13px] text-neutral-500">
                    {formatDateRange(e.starts_at, e.ends_at)} · {e.stations.map(stationShort).join(', ')}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </main>
      </>
    )

  return <EventStations event={event} userName={userName} roleLabel={roleLabel} />
}

function EventStations({ event, userName, roleLabel }: { event: ScanEvent; userName: string; roleLabel: string }) {
  // The copy shown under "Offline readiness": the gate/meal copy, else the first bus.
  const primary = event.stations.find((s) => s.station !== 'board') ?? event.stations[0]
  const station = useStation({
    eventId: event.event_id,
    kind: primary?.station ?? 'gate',
    busId: primary?.station === 'board' ? primary.bus_id : null,
    passive: true,
  })
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(t)
  }, [])
  const slot = station.copy ? currentMealSlot(station.copy.mealSlots, new Date(now)) : null
  const counts = station.copy ? gateCounts(station.copy) : null

  return (
    <>
      <ScanHeader
        subtitle={`${event.title} · ${roleLabel} · ${event.stations.map(stationShort).join(', ')}`}
        userName={userName}
        pill={station.copy ? <Pill tone="green">Offline ready</Pill> : <Pill tone="amber">Not ready offline</Pill>}
      />
      <DeviceNameDialog station={station} />
      <main className="mx-auto flex w-full max-w-[640px] flex-col gap-5 p-4 sm:p-6">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-semibold">Your stations</h1>
          <p className="text-[13px] text-neutral-600">
            An organiser gave you {event.stations.length === 1 ? 'this one' : `these ${event.stations.length}`}. Every scan shows the person’s name: check it
            against their badge.
          </p>
        </div>
        {event.phase !== 'event_day' ? (
          <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-900">
            Scanning starts when the organiser turns on event day mode. You can download the event copy now.
          </p>
        ) : null}
        <ul className="flex flex-col gap-2">
          {event.stations.map((s) => (
            <li key={s.station === 'board' ? s.bus_id : s.station}>
              <StationCard eventId={event.event_id} s={s} servingNow={slot ? `${mealName(slot)} is being served now` : null} />
            </li>
          ))}
        </ul>
        <p className="text-[13px] text-neutral-500">
          Need another station? Ask an organiser to add it to your account. Bus boarding is done by each bus’s conductor.
        </p>

        <section aria-labelledby="readiness" className="flex flex-col gap-2 rounded-lg border border-neutral-200 bg-white p-4">
          <h2 id="readiness" className="font-semibold">
            Offline readiness
          </h2>
          <Row label="Event copy downloaded">
            {station.copy ? `${formatClock(station.copy.generatedAt)} · ${ago(station.copy.generatedAt, now)}` : 'Not yet'}
            <Button size="sm" variant="outline" onClick={() => void station.download()} disabled={station.downloading || !station.online}>
              <RefreshCw className="size-3.5" aria-hidden /> Download again
            </Button>
          </Row>
          {counts ? <Row label="Registrations on this device">{counts.confirmed} confirmed</Row> : null}
          {event.manager ? <OtherScanners eventId={event.event_id} /> : null}
          <Row label="Scans waiting to upload">{station.pending}</Row>
          {station.problem ? <p className="text-[13px] text-red-700">{station.problem}</p> : null}
        </section>
      </main>
    </>
  )
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-neutral-100 pt-2 first-of-type:border-0">
      <span className="text-neutral-600">{label}</span>
      <span className="flex items-center gap-2 font-medium">{children}</span>
    </div>
  )
}

function StationCard({ eventId, s, servingNow }: { eventId: string; s: StationEntry; servingNow: string | null }) {
  const Icon = s.station === 'gate' ? DoorOpen : s.station === 'meal' ? UtensilsCrossed : Bus
  const sub =
    s.station === 'gate'
      ? 'Scan tickets as people arrive'
      : s.station === 'meal'
        ? (servingNow ?? 'Scan tickets at the meal line')
        : s.departed_at
          ? `Left ${formatClock(s.departed_at)}`
          : s.departs_at
            ? `Departs ${formatClock(s.departs_at)} · roll call`
            : 'Roll call'
  return (
    <Link href={stationHref(eventId, s)} className="flex items-center gap-3 rounded-lg border border-neutral-200 bg-white p-4 hover:border-neutral-300">
      <span className="flex size-10 items-center justify-center rounded-md bg-neutral-100">
        <Icon className="size-5" aria-hidden />
      </span>
      <span className="flex flex-col">
        <span className="font-semibold">{stationTitle(s)}</span>
        <span className="text-[13px] text-neutral-500">{sub}</span>
      </span>
    </Link>
  )
}

type ScannerRow = { scanner_id: string; station: string | null; online: boolean; last_sync_at: string | null; pending_scans: number }

/** Organisers: the other scanners, from the live overview. */
function OtherScanners({ eventId }: { eventId: string }) {
  const [rows, setRows] = useState<ScannerRow[] | null>(null)
  useEffect(() => {
    let live = true
    createClient()
      .rpc('event_day_overview', { p_event_id: eventId })
      .then(({ data }) => {
        if (live && data) setRows(((data as { scanners?: ScannerRow[] }).scanners ?? []) as ScannerRow[])
      })
    return () => {
      live = false
    }
  }, [eventId])
  if (!rows) return null
  return (
    <Row label="Other scanners">
      {rows.length === 0 ? 'None yet' : `${rows.filter((r) => r.online).length} online · ${rows.reduce((n, r) => n + r.pending_scans, 0)} scans waiting`}
    </Row>
  )
}
