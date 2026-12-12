'use client'

import { useCallback, useEffect, useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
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
import { KpiTile } from '@/components/admin/kpi-tile'
import { PageHeader } from '@/components/admin/page-header'
import { Pill } from '@/components/admin/pill'
import { cn } from '@/lib/utils'
import { createClient } from '@/lib/supabase/client'
import { dbErrorMessage } from '@/lib/errors'
import { eventDays } from '@/lib/add-ons'
import { gaboroneClock, mealNow, type Meal } from '@/lib/scanning/evaluate'
import { ago, formatClock } from '@/lib/scanning/labels'
import { scannerName } from '@/lib/scanning/device'
import { changePhase } from '../../actions'

type Overview = {
  phase: string
  confirmed: number
  checked_in: number
  meals_today: { meal_slot_id: string; meal: Meal; headcount: number; served: number }[]
  beds: { assigned: number; occupied: number; total: number }
  help_desk_open: number
  help_desk_resolved_today: number
  missed_bus: number
  buses: { id: string; name: string; seat_count: number; taken: number; boarded: number; missed: number; departs_at: string | null; departed_at: string | null }[]
  scanners: { scanner_id: string; station: string | null; staff: string | null; online: boolean; last_seen_at: string | null; last_sync_at: string | null; pending_scans: number }[]
}

type Arrival = {
  registration_id: string
  reg_number: string
  full_name: string
  status: string
  bus_id: string | null
  bus_name: string | null
  boarded_at: string | null
  departs_at: string | null
  departed_at: string | null
  missed_at: string | null
}

type EventInfo = { id: string; title: string; startsAt: string; endsAt: string | null; phase: string }

const STATION: Record<string, string> = { gate: 'Gate', meal: 'Meals', board: 'Bus boarding' }
const MEAL: Record<Meal, string> = { breakfast: 'Breakfast', lunch: 'Lunch', supper: 'Supper' }

/** EventDay: the live view, refreshing every 10 s. */
export function EventDayView({ event }: { event: EventInfo }) {
  const router = useRouter()
  const [supabase] = useState(() => createClient())
  const [data, setData] = useState<{ overview: Overview; arrivals: Arrival[]; at: number } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<'all' | 'bus' | 'unpaid'>('all')
  const [wrapOpen, setWrapOpen] = useState(false)
  const [pending, start] = useTransition()

  const load = useCallback(async () => {
    const [o, a] = await Promise.all([
      supabase.rpc('event_day_overview', { p_event_id: event.id }),
      supabase.rpc('still_to_arrive', { p_event_id: event.id }),
    ])
    if (o.error || a.error) return setError(dbErrorMessage(o.error ?? a.error))
    setError(null)
    setData({ overview: o.data as unknown as Overview, arrivals: (a.data ?? []) as Arrival[], at: Date.now() })
  }, [event.id, supabase])

  useEffect(() => {
    const first = setTimeout(() => void load(), 0)
    const t = setInterval(() => void load(), 10_000)
    return () => {
      clearTimeout(first)
      clearInterval(t)
    }
  }, [load])

  const o = data?.overview
  const phase = o?.phase ?? event.phase
  const now = data?.at ?? 0
  const base = `/admin/events/${event.id}`

  // "Day 2 of 3 · Saturday · numbers are final"
  const days = eventDays(event.startsAt, event.endsAt)
  const today = now ? gaboroneClock(new Date(now)).day : null
  const dayIndex = today ? days.indexOf(today) : -1
  const weekday = today ? new Intl.DateTimeFormat('en-GB', { weekday: 'long', timeZone: 'UTC' }).format(new Date(`${today}T12:00:00Z`)) : ''
  const subtitle =
    dayIndex >= 0 ? `Day ${dayIndex + 1} of ${days.length} · ${weekday} · numbers are final` : phase === 'event_day' ? 'Numbers are final' : 'Readiness check before the day'

  const meal = now ? mealNow(new Date(now)) : null
  const serving = o?.meals_today.find((m) => m.meal === meal)
  const arrivals = data?.arrivals ?? []
  const shown = arrivals.filter((r) => (filter === 'bus' ? r.bus_id : filter === 'unpaid' ? r.status !== 'confirmed' : true))
  const waiting = (o?.scanners ?? []).filter((s) => s.pending_scans > 0)
  const waitingCount = waiting.reduce((n, s) => n + s.pending_scans, 0)

  return (
    <>
      <PageHeader
        title="Event day"
        description={subtitle}
        actions={
          <>
            <Button asChild variant="outline" className="h-10">
              <Link href={`${base}/help-desk`}>Open help desk</Link>
            </Button>
            {phase === 'event_day' ? (
              <Button className="h-10" onClick={() => setWrapOpen(true)}>
                Wrap up event
              </Button>
            ) : null}
          </>
        }
      />
      {phase === 'event_day' ? (
        <p className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-[13px] text-blue-950">
          Event day mode is on. Registrations, payments and add-ons are locked. Changes go through the help desk.
        </p>
      ) : phase === 'wrapped_up' ? (
        <p className="rounded-md border border-neutral-200 bg-neutral-100 px-3 py-2 text-[13px] text-neutral-700">
          This event is wrapped up. Scanning has stopped; scanners can still upload what they have.
        </p>
      ) : null}
      {error ? <p className="text-sm text-red-700">{error}</p> : null}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <KpiTile
          label="Checked in"
          value={o ? `${o.checked_in} / ${o.confirmed}` : '–'}
          sub={o ? `${Math.max(0, o.confirmed - o.checked_in)} still to arrive` : undefined}
        />
        <KpiTile
          label={serving ? `Now serving · ${MEAL[serving.meal]}` : 'Now serving'}
          value={serving ? `${serving.served} / ${serving.headcount}` : 'No meal now'}
          href={`${base}/meal-service`}
        />
        <KpiTile
          label="Beds occupied"
          value={o ? `${o.beds.occupied} / ${o.beds.total}` : '–'}
          sub={o ? `${Math.max(0, o.beds.assigned - o.beds.occupied)} not yet arrived` : undefined}
        />
        <KpiTile
          label="Help desk cases"
          value={o ? `${o.help_desk_open} open` : '–'}
          sub={o ? `${o.help_desk_resolved_today} solved today` : undefined}
          href={`${base}/help-desk`}
          tone={o?.help_desk_open ? 'amber' : undefined}
        />
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <section aria-labelledby="scanners" className="flex flex-col gap-2 rounded-lg border border-neutral-200 bg-white p-4">
          <h2 id="scanners" className="font-semibold">
            Scanners
          </h2>
          {o && o.scanners.length === 0 ? <p className="text-neutral-500">No scanners yet. They appear when someone opens a station.</p> : null}
          <ul className="flex flex-col">
            {o?.scanners.map((s) => (
              <li key={s.scanner_id} className="flex items-center justify-between gap-3 border-t border-neutral-100 py-2 first:border-0">
                <span className="flex flex-col">
                  <span className="font-medium">
                    {scannerName(s.scanner_id)} · {STATION[s.station ?? ''] ?? 'Scanner'}
                  </span>
                  <span className="text-xs text-neutral-500">
                    {s.pending_scans ? `${s.pending_scans} scans waiting` : `synced ${ago(s.last_sync_at ?? s.last_seen_at, now)}`}
                    {s.staff ? ` · ${s.staff}` : ''}
                  </span>
                </span>
                <Pill tone={s.online ? 'green' : 'amber'}>{s.online ? 'Online' : 'Offline'}</Pill>
              </li>
            ))}
          </ul>
        </section>

        {o && o.buses.length ? (
          <section aria-labelledby="buses" className="flex flex-col gap-2 rounded-lg border border-neutral-200 bg-white p-4">
            <h2 id="buses" className="font-semibold">
              Buses
            </h2>
            <ul className="flex flex-col">
              {o.buses.map((b) => (
                <li key={b.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-neutral-100 py-2 first:border-0">
                  <span className="flex flex-col">
                    <span className="font-medium">{b.name}</span>
                    <span className="text-xs text-neutral-500">
                      {b.boarded} / {b.taken} on board
                    </span>
                  </span>
                  <span className="flex items-center gap-2">
                    {b.missed ? (
                      <Link href={`${base}/transport?tab=missed`} className="text-[13px] font-medium text-red-700 underline">
                        {b.missed} missed
                      </Link>
                    ) : null}
                    <Pill tone={b.departed_at ? 'dark' : 'muted'}>{b.departed_at ? `Left ${formatClock(b.departed_at)}` : 'Not left'}</Pill>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>

      <section aria-labelledby="arrive" className="flex flex-col gap-2 rounded-lg border border-neutral-200 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="arrive" className="font-semibold">
            Still to arrive
          </h2>
          <div role="tablist" aria-label="Filter" className="flex gap-1">
            {(
              [
                ['all', `All ${arrivals.length}`],
                ['bus', 'Bus'],
                ['unpaid', 'Not paid'],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={filter === value}
                onClick={() => setFilter(value)}
                className={cn('h-8 rounded-md px-3 text-[13px] font-medium', filter === value ? 'bg-neutral-900 text-white' : 'text-neutral-600 hover:bg-neutral-100')}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <ul className="flex flex-col">
          {shown.map((r) => (
            <li key={r.registration_id} className="flex items-center justify-between gap-3 border-t border-neutral-100 py-2 first:border-0">
              <span className="flex flex-col">
                <span className="font-medium">{r.full_name}</span>
                <span className="text-xs text-neutral-500">{r.reg_number}</span>
              </span>
              <span className="text-[13px] text-neutral-700">
                {r.status !== 'confirmed' ? (
                  <Link href={`${base}/help-desk?q=${encodeURIComponent(r.reg_number)}`} className="font-medium text-red-700 underline">
                    Not paid · help desk
                  </Link>
                ) : r.bus_name ? (
                  r.boarded_at ? (
                    `${r.bus_name} · boarded`
                  ) : r.missed_at ? (
                    <span className="text-red-700">{r.bus_name} · missed the bus</span>
                  ) : r.departs_at ? (
                    `${r.bus_name} · departs ${formatClock(r.departs_at)}`
                  ) : (
                    r.bus_name
                  )
                ) : (
                  'Own transport'
                )}
              </span>
            </li>
          ))}
          {data && shown.length === 0 ? <li className="py-3 text-neutral-500">Nobody here.</li> : null}
        </ul>
      </section>

      <AlertDialog open={wrapOpen} onOpenChange={setWrapOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Wrap up {event.title}?</AlertDialogTitle>
            <AlertDialogDescription>
              Scanning stops. Scanners can still upload what they have.
              {waitingCount
                ? ` ${waitingCount} scans haven’t uploaded yet from ${waiting.map((s) => scannerName(s.scanner_id)).join(', ')}.`
                : ''}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={pending}
              onClick={() =>
                start(async () => {
                  const r = await changePhase(event.id, 'wrapped_up')
                  if (!r.ok) return void toast.error(r.error)
                  toast.success('Event wrapped up.')
                  await load()
                  router.refresh()
                })
              }
            >
              Wrap up event
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
