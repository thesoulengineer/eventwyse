'use client'

import { useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ArrowDown, ArrowUp, Check, Minus, Plus, Trash2 } from 'lucide-react'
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
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { PageHeader } from '@/components/admin/page-header'
import { WizardStepper } from '@/components/admin/wizard-stepper'
import { formatMoney } from '@/lib/format'
import { MEALS, MEAL_LABEL, dayLabel, type Meal } from '@/lib/add-ons'
import { cn } from '@/lib/utils'
import { Section, Toggle } from '../../../basics-form'
import {
  addPackage,
  deletePackage,
  removeSlots,
  reorderPackages,
  setMealsOffered,
  setPackageSlot,
  setSlot,
  updatePackage,
} from '../../add-on-actions'
import { AddOnsClose } from './add-ons-close'

export type Slot = { id: string; day: string; meal: Meal }
export type Package = { id: string; name: string; price: number; slotIds: string[]; sold: number }

export function CateringSetup({
  eventId,
  days,
  slots,
  packages,
  closeDate,
}: {
  eventId: string
  days: string[]
  slots: Slot[]
  packages: Package[]
  closeDate: string
}) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [selected, setSelected] = useState(packages[0]?.id ?? null)
  const [confirmOff, setConfirmOff] = useState(false)
  const offered = packages.length > 0
  const anySold = packages.some((p) => p.sold > 0)
  const pkg = packages.find((p) => p.id === selected) ?? packages[0] ?? null
  const outside = slots.filter((s) => !days.includes(s.day))

  function run(fn: () => Promise<{ ok: boolean; error?: string }>, done?: string) {
    start(async () => {
      const r = await fn()
      if (!r.ok) toast.error(r.error)
      else if (done) toast.success(done)
      router.refresh()
    })
  }

  return (
    <>
      <PageHeader
        title="Catering"
        description="Step 3 of 5 · meal packages attendees can add"
        actions={
          <>
            <Button asChild variant="outline" className="h-10 px-3.5 text-sm">
              <Link href={`/admin/events/${eventId}/setup/2`}>← Back</Link>
            </Button>
            <Button asChild className="h-10 px-3.5 text-sm">
              <Link href={`/admin/events/${eventId}/setup/4`}>Continue →</Link>
            </Button>
          </>
        }
      />
      <div className="grid gap-5 lg:grid-cols-[240px_minmax(0,1fr)]">
        <WizardStepper current={3} eventId={eventId} />
        <div className="grid min-w-0 content-start gap-5">
          <section className="rounded-lg border border-neutral-200 bg-white p-5" aria-label="Offer meals">
            <Toggle
              id="offer-meals"
              label="Offer meals at this event"
              hint={
                anySold
                  ? 'Attendees have already booked meals.'
                  : 'Attendees pick a package when they register. Meals are only sold with a ticket.'
              }
              checked={offered}
              disabled={anySold || pending}
              onChange={(on) =>
                on ? run(() => setMealsOffered(eventId, true), 'Four starting packages added. Set their prices.') : setConfirmOff(true)
              }
            />
            <AlertDialog open={confirmOff} onOpenChange={setConfirmOff}>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Remove all meal packages?</AlertDialogTitle>
                  <AlertDialogDescription>The packages and the meals they include are deleted. You can turn meals on again later.</AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Keep them</AlertDialogCancel>
                  <AlertDialogAction onClick={() => run(() => setMealsOffered(eventId, false), 'Meals removed.')}>Remove</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </section>

          {outside.length ? (
            <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
              <span>
                {outside.length} meal{outside.length === 1 ? '' : 's'} fall outside the event’s dates (
                {outside.map((s) => `${dayLabel(s.day)} ${MEAL_LABEL[s.meal].toLowerCase()}`).join(', ')}).
              </span>
              <Button variant="outline" size="sm" disabled={pending} onClick={() => run(() => removeSlots(eventId, outside.map((s) => s.id)), 'Removed.')}>
                Remove them
              </Button>
            </div>
          ) : null}

          {offered && pkg ? (
            <div className="grid gap-5 xl:grid-cols-[260px_minmax(0,1fr)]">
              <Section title="Packages" description="Pick one to set its meals and price.">
                <ul className="flex flex-col gap-2" aria-label="Packages">
                  {packages.map((p, i) => (
                    <li key={p.id} className="flex items-stretch gap-1">
                      <button
                        type="button"
                        onClick={() => setSelected(p.id)}
                        aria-pressed={p.id === pkg.id}
                        className={cn(
                          'flex min-h-12 flex-1 flex-col items-start justify-center rounded-md border px-3 py-2 text-left',
                          p.id === pkg.id ? 'border-neutral-900 ring-1 ring-neutral-900' : 'border-neutral-200 hover:bg-neutral-50',
                        )}
                      >
                        <span className="text-sm font-semibold">{p.name}</span>
                        <span className="text-[13px] text-neutral-500 tabular-nums">{formatMoney(p.price)}</span>
                      </button>
                      <span className="flex flex-col">
                        <MoveButton
                          label={`Move ${p.name} up`}
                          disabled={i === 0 || pending}
                          onClick={() => run(() => reorderPackages(eventId, swap(packages, i, i - 1)))}
                          icon="up"
                        />
                        <MoveButton
                          label={`Move ${p.name} down`}
                          disabled={i === packages.length - 1 || pending}
                          onClick={() => run(() => reorderPackages(eventId, swap(packages, i, i + 1)))}
                          icon="down"
                        />
                      </span>
                    </li>
                  ))}
                </ul>
                <Button
                  variant="outline"
                  disabled={pending}
                  onClick={() =>
                    start(async () => {
                      const r = await addPackage(eventId)
                      if (!r.ok) toast.error(r.error)
                      else setSelected(r.data.id)
                      router.refresh()
                    })
                  }
                >
                  <Plus className="size-4" aria-hidden /> Add package
                </Button>
              </Section>

              <PackageEditor key={pkg.id} eventId={eventId} pkg={pkg} days={days} slots={slots} pending={pending} run={run} />
            </div>
          ) : null}

          {offered ? (
            <Section title="Deadline" description="One deadline for meals, beds and the bus.">
              <AddOnsClose eventId={eventId} initial={closeDate} hint="After this, the kitchen numbers are final." />
              <p className="rounded-md bg-neutral-50 p-3 text-[13px] text-neutral-600">
                <span className="font-semibold text-neutral-900">Upgrades </span>
                Attendees can move to a bigger package until add-ons close. They pay the difference and upload a new proof. No refunds for
                moving down.
              </p>
            </Section>
          ) : null}
        </div>
      </div>
    </>
  )
}

