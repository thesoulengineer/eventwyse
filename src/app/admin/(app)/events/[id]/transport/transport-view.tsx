'use client'

import { useEffect, useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Download, MoreHorizontal, Plus } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { PageHeader } from '@/components/admin/page-header'
import { Pill } from '@/components/admin/pill'
import { SeatLegend, SeatPlan, type SeatState } from '@/components/admin/seat-plan'
import { formatTime } from '@/lib/format'
import { cn } from '@/lib/utils'
import { Toggle } from '../../basics-form'
import { moveSeat, seatMap, setSeatSwitch, setTransport, unassignSeat, type SeatSwitch } from '../add-on-actions'
import { AddOnsClose } from '../setup/[step]/add-ons-close'

export type BusSummary = {
  id: string
  name: string
  plate: string | null
  rows: number
  seats_left: number
  seats_right: number
  seat_count: number
  departs_at: string | null
  pickup_point: string | null
  conductor_name: string | null
  conductor_phone: string | null
  taken: number
  held: number
  free: number
  boarded?: number
  departed_at?: string | null
}
export type Passenger = { seat: number; boardedAt: string | null; registrationId: string; ref: string; name: string; whatsapp: string }
export type Rider = { registration_id: string; reg_number: string; full_name: string; whatsapp: string }
export type Missed = Rider & { bus_id: string; bus: string; seat_number: number; missed_at: string }

