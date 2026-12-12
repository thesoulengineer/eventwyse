'use client'

import { useState, useTransition, type ReactNode } from 'react'
import Link from 'next/link'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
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
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Pill, type PillTone } from '@/components/admin/pill'
import { StatusBadge } from '@/components/admin/status-badge'
import { formatDate, formatMoney, formatWhen } from '@/lib/format'
import { ageOn, type LineItem, type PaymentKind, type RegistrationStatus } from '@/lib/registrations'
import { COMMON_VARIABLES } from '@/lib/messages'
import { cn } from '@/lib/utils'
import type { Json } from '@/types/supabase'
import { addNote, answerFileUrl, cancelRegistration, messageAttendee, resendTicket } from '../../loop-actions'

export type HistoryItem = { key: string; at: string; text: string; tone: 'green' | 'red' | 'amber' | 'dark' | 'neutral' }

type Proof = { id: string; url: string | null; isPdf: boolean; status: string; reason: string | null; uploadedAt: string }
type Payment = {
  id: string
  kind: PaymentKind
  reference: string
  amount: number
  lines: LineItem[]
  status: string
  method: string | null
  dueAt: string | null
  acceptedAt: string | null
  proofs: Proof[]
}

export type AttendeeData = {
  eventId: string
  eventTitle: string
  eventStartsAt: string
  id: string
  ref: string
  name: string
  status: RegistrationStatus
  createdAt: string
  confirmedAt: string | null
  whatsapp: string
  dateOfBirth: string
  gender: string
  homeChurch: string | null
  guardianName: string | null
  guardianPhone: string | null
  walkIn: boolean
  email: string | null
  accountSince: string | null
  accountEvents: number | null
  mealPackage: string | null
  mealMarker: string | null
  wantsBus: boolean
  accommodation: string | null
  bed: string | null
  seat: { seat: number; name: string; plate: string | null; departs_at: string | null; pickup_point: string | null } | null
  answers: { label: string; type: string; value: Json }[]
  payments: Payment[]
  checkedIn: boolean
  history: HistoryItem[]
}

const PAYMENT_STATUS: Record<string, { label: string; tone: PillTone }> = {
  awaiting_payment: { label: 'Awaiting payment', tone: 'amberBorder' },
  pop_submitted: { label: 'PoP submitted', tone: 'amber' },
  accepted: { label: 'Accepted', tone: 'green' },
  expired: { label: 'Expired', tone: 'muted' },
  cancelled: { label: 'Cancelled', tone: 'muted' },
}
const PROOF_STATUS: Record<string, { label: string; tone: PillTone }> = {
  submitted: { label: 'Waiting', tone: 'amber' },
  accepted: { label: 'Accepted', tone: 'green' },
  rejected: { label: 'Rejected', tone: 'red' },
}
const DOT: Record<HistoryItem['tone'], string> = {
  green: 'bg-green-700 border-green-700',
  red: 'bg-red-600 border-red-600',
  amber: 'bg-amber-500 border-amber-500',
  dark: 'bg-neutral-900 border-neutral-900',
  neutral: 'bg-white border-neutral-300',
}

function Card({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col rounded-lg border border-neutral-200 bg-white">
      <div className="flex flex-col gap-0.5 px-4 pt-4 pb-1">
        <h2 className="text-[15px] font-semibold">{title}</h2>
        {description ? <p className="text-[13px] text-neutral-500">{description}</p> : null}
      </div>
      <div className="flex flex-col gap-3 px-4 pt-3 pb-4">{children}</div>
    </section>
  )
}

function Fields({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2">
      {items.map(([k, v]) => (
        <div key={k}>
          <dt className="text-xs text-neutral-500">{k}</dt>
          <dd className="mt-0.5 font-medium break-words">{v}</dd>
        </div>
      ))}
    </dl>
  )
}

function answerText(type: string, value: Json): string {
  if (value === null || value === undefined) return '—'
  if (Array.isArray(value)) return value.join(', ')
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  if (type === 'date' && typeof value === 'string') return formatDate(`${value}T12:00:00`)
  return String(value)
}

