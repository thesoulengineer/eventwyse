'use client'

import { useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Plus } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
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
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { PageHeader } from '@/components/admin/page-header'
import { WizardStepper } from '@/components/admin/wizard-stepper'
import { formatMoney, formatTime } from '@/lib/format'
import { GENDER_RULE_LABEL, layoutName } from '@/lib/add-ons'
import { Section, Toggle } from '../../../basics-form'
import { setAccommodationOffered, setTransport } from '../../add-on-actions'
import { OptionSheet, type OptionRow } from '../../accommodation/option-sheet'
import { AddOnsClose } from './add-ons-close'

export type BusRow = {
  id: string
  name: string
  rows: number
  seats_left: number
  seats_right: number
  seat_count: number | null
  pickup_point: string | null
  departs_at: string | null
}

export function StaySetup({
  eventId,
  options,
  transport,
  busPrice,
  buses,
  closeDate,
}: {
  eventId: string
  options: OptionRow[]
  transport: boolean
  busPrice: number
  buses: BusRow[]
  closeDate: string
}) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [confirmOff, setConfirmOff] = useState(false)
  const [price, setPrice] = useState(String(busPrice))
  const [priceError, setPriceError] = useState<string | null>(null)
  const offered = options.length > 0
  const anyBooked = options.some((o) => o.booked > 0)

  function run(fn: () => Promise<{ ok: boolean; error?: string }>, done?: string) {
    start(async () => {
      const r = await fn()
      if (!r.ok) toast.error(r.error)
      else if (done) toast.success(done)
      router.refresh()
    })
  }

  function saveTransport(enabled: boolean) {
    start(async () => {
      const r = await setTransport(eventId, { enabled, price })
      setPriceError(r.ok ? null : r.error)
      router.refresh()
    })
  }

  return (
    <>
      <PageHeader
        title="Stay & travel"
        description="Step 4 of 5 · beds and buses are paid add-ons"
        actions={
          <>
            <Button asChild variant="outline" className="h-10 px-3.5 text-sm">
              <Link href={`/admin/events/${eventId}/setup/3`}>← Back</Link>
            </Button>
            <Button asChild className="h-10 px-3.5 text-sm">
              <Link href={`/admin/events/${eventId}/setup/5`}>Continue →</Link>
            </Button>
          </>
        }
      />
      <div className="grid gap-5 lg:grid-cols-[240px_minmax(0,1fr)]">
        <WizardStepper current={4} eventId={eventId} />
        <div className="grid min-w-0 content-start gap-5">
          <Section
            title="Accommodation"
            note={
              <div className="pt-2">
                <Toggle
                  id="offer-accommodation"
                  label="Offer accommodation"
                  hint={
                    anyBooked
                      ? 'Attendees have already booked beds.'
                      : 'Attendees choose a bed type when they register. Full types can’t be picked.'
                  }
                  checked={offered}
                  disabled={pending || anyBooked}
                  onChange={(on) => (on ? run(() => setAccommodationOffered(eventId, true), 'Starting options added. Set their prices and rooms.') : setConfirmOff(true))}
                />
              </div>
            }
          >
            {offered ? (
              <>
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold">Bed options</h3>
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
                </div>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Option</TableHead>
                      <TableHead>Price</TableHead>
                      <TableHead>Beds</TableHead>
                      <TableHead>Who</TableHead>
                      <TableHead className="w-20">
                        <span className="sr-only">Actions</span>
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {options.map((o) => (
                      <TableRow key={o.id}>
                        <TableCell className="font-medium">{o.name}</TableCell>
                        <TableCell className="tabular-nums">{formatMoney(o.price)}</TableCell>
                        <TableCell className="tabular-nums">
                          {o.capacity ?? 'No limit'}
                          {o.blocks.length ? (
                            <span className="block text-xs text-neutral-500">
                              {o.blocks.length} room{o.blocks.length === 1 ? '' : 's'}
                            </span>
                          ) : null}
                        </TableCell>
                        <TableCell>{GENDER_RULE_LABEL[o.gender_rule]}</TableCell>
                        <TableCell>
                          <OptionSheet
                            eventId={eventId}
                            option={o}
                            readOnly={false}
                            trigger={
                              <Button variant="ghost" size="sm" aria-label={`Edit ${o.name}`}>
                                Edit
                              </Button>
                            }
                          />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                <p className="text-[13px] text-neutral-500">
                  Once there are options, everyone picks one, so keep a free option such as “Not staying”.
                </p>
              </>
            ) : null}
          </Section>

          <Section
            title="Transport"
            note={
              <div className="pt-2">
                <Toggle
                  id="offer-transport"
                  label="Offer transport"
                  hint="A return bus seat, paid with the rest. Seat picking opens once it’s paid."
                  checked={transport}
                  disabled={pending}
                  onChange={(on) => saveTransport(on)}
                />
              </div>
            }
          >
            {transport ? (
              <>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="bus-price" className="text-sm font-medium">
                    Seat price (return)
                  </label>
                  <span className="relative w-40">
                    <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-sm text-neutral-500">P</span>
                    <Input
                      id="bus-price"
                      inputMode="decimal"
                      value={price}
                      onChange={(e) => setPrice(e.target.value)}
                      onBlur={() => Number(price) !== busPrice && saveTransport(true)}
                      className="pl-7 tabular-nums"
                      aria-invalid={priceError ? true : undefined}
                    />
                  </span>
                  {priceError ? (
                    <span role="alert" className="text-sm text-red-700">
                      {priceError}
                    </span>
                  ) : null}
                </div>
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold">Buses</h3>
                  <Button asChild variant="outline" size="sm">
                    <Link href={`/admin/events/${eventId}/transport/buses/new`}>
                      <Plus className="size-4" aria-hidden /> Add bus
                    </Link>
                  </Button>
                </div>
                {buses.length ? (
                  <ul className="flex flex-col divide-y divide-neutral-100 rounded-md border border-neutral-200">
                    {buses.map((b) => (
                      <li key={b.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
                        <span className="flex flex-col">
                          <span className="text-sm font-medium">
                            {b.name} · {layoutName(b.rows, b.seats_left, b.seats_right)} {b.seats_left}+{b.seats_right} · {b.seat_count} seats
                          </span>
                          <span className="text-[13px] text-neutral-500">
                            {b.pickup_point || 'Pickup point not set'} · {b.departs_at ? formatTime(b.departs_at) : 'time not set'}
                          </span>
                        </span>
                        <Button asChild variant="ghost" size="sm">
                          <Link href={`/admin/events/${eventId}/transport/buses/${b.id}`} aria-label={`Edit ${b.name}`}>
                            Edit
                          </Link>
                        </Button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-neutral-500">No buses yet. Add one so attendees can pick a seat.</p>
                )}
              </>
            ) : null}
          </Section>

          {offered || transport ? (
            <Section title="Deadline">
              <AddOnsClose
                eventId={eventId}
                initial={closeDate}
                hint="One deadline for meals, beds and the bus. After it, numbers are final and no more add-on payments are accepted."
              />
            </Section>
          ) : null}
        </div>
      </div>

      <AlertDialog open={confirmOff} onOpenChange={setConfirmOff}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove all bed options?</AlertDialogTitle>
            <AlertDialogDescription>The options and their rooms are deleted. You can turn accommodation on again later.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep them</AlertDialogCancel>
            <AlertDialogAction onClick={() => run(() => setAccommodationOffered(eventId, false), 'Accommodation removed.')}>Remove</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
