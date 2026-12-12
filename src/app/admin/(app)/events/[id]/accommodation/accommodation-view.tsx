'use client'

import { useEffect, useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Download, Plus } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { PageHeader } from '@/components/admin/page-header'
import { KpiTile } from '@/components/admin/kpi-tile'
import { formatDate, formatMoney } from '@/lib/format'
import { GENDER_RULE_LABEL } from '@/lib/add-ons'
import { assignBed, autoAssignBeds, blockBeds, unassignBed } from '../add-on-actions'
import { OptionSheet, type OptionRow } from './option-sheet'
import type { BlockRow, parseSummary } from './summary'

type Waiting = { registrationId: string; ref: string; name: string; gender: 'female' | 'male'; option: string }
type Bed = Awaited<ReturnType<typeof blockBeds>>[number]

export function AccommodationView({
  eventId,
  closeAt,
  canSetUp,
  editable,
  options,
  summary,
  waiting,
}: {
  eventId: string
  closeAt: string | null
  canSetUp: boolean
  editable: boolean
  options: OptionRow[]
  summary: ReturnType<typeof parseSummary>
  waiting: Waiting[]
}) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [assigning, setAssigning] = useState<Waiting | null>(null)
  const [openBlock, setOpenBlock] = useState<BlockRow | null>(null)
  const base = `/admin/events/${eventId}`

  if (!options.length) {
    return (
      <>
        <PageHeader title="Accommodation" description="Beds and rooms for confirmed attendees." />
        <div className="flex flex-col items-start gap-2 rounded-lg border border-dashed border-neutral-300 bg-white p-6 text-neutral-600">
          <p className="font-medium text-neutral-900">No accommodation options yet.</p>
          {canSetUp ? <Link href={`${base}/setup/4`}>Set up accommodation in Stay & travel</Link> : <p>An admin sets up accommodation for this event.</p>}
        </div>
      </>
    )
  }

  const withRooms = options.filter((o) => o.blocks.length)
  const totalBeds = withRooms.reduce((n, o) => n + o.blocks.reduce((m, b) => m + b.capacity, 0), 0)
  const booked = summary.options.filter((o) => o.beds > 0).reduce((n, o) => n + o.booked, 0)
  const limited = options.filter((o) => (o.gender_rule === 'women' || o.gender_rule === 'men') && o.capacity)

  return (
    <>
      <PageHeader
        title="Accommodation"
        description={`Paid add-on · beds held with the seat, confirmed with payment${closeAt ? ` · add-ons close ${formatDate(closeAt)}` : ''}`}
        actions={
          <>
            <Button asChild variant="outline" className="h-10 px-3.5 text-sm">
              <a href={`${base}/accommodation/rooms`} download>
                <Download className="size-4" aria-hidden /> Export room list
              </a>
            </Button>
            <Button
              className="h-10 px-3.5 text-sm"
              disabled={pending || !editable || !waiting.length}
              onClick={() =>
                start(async () => {
                  const r = await autoAssignBeds(eventId)
                  if (!r.ok) return void toast.error(r.error)
                  toast.success(r.data.count ? `${r.data.count} bed${r.data.count === 1 ? '' : 's'} assigned.` : 'Nobody could be given a bed. Check room space.')
                  router.refresh()
                })
              }
            >
              Assign beds automatically
            </Button>
          </>
        }
      />

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <KpiTile label="Beds booked" value={booked} sub={`of ${totalBeds} beds`} />
        {limited.slice(0, 2).map((o) => (
          <KpiTile key={o.id} label={o.name} value={`${o.booked} / ${o.capacity}`} sub={`${Math.max(0, o.capacity! - o.booked)} left`} />
        ))}
        <KpiTile label="Waiting for a bed" value={summary.waiting} sub="Paid, not yet assigned" tone={summary.waiting ? 'amber' : undefined} />
      </div>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <section className="flex min-w-0 flex-col gap-3 rounded-lg border border-neutral-200 bg-white p-5" aria-label="Options attendees can book">
          <div className="flex items-center justify-between">
            <h2 className="text-[15px] font-semibold">Options attendees can book</h2>
            {canSetUp ? (
              <OptionSheet
                eventId={eventId}
                option={null}
                readOnly={false}
                trigger={
                  <Button variant="outline" size="sm">
                    <Plus className="size-4" aria-hidden /> Add option
                  </Button>
                }
              />
            ) : null}
          </div>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Option</TableHead>
                <TableHead>Price</TableHead>
                <TableHead>Booked</TableHead>
                <TableHead className="w-16">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {options.map((o) => (
                <TableRow key={o.id}>
                  <TableCell>
                    <span className="font-medium">{o.name}</span>
                    <span className="block text-xs text-neutral-500">{GENDER_RULE_LABEL[o.gender_rule]}</span>
                  </TableCell>
                  <TableCell className="tabular-nums">{formatMoney(o.price)}</TableCell>
                  <TableCell className="min-w-32">
                    {o.capacity ? (
                      <>
                        <Bar value={o.booked} max={o.capacity} />
                        <span className="text-xs text-neutral-600 tabular-nums">
                          {o.booked} / {o.capacity}
                        </span>
                      </>
                    ) : (
                      <span className="text-sm tabular-nums">{o.booked} · no limit</span>
                    )}
                  </TableCell>
                  <TableCell>
                    <OptionSheet
                      eventId={eventId}
                      option={o}
                      readOnly={!canSetUp}
                      trigger={
                        <Button variant="ghost" size="sm" aria-label={`${canSetUp ? 'Edit' : 'View'} ${o.name}`}>
                          {canSetUp ? 'Edit' : 'View'}
                        </Button>
                      }
                    />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </section>

        <section className="flex min-w-0 flex-col gap-3 rounded-lg border border-neutral-200 bg-white p-5" aria-label="Blocks and rooms">
          <div className="flex items-center justify-between">
            <h2 className="text-[15px] font-semibold">Blocks and rooms</h2>
            {canSetUp && withRooms[0] ? (
              <OptionSheet
                eventId={eventId}
                option={withRooms[0]}
                readOnly={false}
                trigger={
                  <Button variant="outline" size="sm">
                    <Plus className="size-4" aria-hidden /> Add block
                  </Button>
                }
              />
            ) : null}
          </div>
          {withRooms.length ? (
            withRooms.map((o) => (
              <div key={o.id} className="flex flex-col gap-1.5">
                <h3 className="text-xs font-semibold tracking-wide text-neutral-500 uppercase">{o.name}</h3>
                <ul className="flex flex-col gap-1">
                  {summary.blocks
                    .filter((b) => b.option_id === o.id)
                    .map((b) => (
                      <li key={b.id}>
                        <button
                          type="button"
                          onClick={() => setOpenBlock(b)}
                          className="grid w-full grid-cols-[minmax(0,1fr)_120px_64px] items-center gap-3 rounded-md px-2 py-1.5 text-left text-sm hover:bg-neutral-50"
                        >
                          <span className="truncate font-medium">
                            {b.name}
                            {b.gender ? <span className="font-normal text-neutral-500"> · {b.gender === 'female' ? 'women' : 'men'}</span> : null}
                          </span>
                          <Bar value={b.assigned} max={b.capacity} />
                          <span className="text-right text-xs text-neutral-600 tabular-nums">
                            {b.assigned}/{b.capacity}
                          </span>
                        </button>
                      </li>
                    ))}
                </ul>
              </div>
            ))
          ) : (
            <p className="text-sm text-neutral-500">No rooms yet. Add rooms to an option so people can be given beds.</p>
          )}
          <p className="text-[13px] text-neutral-500">
            Dorms and shared rooms are filled by gender from the registration. Capacity stops bookings when a type is full.
          </p>
        </section>
      </div>

      <section className="flex flex-col gap-3 rounded-lg border border-neutral-200 bg-white p-5" aria-label="Waiting for a bed">
        <h2 className="text-[15px] font-semibold">Waiting for a bed</h2>
        {waiting.length ? (
          <ul className="flex flex-col divide-y divide-neutral-100">
            {waiting.map((w) => (
              <li key={w.registrationId} className="flex items-center justify-between gap-3 py-2.5">
                <span className="flex flex-col">
                  <Link href={`${base}/registrations/${w.ref}`} className="text-sm font-medium">
                    {w.name}
                  </Link>
                  <span className="text-[13px] text-neutral-500">
                    {w.option} · {w.gender === 'female' ? 'Female' : 'Male'} · <span className="font-mono">{w.ref}</span>
                  </span>
                </span>
                <Button size="sm" variant="outline" disabled={!editable} onClick={() => setAssigning(w)}>
                  Assign
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-neutral-500">Everyone who paid for a bed has one.</p>
        )}
      </section>

      {assigning ? (
        <AssignDialog
          eventId={eventId}
          person={assigning}
          blocks={summary.blocks.filter((b) => options.find((o) => o.name === assigning.option)?.id === b.option_id)}
          onClose={() => setAssigning(null)}
          onDone={() => {
            setAssigning(null)
            router.refresh()
          }}
        />
      ) : null}
      <BlockSheet
        eventId={eventId}
        block={openBlock}
        editable={editable}
        onClose={() => setOpenBlock(null)}
        onChanged={() => router.refresh()}
      />
    </>
  )
}

function Bar({ value, max }: { value: number; max: number }) {
  const pct = max ? Math.min(100, Math.round((value / max) * 100)) : 0
  return (
    <span className="block h-1.5 w-full overflow-hidden rounded-full bg-neutral-100" aria-hidden>
      <span className={`block h-full ${pct >= 100 ? 'bg-amber-600' : 'bg-neutral-900'}`} style={{ width: `${pct}%` }} />
    </span>
  )
}

function AssignDialog({
  eventId,
  person,
  blocks,
  onClose,
  onDone,
}: {
  eventId: string
  person: Waiting
  blocks: BlockRow[]
  onClose: () => void
  onDone: () => void
}) {
  // Rooms with space whose gender (set by the first bed) matches.
  const fits = blocks.filter((b) => b.assigned < b.capacity && (!b.gender || b.gender === person.gender))
  const [blockId, setBlockId] = useState(fits[0]?.id ?? '')
  const [loaded, setLoaded] = useState<{ blockId: string; beds: Bed[] } | null>(null)
  const beds = loaded?.blockId === blockId ? loaded.beds : null
  const [picked, setBed] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()

  useEffect(() => {
    if (!blockId) return
    let live = true
    blockBeds(blockId).then((rows) => live && setLoaded({ blockId, beds: rows }))
    return () => {
      live = false
    }
  }, [blockId])

  const free = (beds ?? []).filter((b) => !b.registration_id)
  const bed = free.some((b) => String(b.bed_number) === picked) ? picked : String(free[0]?.bed_number ?? '')

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Give {person.name} a bed</DialogTitle>
          <DialogDescription>
            {person.option} · {person.gender === 'female' ? 'Female' : 'Male'}
          </DialogDescription>
        </DialogHeader>
        {fits.length ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1.5 text-sm font-medium">
              Room
              <select value={blockId} onChange={(e) => setBlockId(e.target.value)} className="h-9 rounded-md border border-neutral-200 bg-white px-2 text-sm">
                {fits.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} · {b.capacity - b.assigned} free
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1.5 text-sm font-medium">
              Bed
              <select
                value={bed}
                onChange={(e) => setBed(e.target.value)}
                disabled={!beds}
                className="h-9 rounded-md border border-neutral-200 bg-white px-2 text-sm"
              >
                {free.map((b) => (
                  <option key={b.bed_number} value={b.bed_number}>
                    Bed {b.bed_number}
                  </option>
                ))}
              </select>
            </label>
          </div>
        ) : (
          <p className="text-sm text-neutral-600">No room for {person.option.toLowerCase()} has a free bed for them. Add rooms to the option first.</p>
        )}
        {error ? (
          <p role="alert" className="text-sm text-red-700">
            {error}
          </p>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={pending || !blockId || !bed}
            onClick={() =>
              start(async () => {
                const r = await assignBed(eventId, person.registrationId, blockId, Number(bed))
                if (!r.ok) return setError(r.error)
                toast.success(`${person.name} has a bed.`)
                onDone()
              })
            }
          >
            Assign bed
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function BlockSheet({
  eventId,
  block,
  editable,
  onClose,
  onChanged,
}: {
  eventId: string
  block: BlockRow | null
  editable: boolean
  onClose: () => void
  onChanged: () => void
}) {
  const [loaded, setLoaded] = useState<{ blockId: string; beds: Bed[] } | null>(null)
  const beds = block && loaded?.blockId === block.id ? loaded.beds : null
  const setBeds = (fn: (all: Bed[] | null) => Bed[]) => block && setLoaded({ blockId: block.id, beds: fn(beds) })
  const [pending, start] = useTransition()

  useEffect(() => {
    if (!block) return
    let live = true
    blockBeds(block.id).then((rows) => live && setLoaded({ blockId: block.id, beds: rows }))
    return () => {
      live = false
    }
  }, [block])

  return (
    <Sheet open={Boolean(block)} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full sm:max-w-md">
        <SheetHeader>
          <SheetTitle>{block?.name}</SheetTitle>
          <SheetDescription>
            {block ? `${block.assigned} of ${block.capacity} beds taken` : ''}
            {block?.gender ? ` · ${block.gender === 'female' ? 'women' : 'men'}` : ''}
          </SheetDescription>
        </SheetHeader>
        <ul className="flex flex-col divide-y divide-neutral-100 px-4">
          {(beds ?? []).map((b) => (
            <li key={b.bed_number} className="flex items-center justify-between gap-3 py-2 text-sm">
              <span className="w-14 text-neutral-500 tabular-nums">Bed {b.bed_number}</span>
              <span className="flex-1">
                {b.registration_id ? (
                  <>
                    {b.full_name} <span className="font-mono text-xs text-neutral-500">{b.reg_number}</span>
                  </>
                ) : (
                  <span className="text-neutral-400">Free</span>
                )}
              </span>
              {b.registration_id && editable ? (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={pending}
                  onClick={() =>
                    start(async () => {
                      const r = await unassignBed(eventId, b.registration_id!)
                      if (!r.ok) return void toast.error(r.error)
                      toast.success('Bed freed. They’re back on the waiting list.')
                      setBeds((all) => (all ?? []).map((x) => (x.bed_number === b.bed_number ? { ...x, registration_id: null, full_name: null, reg_number: null } : x)) as Bed[])
                      onChanged()
                    })
                  }
                >
                  Unassign
                </Button>
              ) : null}
            </li>
          ))}
          {!beds ? <li className="py-6 text-center text-sm text-neutral-500">Loading…</li> : null}
        </ul>
      </SheetContent>
    </Sheet>
  )
}