function kindTitle(kind: PaymentKind) {
  return { registration: 'Ticket', meals: 'Meal upgrade', bus: 'Bus', accommodation: 'Accommodation upgrade' }[kind]
}

export function AttendeeView({ data: d }: { data: AttendeeData }) {
  const [pending, start] = useTransition()
  const [messaging, setMessaging] = useState(false)
  const [note, setNote] = useState('')
  const [noteError, setNoteError] = useState<string | null>(null)
  const active = !['cancelled', 'expired'].includes(d.status)
  const age = ageOn(d.dateOfBirth, new Date(d.eventStartsAt))

  return (
    <>
      <nav aria-label="Breadcrumb" className="text-[13px] text-neutral-500">
        <Link href={`/admin/events/${d.eventId}/registrations`} className="text-neutral-600">
          Registrations
        </Link>{' '}
        / {d.ref}
      </nav>
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="flex flex-wrap items-center gap-2.5 text-[22px] font-semibold tracking-tight">
            {d.name} <StatusBadge status={d.status} />
            {d.walkIn ? <Pill tone="muted">Walk-in</Pill> : null}
          </h1>
          <p className="text-sm text-neutral-500">
            {d.ref} · registered {formatDate(d.createdAt)}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {d.status === 'confirmed' && d.email ? (
            <Button
              variant="outline"
              className="h-10 px-3.5 text-sm"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  const r = await resendTicket(d.eventId, d.id)
                  if (r.ok) toast.success('Ticket sent again')
                  else toast.error(r.error)
                })
              }
            >
              Resend ticket
            </Button>
          ) : null}
          {d.email ? (
            <Button variant="outline" className="h-10 px-3.5 text-sm" onClick={() => setMessaging(true)}>
              Message
            </Button>
          ) : null}
          {active ? (
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button variant="outline" className="h-10 border-red-200 px-3.5 text-sm text-red-800" disabled={pending}>
                  Cancel registration
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Cancel {d.name}’s registration?</AlertDialogTitle>
                  <AlertDialogDescription>
                    Their seat is released and they’re told by email. Payments already made aren’t refunded automatically.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Keep it</AlertDialogCancel>
                  <AlertDialogAction
                    className="bg-red-700 hover:bg-red-800"
                    onClick={() =>
                      start(async () => {
                        const r = await cancelRegistration(d.eventId, d.id)
                        if (r.ok) toast.success(`${d.name}’s registration is cancelled`)
                        else toast.error(r.error)
                      })
                    }
                  >
                    Cancel registration
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          ) : null}
        </div>
      </header>

      <div className="flex flex-wrap items-start gap-4">
        <div className="flex min-w-0 flex-[2_1_440px] flex-col gap-4">
          <Card title="Details" description="From step 1 of their registration.">
            <Fields
              items={[
                ['Email', d.email ?? (d.walkIn ? 'None (walk-in)' : '—')],
                ['WhatsApp', d.whatsapp],
                ['Date of birth', `${formatDate(`${d.dateOfBirth}T12:00:00`)} · ${age}`],
                ['Gender', d.gender === 'female' ? 'Female' : 'Male'],
                ['Home church', d.homeChurch ?? '—'],
                [
                  'Account',
                  d.accountSince
                    ? `Since ${new Intl.DateTimeFormat('en-GB', { month: 'short', year: 'numeric', timeZone: 'Africa/Gaborone' }).format(new Date(d.accountSince))} · ${d.accountEvents} event${d.accountEvents === 1 ? '' : 's'}`
                    : '—',
                ],
                ...(d.guardianName
                  ? ([['Parent or guardian', `${d.guardianName}${d.guardianPhone ? ` · ${d.guardianPhone}` : ''}`]] as [string, ReactNode][])
                  : []),
              ]}
            />
          </Card>

          <Card title="Answers" description="This event’s questions.">
            {d.answers.length ? (
              <Fields
                items={d.answers.map((a) => [
                  a.label,
                  a.type === 'file' && typeof a.value === 'string' ? <FileLink key={a.label} path={a.value} /> : answerText(a.type, a.value),
                ])}
              />
            ) : (
              <p className="text-sm text-neutral-500">No answers.</p>
            )}
          </Card>

          <Card title="Add-ons">
            <Fields
              items={[
                ['Meal package', d.mealPackage ? `${d.mealPackage}${d.mealMarker ? ` · ${d.mealMarker}` : ''}` : '—'],
                ['Bus', d.wantsBus ? 'Yes · return' : 'No'],
                ['Accommodation', d.accommodation ?? '—'],
                ['Bed', d.bed ?? (d.accommodation ? 'Not assigned yet' : '—')],
              ]}
            />
          </Card>

          <div className="flex flex-wrap items-start gap-4">
            <div className="min-w-0 flex-[1_1_300px]">
              <Card
                title="Payment"
                description={d.confirmedAt ? `Confirmed ${formatDate(d.confirmedAt)}` : d.payments.length ? undefined : 'Nothing to pay.'}
              >
                {d.payments.map((p) => (
                  <div key={p.id} className="flex flex-col gap-2 border-t border-neutral-100 pt-3 first:border-t-0 first:pt-0" data-testid="payment-block">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[13px] font-medium">
                        {p.reference} <span className="font-sans font-normal text-neutral-500">· {kindTitle(p.kind)}</span>
                      </span>
                      <Pill tone={PAYMENT_STATUS[p.status]?.tone ?? 'neutral'}>{PAYMENT_STATUS[p.status]?.label ?? p.status}</Pill>
                    </div>
                    <p className="text-[13px] text-neutral-600">
                      {formatMoney(p.amount)}
                      {p.lines.length > 1 ? ` = ${p.lines.map((l) => `${l.label} ${formatMoney(l.amount)}`).join(' + ')}` : ''}
                      {p.method ? ` · ${p.method === 'bank_transfer' ? 'bank transfer' : 'help desk'}` : ''}
                      {p.acceptedAt ? ` · accepted ${formatWhen(p.acceptedAt)}` : ''}
                      {p.dueAt && p.status === 'awaiting_payment' ? ` · due ${formatWhen(p.dueAt)}` : ''}
                    </p>
                    {p.proofs.map((pr, i) => (
                      <div key={pr.id} className="flex items-center gap-3">
                        {pr.url ? (
                          <a href={pr.url} target="_blank" rel="noreferrer" className="flex h-14 w-11 flex-none items-center justify-center overflow-hidden rounded border border-neutral-200 bg-neutral-50 text-[10px] text-neutral-500">
                            {pr.isPdf ? (
                              'PDF'
                            ) : (
                              // eslint-disable-next-line @next/next/no-img-element -- signed storage URL
                              <img src={pr.url} alt={`Proof #${p.proofs.length - i}`} className="size-full object-cover" />
                            )}
                          </a>
                        ) : (
                          <span className="flex h-14 w-11 flex-none items-center justify-center rounded border border-dashed border-neutral-300 text-[10px] text-neutral-500">
                            —
                          </span>
                        )}
                        <span className="flex flex-1 flex-col gap-0.5">
                          <span className="font-medium">Proof #{p.proofs.length - i}</span>
                          <span className="text-xs text-neutral-500">
                            {formatWhen(pr.uploadedAt)}
                            {pr.reason ? ` · ${pr.reason}` : ''}
                          </span>
                        </span>
                        <Pill tone={PROOF_STATUS[pr.status]?.tone ?? 'neutral'}>{PROOF_STATUS[pr.status]?.label ?? pr.status}</Pill>
                      </div>
                    ))}
                  </div>
                ))}
              </Card>
            </div>
            <div className="min-w-0 flex-[1_1_220px]">
              <Card title="Transport" description={d.seat ? `${d.seat.name}${d.seat.departs_at ? ` · departs ${formatWhen(d.seat.departs_at)}` : ''}` : undefined}>
                {d.seat ? (
                  <Fields items={[['Seat', String(d.seat.seat)], ['Pickup', d.seat.pickup_point ?? '—']]} />
                ) : (
                  <p className="text-sm text-neutral-500">{d.wantsBus ? 'No seat chosen yet' : 'Not on the bus'}</p>
                )}
              </Card>
            </div>
          </div>
        </div>

        <aside className="flex min-w-0 flex-[1_1_260px] flex-col gap-4">
          <section className="rounded-lg border border-neutral-200 bg-white p-4">
            <h2 className="mb-3 text-[15px] font-semibold">History</h2>
            <ol className="flex flex-col gap-3.5" aria-label="History">
              {!d.checkedIn ? (
                <li className="flex gap-3">
                  <span className="mt-1.5 size-2.5 flex-none rounded-full border-2 border-neutral-300 bg-white" />
                  <span className="flex flex-col gap-0.5">
                    <span className="font-medium text-neutral-500">Checked in</span>
                    <span className="text-xs text-neutral-500">Not yet</span>
                  </span>
                </li>
              ) : null}
              {d.history.map((h) => (
                <li key={h.key} className="flex gap-3">
                  <span className={cn('mt-1.5 size-2.5 flex-none rounded-full border-2', DOT[h.tone])} />
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="font-medium break-words">{h.text}</span>
                    <span className="text-xs text-neutral-500">{formatWhen(h.at)}</span>
                  </span>
                </li>
              ))}
            </ol>
          </section>
          <form
            className="flex flex-col gap-2 rounded-lg border border-neutral-200 bg-white p-4"
            onSubmit={(e) => {
              e.preventDefault()
              start(async () => {
                const r = await addNote(d.eventId, d.id, note)
                if (!r.ok) return setNoteError(r.error)
                setNote('')
                setNoteError(null)
                toast.success('Note saved')
              })
            }}
          >
            <label htmlFor="note" className="text-[15px] font-semibold">
              Internal note
            </label>
            <Textarea
              id="note"
              rows={3}
              maxLength={2000}
              placeholder="Only organisers see this"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              aria-invalid={!!noteError}
            />
            {noteError ? <p className="text-[13px] text-red-700">{noteError}</p> : null}
            <Button type="submit" variant="outline" className="h-10 self-end px-3.5 text-sm" disabled={pending}>
              Save note
            </Button>
          </form>
        </aside>
      </div>

      {messaging ? <MessageDialog data={d} onClose={() => setMessaging(false)} /> : null}
    </>
  )
}

