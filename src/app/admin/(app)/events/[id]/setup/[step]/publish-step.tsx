'use client'

import { useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { PageHeader } from '@/components/admin/page-header'
import { Pill } from '@/components/admin/pill'
import { WizardStepper } from '@/components/admin/wizard-stepper'
import { formatDate, formatMoney } from '@/lib/format'
import { toLocalDate } from '@/lib/datetime'
import type { EventRow } from '@/lib/event-form'
import { ROLE_LABEL, stationLabel, type StaffRole } from '@/lib/roles'
import { cn } from '@/lib/utils'
import { publishEvent, setAssigned } from '../../../actions'
import { Section } from '../../../basics-form'

export type StaffOption = {
  id: string
  name: string
  email: string
  role: StaffRole | null
  assigned: boolean
  stations: string[]
}

type Check = { label: string; detail: string; state: 'ok' | 'warn' | 'block' | 'later'; fix?: string }

export type AddOnCounts = { packages: number; options: number; buses: number }

export function PublishStep({
  event,
  staff,
  questionCount,
  addOns,
}: {
  event: EventRow
  staff: StaffOption[]
  questionCount: number
  addOns: AddOnCounts
}) {
  const router = useRouter()
  const [people, setPeople] = useState(staff)
  const [when, setWhen] = useState<'now' | 'date'>(event.registration_opens_at ? 'date' : 'now')
  const [date, setDate] = useState(toLocalDate(event.registration_opens_at))
  const [dateError, setDateError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const base = `/admin/events/${event.id}`
  const isDraft = event.phase === 'draft'

  const paid = Number(event.price) > 0
  const bankMissing = paid && (!event.bank_name?.trim() || !event.bank_account?.trim())
  const closesLate = Boolean(event.registration_closes_at && new Date(event.registration_closes_at) >= new Date(event.starts_at))
  const organisers = people.filter((p) => p.assigned && p.role === 'organiser').length

  const checks: Check[] = [
    bankMissing
      ? { label: 'Basics and payment', detail: 'Paid events need a bank name and account number.', state: 'block', fix: `${base}/setup/1` }
      : closesLate
        ? { label: 'Basics and payment', detail: 'Registration must close before the event starts.', state: 'block', fix: `${base}/setup/1` }
        : {
            label: 'Basics and payment',
            detail: `Dates, capacity ${event.capacity}${paid ? `, price ${formatMoney(event.price)} and bank details` : ', free event'} set.`,
            state: 'ok',
          },
    {
      label: 'Registration form',
      detail: questionCount ? `6 standard + ${questionCount} event question${questionCount === 1 ? '' : 's'}.` : '6 standard questions only.',
      state: 'ok',
    },
    {
      label: 'Catering',
      detail: addOns.packages ? `${addOns.packages} meal package${addOns.packages === 1 ? '' : 's'}.` : 'No meals offered.',
      state: 'ok',
    },
    event.transport_enabled && !addOns.buses
      ? { label: 'Stay & travel', detail: 'Transport is on but there are no buses yet.', state: 'warn', fix: `${base}/setup/4` }
      : {
          label: 'Stay & travel',
          detail:
            [
              addOns.options ? `${addOns.options} bed option${addOns.options === 1 ? '' : 's'}` : 'No accommodation',
              event.transport_enabled ? `${addOns.buses} bus${addOns.buses === 1 ? '' : 'es'}` : 'no transport',
            ].join(', ') + '.',
          state: 'ok',
        },
    { label: 'Sabbath pause', detail: 'Comes in a later version.', state: 'later' },
    { label: 'Messages', detail: 'Standard messages are used. Editing them comes later.', state: 'later' },
    organisers
      ? { label: 'Organisers', detail: `${organisers} organiser${organisers === 1 ? '' : 's'} assigned.`, state: 'ok' }
      : { label: 'Organisers', detail: 'No organiser assigned. You can run it on your own.', state: 'warn' },
  ]
  const blocked = checks.some((c) => c.state === 'block')

  function toggle(p: StaffOption, on: boolean) {
    setPeople((ps) => ps.map((x) => (x.id === p.id ? { ...x, assigned: on } : x)))
    start(async () => {
      const r = await setAssigned(event.id, p.id, on)
      if (!r.ok) {
        toast.error(r.error)
        setPeople((ps) => ps.map((x) => (x.id === p.id ? { ...x, assigned: !on } : x)))
      }
    })
  }

  function publish() {
    if (when === 'date') {
      if (!date) return setDateError('Choose the date registration opens.')
      if (date <= toLocalDate(new Date().toISOString())) return setDateError('Choose a date after today, or open it now.')
      if (date >= toLocalDate(event.starts_at)) return setDateError('Registration must open before the event starts.')
    }
    setDateError(null)
    start(async () => {
      const r = await publishEvent(event.id, when === 'date' ? date : null)
      if (!r.ok) return void toast.error(r.error)
      toast.success(r.data.scheduled ? `${event.title} opens on ${formatDate(`${date}T12:00:00+02:00`)}.` : `${event.title} is live. Share the link.`)
      router.push(base)
    })
  }

  const label = when === 'date' && date ? `Publish (opens ${formatDate(`${date}T12:00:00+02:00`)})` : 'Publish and open registration'

  return (
    <>
      <PageHeader
        title="Organisers & publish"
        description="Step 5 of 5 · check, then open registration"
        actions={
          <Button asChild variant="outline" className="h-10 px-3.5 text-sm">
            <Link href={`${base}/setup/4`}>← Back</Link>
          </Button>
        }
      />
      <div className="grid gap-5 lg:grid-cols-[240px_minmax(0,1fr)]">
        <WizardStepper current={5} eventId={event.id} />
        <div className="grid min-w-0 items-start gap-5 min-[1100px]:grid-cols-2">
          <div className="flex flex-col gap-5">
            <Section
              title="Who runs this event"
              action={
                <Link href="/admin/people" className="text-[13px] font-medium">
                  Invite someone
                </Link>
              }
            >
              {people.length === 0 ? (
                <p className="text-[13px] text-neutral-600">No organisers or volunteers yet. Invite someone from Organisers.</p>
              ) : (
                <ul className="flex flex-col divide-y divide-neutral-100">
                  {people.map((p) => (
                    <li key={p.id}>
                      <label className="flex cursor-pointer items-center gap-3 py-2.5">
                        <Checkbox checked={p.assigned} onCheckedChange={(v) => toggle(p, v === true)} disabled={pending} />
                        <span className="flex min-w-0 flex-1 flex-col">
                          <span className="truncate text-sm font-medium">{p.name}</span>
                          <span className="truncate text-xs text-neutral-500">{p.email}</span>
                        </span>
                        <Pill tone="neutral">
                          {p.role ? ROLE_LABEL[p.role] : 'Staff'}
                          {p.role === 'checkin' && p.assigned && p.stations.length ? ` · ${p.stations.map((s) => stationLabel(s)).join(', ')}` : ''}
                        </Pill>
                      </label>
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-[13px] text-neutral-500">Super admins see every event already. Set volunteers’ stations on Organisers.</p>
            </Section>

            {isDraft ? (
              <Section title="When registration opens">
                <RadioGroup value={when} onValueChange={(v) => setWhen(v as 'now' | 'date')} className="gap-3">
                  <label className="flex items-center gap-2.5 text-sm">
                    <RadioGroupItem value="now" /> Now, when I publish
                  </label>
                  <div className="flex flex-wrap items-center gap-2.5 text-sm">
                    <label className="flex items-center gap-2.5">
                      <RadioGroupItem value="date" /> On a date:
                    </label>
                    <label htmlFor="opens-on" className="sr-only">
                      Date registration opens
                    </label>
                    <Input
                      id="opens-on"
                      type="date"
                      className="w-44"
                      value={date}
                      onChange={(e) => {
                        setDate(e.target.value)
                        setWhen('date')
                      }}
                      aria-invalid={!!dateError}
                    />
                  </div>
                  {dateError ? (
                    <p role="alert" className="text-[13px] text-red-700">
                      {dateError}
                    </p>
                  ) : when === 'date' ? (
                    <p className="text-[13px] text-neutral-500">It opens at midnight, Gaborone time. The event stays a draft until then.</p>
                  ) : null}
                </RadioGroup>
              </Section>
            ) : null}
          </div>

          <Section title="Ready to publish?">
            <ul className="flex flex-col divide-y divide-neutral-100">
              {checks.map((c) => (
                <li key={c.label} className="flex items-start gap-3 py-2.5">
                  <span
                    aria-hidden
                    className={cn(
                      'mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full text-xs font-bold',
                      c.state === 'ok' && 'bg-green-100 text-green-800',
                      (c.state === 'warn' || c.state === 'block') && 'bg-amber-100 text-amber-800',
                      c.state === 'later' && 'bg-neutral-100 text-neutral-500',
                    )}
                  >
                    {c.state === 'ok' ? '✓' : c.state === 'later' ? '–' : '!'}
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="text-sm font-medium">
                      {c.label}
                      <span className="sr-only">
                        {c.state === 'ok' ? ' (ready)' : c.state === 'block' ? ' (needs fixing)' : c.state === 'warn' ? ' (check)' : ' (later)'}
                      </span>
                    </span>
                    <span className="text-[13px] text-neutral-500">{c.detail}</span>
                  </span>
                  {c.fix ? (
                    <Link href={c.fix} className="text-[13px] font-medium">
                      Fix
                    </Link>
                  ) : null}
                </li>
              ))}
            </ul>
            {isDraft ? (
              <>
                <Button type="button" className="h-10 w-full text-sm" disabled={blocked || pending} onClick={publish}>
                  {pending ? 'Publishing…' : label}
                </Button>
                <span className="text-[13px] text-neutral-500">
                  You can still edit most things after publishing. Price changes only apply to new registrations.
                </span>
              </>
            ) : (
              <>
                <p className="text-sm">This event is published.</p>
                <Button asChild className="h-10 w-full text-sm">
                  <Link href={base}>Go to overview</Link>
                </Button>
              </>
            )}
          </Section>
        </div>
      </div>
    </>
  )
}