function swap(list: { id: string }[], a: number, b: number) {
  const ids = list.map((p) => p.id)
  ;[ids[a], ids[b]] = [ids[b], ids[a]]
  return ids
}

function MoveButton({ label, disabled, onClick, icon }: { label: string; disabled: boolean; onClick: () => void; icon: 'up' | 'down' }) {
  const Icon = icon === 'up' ? ArrowUp : ArrowDown
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="flex size-6 items-center justify-center rounded text-neutral-500 hover:bg-neutral-100 disabled:opacity-30"
    >
      <Icon className="size-3.5" aria-hidden />
    </button>
  )
}

function PackageEditor({
  eventId,
  pkg,
  days,
  slots,
  pending,
  run,
}: {
  eventId: string
  pkg: Package
  days: string[]
  slots: Slot[]
  pending: boolean
  run: (fn: () => Promise<{ ok: boolean; error?: string }>, done?: string) => void
}) {
  const [name, setName] = useState(pkg.name)
  const [price, setPrice] = useState(String(pkg.price))
  const [error, setError] = useState<{ field?: string; text: string } | null>(null)
  const included = new Set(pkg.slotIds)
  const count = pkg.slotIds.length

  function save() {
    if (name === pkg.name && Number(price) === pkg.price) return
    run(async () => {
      const r = await updatePackage(eventId, pkg.id, { name, price })
      setError(r.ok ? null : { field: r.field, text: r.error })
      return { ok: true }
    })
  }

  return (
    <Section
      title={pkg.name}
      description={`${count} meal${count === 1 ? '' : 's'} included`}
      action={
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button variant="ghost" size="sm" className="text-red-700 hover:text-red-800" disabled={pending}>
              <Trash2 className="size-4" aria-hidden /> Delete
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Delete {pkg.name}?</AlertDialogTitle>
              <AlertDialogDescription>
                {pkg.sold ? 'Attendees have booked this package, so it can’t be deleted. Rename it instead.' : 'Attendees won’t be able to pick it.'}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              {pkg.sold ? null : (
                <AlertDialogAction onClick={() => run(() => deletePackage(eventId, pkg.id), 'Package deleted.')}>Delete</AlertDialogAction>
              )}
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      }
    >
      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_160px]">
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          Package name
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={save}
            aria-invalid={error?.field === 'name' || undefined}
          />
        </label>
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          Price
          <span className="relative">
            <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-sm text-neutral-500">P</span>
            <Input
              inputMode="decimal"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              onBlur={save}
              className="pl-7 tabular-nums"
              aria-invalid={error?.field === 'price' || undefined}
            />
          </span>
        </label>
      </div>
      {error ? (
        <p role="alert" className="text-sm text-red-700">
          {error.text}
        </p>
      ) : null}

      <div className="flex flex-col gap-2">
        <span className="text-sm font-medium">Meals included</span>
        <div className="overflow-x-auto">
          <table className="border-separate border-spacing-1 text-sm">
            <thead>
              <tr>
                <th scope="col" className="px-2 text-left text-xs font-medium text-neutral-500">
                  Meal
                </th>
                {days.map((d) => (
                  <th key={d} scope="col" className="min-w-16 px-2 text-center text-xs font-medium text-neutral-500">
                    {dayLabel(d)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {MEALS.map((meal) => (
                <tr key={meal}>
                  <th scope="row" className="pr-3 text-left font-medium">
                    {MEAL_LABEL[meal]}
                  </th>
                  {days.map((day) => {
                    const slot = slots.find((s) => s.day === day && s.meal === meal)
                    const label = `${MEAL_LABEL[meal]}, ${dayLabel(day)}`
                    if (!slot) {
                      return (
                        <td key={day}>
                          <button
                            type="button"
                            disabled={pending}
                            onClick={() => run(() => setSlot(eventId, day, meal, true))}
                            aria-label={`${label}: no meal served. Serve this meal`}
                            title="No meal served. Click to serve it."
                            className="flex h-9 w-full items-center justify-center rounded bg-neutral-100 text-neutral-300 hover:bg-neutral-200"
                          >
                            <Minus className="size-3.5" aria-hidden />
                          </button>
                        </td>
                      )
                    }
                    const on = included.has(slot.id)
                    return (
                      <td key={day}>
                        <button
                          type="button"
                          disabled={pending}
                          aria-pressed={on}
                          aria-label={label}
                          onClick={() => run(() => setPackageSlot(eventId, pkg.id, slot.id, !on))}
                          className={cn(
                            'flex h-9 w-full items-center justify-center rounded border',
                            on ? 'border-neutral-900 bg-neutral-900 text-white' : 'border-neutral-200 bg-white text-neutral-400 hover:bg-neutral-50',
                          )}
                        >
                          {on ? <Check className="size-4" aria-hidden /> : <Minus className="size-3.5" aria-hidden />}
                        </button>
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-[13px] text-neutral-500">
          Grey cells: no meal served (arrive for supper, leave after lunch). Click one to serve that meal. Stop serving a meal below: it
          comes out of every package.
        </p>
        <StopServing eventId={eventId} slots={slots} pending={pending} run={run} />
      </div>
    </Section>
  )
}

/** Remove a served meal from the event. Only offered when no package includes it. */
function StopServing({
  eventId,
  slots,
  pending,
  run,
}: {
  eventId: string
  slots: Slot[]
  pending: boolean
  run: (fn: () => Promise<{ ok: boolean; error?: string }>, done?: string) => void
}) {
  const [value, setValue] = useState('')
  if (!slots.length) return null
  return (
    <div className="flex flex-wrap items-center gap-2">
      <label htmlFor="stop-serving" className="sr-only">
        Meal to stop serving
      </label>
      <select
        id="stop-serving"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        className="h-9 rounded-md border border-neutral-200 bg-white px-2 text-sm"
      >
        <option value="">Choose a meal…</option>
        {slots.map((s) => (
          <option key={s.id} value={s.id}>
            {dayLabel(s.day)} · {MEAL_LABEL[s.meal]}
          </option>
        ))}
      </select>
      <Button
        variant="outline"
        size="sm"
        disabled={!value || pending}
        onClick={() => {
          const s = slots.find((x) => x.id === value)
          if (s) run(() => setSlot(eventId, s.day, s.meal, false), 'Meal removed from the event.')
          setValue('')
        }}
      >
        Stop serving
      </Button>
    </div>
  )
}