function FileLink({ path }: { path: string }) {
  const [pending, start] = useTransition()
  return (
    <button
      type="button"
      className="font-medium underline"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const r = await answerFileUrl(path)
          if (r.ok) window.open(r.data.url, '_blank', 'noopener')
          else toast.error(r.error)
        })
      }
    >
      Open file
    </button>
  )
}

function MessageDialog({ data: d, onClose }: { data: AttendeeData; onClose: () => void }) {
  const [subject, setSubject] = useState('')
  const [body, setBody] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  return (
    <Dialog open onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent className="max-w-[520px]">
        <DialogHeader>
          <DialogTitle>Message {d.name}</DialogTitle>
          <DialogDescription>Sent by email to {d.email}.</DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            start(async () => {
              const r = await messageAttendee(d.eventId, d.id, subject, body)
              if (!r.ok) return setError(r.error)
              toast.success('Message sent')
              onClose()
            })
          }}
        >
          <div className="flex flex-col gap-1">
            <label htmlFor="msg-subject" className="text-[13px] font-medium">
              Subject
            </label>
            <Input id="msg-subject" maxLength={200} value={subject} onChange={(e) => setSubject(e.target.value)} />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="msg-body" className="text-[13px] font-medium">
              Message
            </label>
            <Textarea id="msg-body" rows={6} maxLength={5000} value={body} onChange={(e) => setBody(e.target.value)} />
            <p className="text-xs text-neutral-500">
              You can use {COMMON_VARIABLES.filter((v) => ['first_name', 'event', 'reg_number', 'link'].includes(v)).map((v) => `{${v}}`).join(' ')}.
            </p>
          </div>
          {error ? <p className="text-[13px] text-red-700">{error}</p> : null}
          <DialogFooter>
            <Button type="button" variant="outline" className="h-9 px-3.5 text-sm" onClick={onClose} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" className="h-9 px-3.5 text-sm" disabled={pending}>
              {pending ? 'Sending…' : 'Send'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