export function TransportView({
  eventId,
  editable,
  isSuperAdmin,
  transport,
  busPrice,
  closeDate,
  switches,
  buses,
  busId,
  passengers,
  withoutSeat,
  missed,
  tab,
}: {
  eventId: string
  editable: boolean
  isSuperAdmin: boolean
  transport: boolean
  busPrice: number
  closeDate: string
  switches: Record<SeatSwitch, boolean>
  buses: BusSummary[]
  busId: string | null
  passengers: Passenger[]
  withoutSeat: Rider[]
  missed: Missed[]
  tab: 'manifest' | 'no-seat' | 'missed'
}) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [price, setPrice] = useState(String(busPrice))
  const [moving, setMoving] = useState<{ registrationId: string; name: string; busId: string | null; seat: number | null } | null>(null)
  const base = `/admin/events/${eventId}/transport`
  const bus = buses.find((b) => b.id === busId) ?? null
  const totalHeld = buses.reduce((n, b) => n + b.held, 0)

  function run(fn: () => Promise<{ ok: boolean; error?: string }>, done?: string) {
    start(async () => {
      const r = await fn()
      if (!r.ok) toast.error(r.error)
      else if (done) toast.success(done)
      router.refresh()
    })
  }

  if (!transport) {
    return (
      <>
        <PageHeader title="Transport" description="Buses, seats and who’s on which bus." />
        <div className="flex flex-col items-start gap-2 rounded-lg border border-dashed border-neutral-300 bg-white p-6 text-neutral-600">
          <p className="font-medium text-neutral-900">This event doesn’t offer transport.</p>
          {isSuperAdmin && editable ? <Link href={`/admin/events/${eventId}/setup/4`}>Set up transport in Stay & travel</Link> : null}
        </div>
      </>
    )
  }

  return (
    <>
      <PageHeader
        title="Transport"
        description="Buses, seats and who’s on which bus."
        actions={
          <>
            {bus ? (
              <Button asChild variant="outline" className="h-10 px-3.5 text-sm">
                <a href={`${base}/manifest?bus=${bus.id}`} download>
                  <Download className="size-4" aria-hidden /> Download manifest
                </a>
              </Button>
            ) : null}
            {editable ? (
              <Button asChild className="h-10 px-3.5 text-sm">
                <Link href={`${base}/buses/new`}>
                  <Plus className="size-4" aria-hidden /> Add bus
                </Link>
              </Button>
            ) : null}
          </>
        }
      />

      {buses.length ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" role="list" aria-label="Buses">
          {buses.map((b) => {
            const used = b.seat_count - b.free
            return (
              <Link
                key={b.id}
                role="listitem"
                href={`${base}?bus=${b.id}`}
                aria-current={b.id === busId ? 'true' : undefined}
                className={cn(
                  'flex flex-col gap-2 rounded-lg border bg-white p-4 no-underline',
                  b.id === busId ? 'border-neutral-900 ring-1 ring-neutral-900' : 'border-neutral-200 hover:border-neutral-300',
                )}
              >
                <span className="flex items-baseline justify-between gap-2">
                  <span className="font-semibold text-neutral-950">{b.name}</span>
                  <span className="text-sm text-neutral-600 tabular-nums">
                    {b.free} of {b.seat_count} free
                  </span>
                </span>
                <span className="h-1.5 overflow-hidden rounded-full bg-neutral-100" aria-hidden>
                  <span className="block h-full bg-neutral-900" style={{ width: `${Math.round((used / b.seat_count) * 100)}%` }} />
                </span>
                <span className="text-[13px] text-neutral-500">
                  {b.departed_at
                    ? `Left ${formatTime(b.departed_at)}`
                    : `Departs ${b.departs_at ? formatTime(b.departs_at) : 'time not set'}`}{' '}
                  · {b.pickup_point || 'pickup not set'}
                </span>
                {b.boarded || b.departed_at ? (
                  <span className="text-[13px] font-medium text-neutral-700 tabular-nums">
                    On board {b.boarded ?? 0} of {b.taken}
                  </span>
                ) : null}
              </Link>
            )
          })}
        </div>
      ) : (
        <div className="flex flex-col items-start gap-2 rounded-lg border border-dashed border-neutral-300 bg-white p-6 text-neutral-600">
          <p className="font-medium text-neutral-900">No buses yet.</p>
          {editable ? <Link href={`${base}/buses/new`}>+ Add bus</Link> : null}
        </div>
      )}
      {withoutSeat.length ? (
        <p className="text-sm text-amber-800">
          {withoutSeat.length} paid for the bus but {withoutSeat.length === 1 ? 'hasn’t' : 'haven’t'} got a seat.{' '}
          <Link href={`${base}?${busId ? `bus=${busId}&` : ''}tab=no-seat`}>See who</Link>
        </p>
      ) : null}

      <div className="grid gap-5 xl:grid-cols-[320px_minmax(0,1fr)]">
        <section className="flex flex-col gap-4 self-start rounded-lg border border-neutral-200 bg-white p-5" aria-label="Seat rules">
          <h2 className="text-[15px] font-semibold">Seat rules</h2>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="seat-price" className="text-sm font-medium">
              Seat price (return)
            </label>
            <span className="relative w-40">
              <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-sm text-neutral-500">P</span>
              <Input
                id="seat-price"
                inputMode="decimal"
                value={price}
                disabled={!isSuperAdmin || !editable || pending}
                onChange={(e) => setPrice(e.target.value)}
                onBlur={() => Number(price) !== busPrice && run(() => setTransport(eventId, { enabled: true, price }), 'Saved.')}
                className="pl-7 tabular-nums"
              />
            </span>
          </div>
          <AddOnsClose
            eventId={eventId}
            initial={closeDate}
            disabled={!isSuperAdmin || !editable}
            hint={isSuperAdmin ? 'Also closes meal and bed changes.' : 'Only an admin can change prices and this date.'}
          />
          <Toggle
            id="seat-self-pick"
            label="Attendees pick their own seat"
            hint={switches.seat_self_pick ? 'Opens once their bus payment is confirmed.' : 'You give everyone a seat from the No seat yet tab.'}
            checked={switches.seat_self_pick}
            disabled={!editable || pending}
            onChange={(on) => run(() => setSeatSwitch(eventId, 'seat_self_pick', on))}
          />
          <Toggle
            id="seat-holds"
            label="Hold seats for leaders"
            hint={`${totalHeld} seat${totalHeld === 1 ? '' : 's'} held across ${buses.length} bus${buses.length === 1 ? '' : 'es'}. Set them on each bus’s seat plan.`}
            checked={switches.seat_holds_on}
            disabled={!editable || pending}
            onChange={(on) => run(() => setSeatSwitch(eventId, 'seat_holds_on', on))}
          />
          <Toggle
            id="seat-changes"
            label="Seat changes after picking"
            hint={switches.seat_changes_staff_only ? 'Organisers only.' : 'Attendees can change until add-ons close.'}
            checked={switches.seat_changes_staff_only}
            disabled={!editable || pending}
            onChange={(on) => run(() => setSeatSwitch(eventId, 'seat_changes_staff_only', on))}
          />
        </section>

        <section className="flex min-w-0 flex-col gap-3 rounded-lg border border-neutral-200 bg-white p-5" aria-label="Passengers">
          <div role="tablist" aria-label="Passengers" className="flex gap-1 border-b border-neutral-200">
            <TabLink active={tab === 'manifest'} href={`${base}${busId ? `?bus=${busId}` : ''}`}>
              {bus ? `${bus.name} manifest` : 'Manifest'}
            </TabLink>
            <TabLink active={tab === 'no-seat'} href={`${base}?${busId ? `bus=${busId}&` : ''}tab=no-seat`}>
              No seat yet ({withoutSeat.length})
            </TabLink>
            {missed.length ? (
              <TabLink active={tab === 'missed'} href={`${base}?${busId ? `bus=${busId}&` : ''}tab=missed`}>
                Missed the bus ({missed.length})
              </TabLink>
            ) : null}
          </div>

          {tab === 'manifest' ? (
            bus ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-neutral-600">
                  <span>
                    Conductor {bus.conductor_name || 'not set'}
                    {bus.conductor_phone ? ` · ${bus.conductor_phone}` : ''}
                  </span>
                  {editable ? <Link href={`${base}/buses/${bus.id}`}>See seat plan</Link> : null}
                </div>
                {passengers.length ? (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-16">Seat</TableHead>
                        <TableHead>Name</TableHead>
                        <TableHead>WhatsApp</TableHead>
                        <TableHead>Boarding</TableHead>
                        <TableHead className="w-28">
                          <span className="sr-only">Actions</span>
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {passengers.map((p) => (
                        <TableRow key={p.registrationId}>
                          <TableCell className="font-semibold tabular-nums">{p.seat}</TableCell>
                          <TableCell>
                            <Link href={`/admin/events/${eventId}/registrations/${p.ref}`} className="font-medium">
                              {p.name}
                            </Link>
                            <span className="block font-mono text-xs text-neutral-500">{p.ref}</span>
                          </TableCell>
                          <TableCell className="tabular-nums">{p.whatsapp}</TableCell>
                          <TableCell>{p.boardedAt ? <Pill tone="green">On board</Pill> : '—'}</TableCell>
                          <TableCell className="text-right">
                            <span className="flex justify-end gap-1">
                              <Button
                                variant="outline"
                                size="sm"
                                disabled={pending}
                                onClick={() => setMoving({ registrationId: p.registrationId, name: p.name, busId: bus.id, seat: p.seat })}
                              >
                                Move
                              </Button>
                              <DropdownMenu>
                                <DropdownMenuTrigger asChild>
                                  <Button variant="ghost" size="icon" aria-label={`More for ${p.name}`}>
                                    <MoreHorizontal className="size-4" aria-hidden />
                                  </Button>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end">
                                  <DropdownMenuItem
                                    onSelect={() => {
                                      if (window.confirm(`Take ${p.name} off ${bus.name}? They keep the bus booking and can be given a seat again.`))
                                        run(() => unassignSeat(eventId, p.registrationId), 'Seat freed.')
                                    }}
                                  >
                                    Unassign seat
                                  </DropdownMenuItem>
                                </DropdownMenuContent>
                              </DropdownMenu>
                            </span>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                ) : (
                  <p className="py-6 text-center text-sm text-neutral-500">Nobody has a seat on {bus.name} yet.</p>
                )}
              </>
            ) : (
              <p className="py-6 text-center text-sm text-neutral-500">Add a bus to see its manifest.</p>
            )
          ) : tab === 'missed' ? (
            missed.length ? (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead>Bus</TableHead>
                    <TableHead className="w-16">Seat</TableHead>
                    <TableHead>WhatsApp</TableHead>
                    <TableHead>Bus left</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {missed.map((m) => (
                    <TableRow key={m.registration_id}>
                      <TableCell>
                        <Link href={`/admin/events/${eventId}/registrations/${m.reg_number}`} className="font-medium">
                          {m.full_name}
                        </Link>
                        <span className="block font-mono text-xs text-neutral-500">{m.reg_number}</span>
                      </TableCell>
                      <TableCell>{m.bus}</TableCell>
                      <TableCell className="tabular-nums">{m.seat_number}</TableCell>
                      <TableCell className="tabular-nums">{m.whatsapp}</TableCell>
                      <TableCell className="tabular-nums">{formatTime(m.missed_at)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : (
              <p className="py-6 text-center text-sm text-neutral-500">Nobody missed a bus.</p>
            )
          ) : withoutSeat.length ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>WhatsApp</TableHead>
                  <TableHead className="w-32">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {withoutSeat.map((r) => (
                  <TableRow key={r.registration_id}>
                    <TableCell>
                      <Link href={`/admin/events/${eventId}/registrations/${r.reg_number}`} className="font-medium">
                        {r.full_name}
                      </Link>
                      <span className="block font-mono text-xs text-neutral-500">{r.reg_number}</span>
                    </TableCell>
                    <TableCell className="tabular-nums">{r.whatsapp}</TableCell>
                    <TableCell className="text-right">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={!buses.length || pending}
                        onClick={() => setMoving({ registrationId: r.registration_id, name: r.full_name, busId: busId, seat: null })}
                      >
                        Assign seat
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ) : (
            <p className="py-6 text-center text-sm text-neutral-500">Everyone who paid for the bus has a seat.</p>
          )}
        </section>
      </div>

      {moving ? (
        <MoveDialog
          eventId={eventId}
          buses={buses}
          moving={moving}
          onClose={() => setMoving(null)}
          onDone={() => {
            setMoving(null)
            router.refresh()
          }}
        />
      ) : null}
    </>
  )
}

function TabLink({ active, href, children }: { active: boolean; href: string; children: React.ReactNode }) {
  return (
    <Link
      role="tab"
      aria-selected={active}
      href={href}
      className={cn(
        '-mb-px border-b-2 px-3 py-2 text-sm font-medium no-underline',
        active ? 'border-neutral-900 text-neutral-950' : 'border-transparent text-neutral-500 hover:text-neutral-900',
      )}
    >
      {children}
    </Link>
  )
}

function MoveDialog({
  eventId,
  buses,
  moving,
  onClose,
  onDone,
}: {
  eventId: string
  buses: BusSummary[]
  moving: { registrationId: string; name: string; busId: string | null; seat: number | null }
  onClose: () => void
  onDone: () => void
}) {
  const [busId, setBusId] = useState(moving.busId ?? buses[0]?.id ?? '')
  const [loaded, setLoaded] = useState<{ busId: string; states: Record<number, SeatState> } | null>(null)
  const states = loaded?.busId === busId ? loaded.states : null
  const [seat, setSeat] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const bus = buses.find((b) => b.id === busId)

  useEffect(() => {
    let live = true
    seatMap(busId).then((rows) => {
      if (!live) return
      setLoaded({ busId, states: Object.fromEntries(rows.map((r) => [r.seat_number, r.state as SeatState])) })
    })
    return () => {
      live = false
    }
  }, [busId])

  function save() {
    if (!seat) return setError('Pick a free seat.')
    start(async () => {
      const r = await moveSeat(eventId, moving.registrationId, busId, seat)
      if (!r.ok) return setError(r.error)
      toast.success(`${moving.name} is in seat ${seat} on ${bus?.name}.`)
      onDone()
    })
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{moving.seat ? `Move ${moving.name}` : `Give ${moving.name} a seat`}</DialogTitle>
          <DialogDescription>
            {moving.seat ? `Now in seat ${moving.seat}. ` : ''}Pick a free seat. A held seat can be used: its hold is released.
          </DialogDescription>
        </DialogHeader>
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          Bus
          <select
            value={busId}
            onChange={(e) => {
              setBusId(e.target.value)
              setSeat(null)
            }} className="h-9 rounded-md border border-neutral-200 bg-white px-2 text-sm">
            {buses.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name} · {b.free} free
              </option>
            ))}
          </select>
        </label>
        {bus && states ? (
          <SeatPlan
            label={`${bus.name} seats`}
            rows={bus.rows}
            left={bus.seats_left}
            right={bus.seats_right}
            states={states}
            selected={seat}
            onSeat={(n) => {
              setSeat(n)
              setError(null)
            }}
            enabled={(_, s) => s === 'free' || s === 'held'}
          />
        ) : (
          <p className="py-8 text-center text-sm text-neutral-500">Loading seats…</p>
        )}
        <SeatLegend />
        {error ? (
          <p role="alert" className="text-sm text-red-700">
            {error}
          </p>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} disabled={pending || !seat}>
            {seat ? `Seat ${seat}` : 'Pick a seat'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
