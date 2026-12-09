'use client'

import { useMemo, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { KpiTile } from '@/components/admin/kpi-tile'
import { PageHeader } from '@/components/admin/page-header'
import { PhaseBadge, Pill } from '@/components/admin/pill'
import { formatAge, formatDateRange, initial } from '@/lib/format'
import { PHASE_FILTER, PHASE_FILTER_LABEL, type PhaseFilter } from '@/lib/roles'
import type { Database } from '@/types/supabase'

type EventRow = Database['public']['Functions']['admin_event_summaries']['Returns'][number]
type Staffer = { id: string; name: string }

const FILTERS: ('all' | PhaseFilter)[] = ['all', 'open', 'draft', 'closed', 'past']

/** Event overview pages arrive in slice 2; links point at their route already. */
const eventHref = (id: string) => `/admin/events/${id}`

export function EventsView({
  isSuperAdmin,
  events,
  organiserCount,
  pendingInvites,
}: {
  isSuperAdmin: boolean
  events: EventRow[]
  organiserCount: number
  pendingInvites: number
}) {
  const router = useRouter()
  const [filter, setFilter] = useState<'all' | PhaseFilter>('all')
  const [query, setQuery] = useState('')

  const sorted = useMemo(
    () =>
      [...events].sort((a, b) => {
        const ao = a.phase === 'registration_open' ? 0 : 1
        const bo = b.phase === 'registration_open' ? 0 : 1
        return ao - bo || a.starts_at.localeCompare(b.starts_at)
      }),
    [events],
  )

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: events.length, open: 0, draft: 0, closed: 0, past: 0 }
    for (const e of events) c[PHASE_FILTER[e.phase]]++
    return c
  }, [events])

  const q = query.trim().toLowerCase()
  const rows = sorted.filter(
    (e) => (filter === 'all' || PHASE_FILTER[e.phase] === filter) && (!q || e.title.toLowerCase().includes(q)),
  )

  const open = events.filter((e) => e.phase === 'registration_open')
  const waiting = events.reduce((n, e) => n + e.proofs_waiting, 0)
  const oldest = events
    .filter((e) => e.oldest_proof_at)
    .sort((a, b) => a.oldest_proof_at!.localeCompare(b.oldest_proof_at!))[0]

  return (
    <>
      <PageHeader
        title={isSuperAdmin ? 'Events' : 'My events'}
        description={isSuperAdmin ? 'Everything you run, in one list.' : 'The events you help run.'}
        actions={
          isSuperAdmin ? (
            <Button asChild className="h-10 px-3.5 text-sm">
              <Link href="/admin/events/new">
                <Plus aria-hidden /> New event
              </Link>
            </Button>
          ) : null
        }
      />

      {isSuperAdmin ? (
        <section className="grid grid-cols-2 gap-3 min-[900px]:grid-cols-4" aria-label="Summary">
          <KpiTile label="Open events" value={open.length} sub="Taking registrations" />
          <KpiTile
            label="Registrations"
            value={open.reduce((n, e) => n + e.active_registrations, 0)}
            sub="Across open events"
          />
          <KpiTile
            label="PoPs waiting"
            value={waiting}
            sub={oldest ? `Oldest ${formatAge(oldest.oldest_proof_at!)}` : 'None waiting'}
            href={oldest ? `${eventHref(oldest.id)}/review` : undefined}
          />
          <KpiTile
            label="Organisers"
            value={organiserCount}
            sub={pendingInvites ? `${pendingInvites} invite${pendingInvites === 1 ? '' : 's'} pending` : 'No invites pending'}
            href="/admin/people"
          />
        </section>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="group" aria-label="Filter events" className="flex gap-1 rounded-lg bg-neutral-100 p-[3px]">
          {FILTERS.map((f) => (
            <button
              key={f}
              type="button"
              aria-pressed={filter === f}
              onClick={() => setFilter(f)}
              className={
                filter === f
                  ? 'min-h-[34px] rounded-md bg-white px-3 text-[13px] font-medium text-neutral-950 shadow-sm'
                  : 'min-h-[34px] rounded-md px-3 text-[13px] font-medium text-neutral-600 hover:text-neutral-950'
              }
            >
              {f === 'all' ? 'All' : PHASE_FILTER_LABEL[f]} <span className="text-neutral-500">{counts[f]}</span>
            </button>
          ))}
        </div>
        <label htmlFor="event-search" className="sr-only">
          Search events
        </label>
        <Input
          id="event-search"
          placeholder="Search events…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="h-10 w-60 bg-white text-sm"
        />
      </div>

      {events.length === 0 ? (
        <Empty>
          {isSuperAdmin ? (
            <>
              <p>No events yet. Create your first event to start taking registrations.</p>
              <Button asChild className="h-10 px-3.5 text-sm">
                <Link href="/admin/events/new">
                  <Plus aria-hidden /> New event
                </Link>
              </Button>
            </>
          ) : (
            <p>You haven&apos;t been added to an event yet. Ask your admin to assign you.</p>
          )}
        </Empty>
      ) : rows.length === 0 ? (
        <Empty>
          <p>{q ? `No events match “${query.trim()}”.` : `No ${PHASE_FILTER_LABEL[filter as PhaseFilter].toLowerCase()} events.`}</p>
        </Empty>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-neutral-200 bg-white">
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <Th>Event</Th>
                <Th>Status</Th>
                <Th>Registrations</Th>
                <Th>PoP</Th>
                {isSuperAdmin ? <Th>Organisers</Th> : null}
                <Th className="text-right">
                  <span className="sr-only">Actions</span>
                </Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((e) => {
                const staff = (e.staff as Staffer[]) ?? []
                const pct = e.capacity ? Math.min(100, Math.round((e.active_registrations / e.capacity) * 100)) : 0
                return (
                  <tr
                    key={e.id}
                    className="cursor-pointer hover:bg-neutral-50"
                    onClick={(ev) => {
                      if ((ev.target as HTMLElement).closest('a,button')) return
                      router.push(eventHref(e.id))
                    }}
                  >
                    <Td>
                      <Link href={eventHref(e.id)} className="flex flex-col gap-0.5 text-neutral-950 no-underline">
                        <span className="font-medium">{e.title}</span>
                        <span className="text-xs text-neutral-500">
                          {formatDateRange(e.starts_at, e.ends_at)}
                          {e.venue ? ` · ${e.venue}` : ''}
                        </span>
                      </Link>
                    </Td>
                    <Td>
                      <PhaseBadge phase={e.phase} />
                    </Td>
                    <Td className="min-w-40">
                      <div className="flex flex-col gap-1.5">
                        <span className="tabular-nums">
                          {e.active_registrations} <span className="text-neutral-500">/ {e.capacity}</span>
                        </span>
                        <div
                          className="h-1.5 overflow-hidden rounded-full bg-neutral-100"
                          role="progressbar"
                          aria-valuenow={pct}
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-label={`${e.title} capacity used`}
                        >
                          <div className="h-full bg-neutral-900" style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    </Td>
                    <Td>
                      {e.proofs_waiting ? (
                        <Link href={`${eventHref(e.id)}/review`}>
                          <Pill tone="amber">{e.proofs_waiting} to review</Pill>
                        </Link>
                      ) : (
                        <span className="text-neutral-500">—</span>
                      )}
                    </Td>
                    {isSuperAdmin ? (
                      <Td className="text-neutral-500">
                        {staff.length ? `${initial(staff[0].name)}${staff.length > 1 ? ` + ${staff.length - 1}` : ''}` : '—'}
                      </Td>
                    ) : null}
                    <Td className="text-right">
                      <Button asChild variant="outline" className="h-8 px-3 text-[13px]">
                        <Link href={eventHref(e.id)} aria-label={`Open ${e.title}`}>
                          Open
                        </Link>
                      </Button>
                    </Td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}

function Th({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <th scope="col" className={`border-b border-neutral-200 px-3 py-2.5 text-left text-xs font-medium whitespace-nowrap text-neutral-500 ${className}`}>
      {children}
    </th>
  )
}

function Td({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <td className={`border-b border-neutral-100 p-3 align-middle ${className}`}>{children}</td>
}

function Empty({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-3 rounded-lg border border-dashed border-neutral-300 bg-white p-6 text-neutral-600">
      {children}
    </div>
  )
}
