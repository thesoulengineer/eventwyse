'use client'

import { useState, useTransition, type ReactNode } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Copy, Minus, Plus } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Checkbox } from '@/components/ui/checkbox'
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
import { SeatLegend, SeatPlan, type SeatState } from '@/components/admin/seat-plan'
import { BUS_PRESETS, busPreset, type BusPreset } from '@/lib/add-ons'
import { cn } from '@/lib/utils'
import { deleteBus, saveBus } from '../../add-on-actions'

export type BusValues = {
  name: string
  plate: string
  rows: number
  seats_left: number
  seats_right: number
  departs_at: string
  pickup_point: string
  conductor_name: string
  conductor_phone: string
}

export function BusForm({
  eventId,
  busId,
  initial,
  held,
  taken,
  passengers,
}: {
  eventId: string
  busId: string | null
  initial: BusValues
  held: number[]
  taken: number[]
  passengers: number
}) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [v, setV] = useState(initial)
  const [preset, setPreset] = useState<BusPreset>(busPreset(initial.rows, initial.seats_left, initial.seats_right))
  const [holds, setHolds] = useState<number[]>(held)
  const [invite, setInvite] = useState(!busId)
  const [email, setEmail] = useState('')
  const [error, setError] = useState<{ field?: string; text: string } | null>(null)
  const [invited, setInvited] = useState<{ message: string; link?: string } | null>(null)

  const total = v.rows * (v.seats_left + v.seats_right)
  const takenSet = new Set(taken)
  const states: Record<number, SeatState> = {}
  for (const n of holds) if (n <= total) states[n] = 'held'
  for (const n of taken) states[n] = 'taken'
  const heldCount = holds.filter((n) => n <= total && !takenSet.has(n)).length
  const base = `/admin/events/${eventId}/transport`

  function set<K extends keyof BusValues>(k: K, value: BusValues[K]) {
    setV((x) => ({ ...x, [k]: value }))
  }
  function pick(p: BusPreset) {
    setPreset(p)
    if (p !== 'custom') {
      const t = BUS_PRESETS[p]
      setV((x) => ({ ...x, rows: t.rows, seats_left: t.left, seats_right: t.right }))
    }
    setHolds([])
  }
  function step(k: 'rows' | 'seats_left' | 'seats_right', d: number) {
    const [min, max] = k === 'rows' ? [4, 20] : [1, 3]
    setV((x) => ({ ...x, [k]: Math.min(max, Math.max(min, x[k] + d)) }))
    setHolds([])
  }

  function submit() {
    start(async () => {
      const r = await saveBus(eventId, busId, { ...v, held: holds, invite, conductor_email: email })
      if (!r.ok) {
        setError({ field: r.field, text: r.error })
        return
      }
      setError(null)
      toast.success(busId ? 'Bus saved.' : `${v.name} added.`)
      if (r.data.inviteLink || (r.data.inviteMessage && !r.data.inviteMessage.startsWith('Invite sent'))) {
        setInvited({ message: r.data.inviteMessage!, link: r.data.inviteLink })
        if (!busId) router.replace(`${base}/buses/${r.data.id}`)
        router.refresh()
        return
      }
      if (r.data.inviteMessage) toast.success(r.data.inviteMessage)
      router.push(base)
      router.refresh()
    })
  }

  return (
    <>
      <nav aria-label="Breadcrumb" className="text-sm text-neutral-500">
        <Link href={base}>Transport</Link> / <span aria-current="page">{busId ? initial.name : 'Add bus'}</span>
      </nav>
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-[22px] font-semibold tracking-tight">{busId ? `Edit ${initial.name}` : 'Add a bus'}</h1>
          <p className="text-sm text-neutral-500">Pick a typical layout, then adjust.</p>
        </div>
        <div className="flex gap-2">
          {busId ? (
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button variant="ghost" className="h-10 text-red-700 hover:text-red-800" disabled={pending}>
                  Delete bus
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Delete {initial.name}?</AlertDialogTitle>
                  <AlertDialogDescription>
                    {passengers
                      ? `${passengers} ${passengers === 1 ? 'person has a seat' : 'people have seats'} on this bus. Move or unassign everyone on this bus first.`
                      : 'Its held seats go too.'}
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  {passengers ? null : (
                    <AlertDialogAction
                      onClick={() =>
                        start(async () => {
                          const r = await deleteBus(eventId, busId)
                          if (!r.ok) return void toast.error(r.error)
                          toast.success('Bus deleted.')
                          router.push(base)
                        })
                      }
                    >
                      Delete
                    </AlertDialogAction>
                  )}
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          ) : null}
          <Button asChild variant="outline" className="h-10 px-3.5 text-sm">
            <Link href={base}>Cancel</Link>
          </Button>
          <Button className="h-10 px-3.5 text-sm" onClick={submit} disabled={pending}>
            {busId ? 'Save bus' : 'Add bus'}
          </Button>
        </div>
      </header>

      {error ? (
        <p role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          {error.text}
        </p>
      ) : null}
      {invited ? (
        <div role="status" className="flex flex-col gap-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          <span>{invited.message}</span>
          {invited.link ? (
            <span className="flex items-center gap-2">
              <Input readOnly value={invited.link} aria-label="Invite link" className="bg-white font-mono text-xs" />
              <Button
                variant="outline"
                size="sm"
                onClick={() => navigator.clipboard.writeText(invited.link!).then(() => toast.success('Link copied.'))}
              >
                <Copy className="size-4" aria-hidden /> Copy
              </Button>
            </span>
          ) : null}
        </div>
      ) : null}

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(320px,420px)]">
        <div className="flex min-w-0 flex-col gap-5">
          <Card title="Bus" description="Shows on tickets and the manifest.">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Name" error={error?.field === 'name'}>
                <Input value={v.name} onChange={(e) => set('name', e.target.value)} />
              </Field>
              <Field label="Registration plate">
                <Input value={v.plate} onChange={(e) => set('plate', e.target.value)} placeholder="B 123 ABC" />
              </Field>
            </div>
          </Card>

          <Card title="Layout" description="Start from a typical bus. You can change it after.">
            {passengers ? (
              <p className="text-[13px] text-amber-800">
                People already have seats. A change that removes their seat is refused: move them first.
              </p>
            ) : null}
            <div role="radiogroup" aria-label="Bus layout" className="grid gap-2 sm:grid-cols-3">
              {(['commuter', 'coach', 'custom'] as const).map((p) => {
                const t = p === 'custom' ? null : BUS_PRESETS[p]
                return (
                  <button
                    key={p}
                    type="button"
                    role="radio"
                    aria-checked={preset === p}
                    onClick={() => pick(p)}
                    className={cn(
                      'flex flex-col items-start gap-0.5 rounded-md border px-3 py-2.5 text-left',
                      preset === p ? 'border-neutral-900 ring-1 ring-neutral-900' : 'border-neutral-200 hover:bg-neutral-50',
                    )}
                  >
                    <span className="text-sm font-semibold">{t ? t.label : 'Custom'}</span>
                    <span className="text-[13px] text-neutral-500">
                      {t ? `${t.rows * (t.left + t.right)} seats · ${t.left}+${t.right} · ${t.rows} rows` : 'Set rows and seats yourself'}
                    </span>
                  </button>
                )
              })}
            </div>
            {preset === 'custom' ? (
              <div className="grid gap-3 sm:grid-cols-3">
                <Stepper label="Rows" value={v.rows} onStep={(d) => step('rows', d)} min={4} max={20} />
                <Stepper label="Seats left of aisle" value={v.seats_left} onStep={(d) => step('seats_left', d)} min={1} max={3} />
                <Stepper label="Seats right of aisle" value={v.seats_right} onStep={(d) => step('seats_right', d)} min={1} max={3} />
              </div>
            ) : null}
          </Card>

          <Card title="Trip" description="Attendees see this on their ticket.">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Departs">
                <Input type="datetime-local" value={v.departs_at} onChange={(e) => set('departs_at', e.target.value)} />
              </Field>
              <Field label="Pickup point">
                <Input value={v.pickup_point} onChange={(e) => set('pickup_point', e.target.value)} placeholder="Main Mall, Gaborone" />
              </Field>
              <Field label="Conductor" hint="Takes the roll call and boards attendees.">
                <Input value={v.conductor_name} onChange={(e) => set('conductor_name', e.target.value)} />
              </Field>
              <Field label="Conductor phone" hint="Shown to attendees on this bus.">
                <Input value={v.conductor_phone} onChange={(e) => set('conductor_phone', e.target.value)} placeholder="+267 7" inputMode="tel" />
              </Field>
            </div>
            <label className="flex items-start gap-2.5 text-sm">
              <Checkbox checked={invite} onCheckedChange={(c) => setInvite(c === true)} className="mt-0.5" />
              <span className="flex flex-col">
                <span className="font-medium">Invite the conductor as a volunteer for this bus only</span>
                <span className="text-[13px] text-neutral-500">They get the {v.name || 'bus'} roll call on their phone and nothing else.</span>
              </span>
            </label>
            {invite ? (
              <Field label="Conductor email" error={error?.field === 'conductor_email'}>
                <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" className="sm:max-w-sm" />
              </Field>
            ) : null}
          </Card>
        </div>

        <section className="flex flex-col gap-3 self-start rounded-lg border border-neutral-200 bg-white p-5" aria-label="Seat plan">
          <div className="flex flex-col gap-0.5">
            <h2 className="text-[15px] font-semibold">Seat plan</h2>
            <p className="text-[13px] text-neutral-500">
              {total} seats · {v.seats_left}+{v.seats_right} · {v.rows} rows
            </p>
            <p className="text-[13px] text-neutral-500">Tap seats to hold them for leaders ({heldCount} held).</p>
          </div>
          <SeatPlan
            label={`${v.name || 'Bus'} seat plan`}
            rows={v.rows}
            left={v.seats_left}
            right={v.seats_right}
            states={states}
            onSeat={(n) => setHolds((h) => (h.includes(n) ? h.filter((x) => x !== n) : [...h, n]))}
            enabled={(n) => !takenSet.has(n)}
          />
          <SeatLegend />
        </section>
      </div>
    </>
  )
}

function Card({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-4 rounded-lg border border-neutral-200 bg-white p-5" aria-label={title}>
      <div className="flex flex-col gap-0.5">
        <h2 className="text-[15px] font-semibold">{title}</h2>
        <p className="text-[13px] text-neutral-500">{description}</p>
      </div>
      {children}
    </section>
  )
}

function Field({ label, hint, error, children }: { label: string; hint?: string; error?: boolean; children: ReactNode }) {
  return (
    <label className={cn('flex flex-col gap-1.5 text-sm font-medium', error && '[&_input]:border-red-600')}>
      {label}
      {children}
      {hint ? <span className="text-[13px] font-normal text-neutral-500">{hint}</span> : null}
    </label>
  )
}

function Stepper({ label, value, onStep, min, max }: { label: string; value: number; onStep: (d: number) => void; min: number; max: number }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm font-medium" id={`${label}-l`}>
        {label}
      </span>
      <div className="flex items-center gap-2" role="group" aria-labelledby={`${label}-l`}>
        <Button type="button" variant="outline" size="icon" aria-label={`Fewer ${label.toLowerCase()}`} disabled={value <= min} onClick={() => onStep(-1)}>
          <Minus className="size-4" aria-hidden />
        </Button>
        <span className="w-8 text-center font-semibold tabular-nums" aria-live="polite">
          {value}
        </span>
        <Button type="button" variant="outline" size="icon" aria-label={`More ${label.toLowerCase()}`} disabled={value >= max} onClick={() => onStep(1)}>
          <Plus className="size-4" aria-hidden />
        </Button>
      </div>
    </div>
  )
}
