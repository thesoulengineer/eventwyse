'use client'

import { useEffect, useState, useTransition, type ReactNode } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Check, Clock, FileCheck2, Link2, MessageCircle } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { KpiTile } from '@/components/admin/kpi-tile'
import { PageHeader } from '@/components/admin/page-header'
import { formatAge, formatDateRange, formatRelative, formatWhen } from '@/lib/format'
import { NEXT_ACTION, PHASES, PHASE_LABEL, nextPhase, previousPhase } from '@/lib/phases'
import type { EventRow } from '@/lib/event-form'
import type { EventPhase } from '@/lib/roles'
import { cn } from '@/lib/utils'
import { changePhase } from '../actions'
import { sendRemindersNow } from './loop-actions'

export type Overview = {
  capacity: number
  counts: Partial<Record<string, number>>
  active: number
  deadlines_24h: number
  reminder_hours: number
  proofs_waiting: number
  oldest_proof: { reg_code: string; uploaded_at: string; registration_id: string } | null
  recent: { id: number; at: string; text: string }[]
}

const SITE = process.env.NEXT_PUBLIC_SITE_URL

export function OverviewView({
  event,
  overview: o,
  unpaidAddOns,
  isSuperAdmin,
}: {
  event: EventRow
  overview: Overview
  unpaidAddOns: number
  isSuperAdmin: boolean
}) {
  const router = useRouter()
  const [dialog, setDialog] = useState<{ to: EventPhase; back: boolean } | null>(null)
  const base = `/admin/events/${event.id}`
  const n = (s: string) => o.counts[s] ?? 0

  // Keep the numbers fresh: every minute and when the window gets focus.
  useEffect(() => {
    const refresh = () => router.refresh()
    const t = setInterval(refresh, 60_000)
    window.addEventListener('focus', refresh)
    return () => {
      clearInterval(t)
      window.removeEventListener('focus', refresh)
    }
  }, [router])

  // Read the origin at click time: the server render has no window.
  const linkFor = () => `${SITE ?? window.location.origin}/${event.slug}`
  const next = nextPhase(event.phase)
  const prev = previousPhase(event.phase)
  // Decision D9: anyone who manages the event can step back, except into draft (super admins only).
  const canGoBack = prev !== null && (isSuperAdmin || prev !== 'draft')

  const confirmed = n('confirmed')
  const popSubmitted = n('pop_submitted')
  const awaiting = n('awaiting_payment')
  const pendingApproval = n('pending_approval')
  const open = Math.max(0, o.capacity - o.active)
  const pct = (v: number) => `${o.capacity ? (v / o.capacity) * 100 : 0}%`

  const attention: ReactNode[] = []
  if (o.proofs_waiting)
    attention.push(
      <Attention
        key="pop"
        icon={<FileCheck2 className="size-4" aria-hidden />}
        title={`${o.proofs_waiting} proof${o.proofs_waiting === 1 ? '' : 's'} of payment to review`}
        sub={o.oldest_proof ? `Oldest: ${o.oldest_proof.reg_code}, waiting ${formatAge(o.oldest_proof.uploaded_at)}` : ''}
        action={<Link href={`${base}/review`}>Review</Link>}
      />,
    )
  if (o.deadlines_24h)
    attention.push(
      <Attention
        key="deadlines"
        icon={<Clock className="size-4" aria-hidden />}
        title={`${o.deadlines_24h} deadline${o.deadlines_24h === 1 ? '' : 's'} end in the next 24 hours`}
        sub={`They get an automatic reminder ${o.reminder_hours} hours before`}
        action={
          <span className="flex flex-wrap items-center gap-3">
            <SendRemindersButton eventId={event.id} />
            <Link href={`${base}/registrations?status=awaiting_payment&sort=deadline`}>View list</Link>
          </span>
        }
      />,
    )

  return (
    <>
      <PageHeader
        title={event.title}
        description={[formatDateRange(event.starts_at, event.ends_at), event.venue].filter(Boolean).join(' · ')}
        actions={
          event.phase === 'draft' ? (
            isSuperAdmin ? (
              <Button asChild className="h-10 px-3.5 text-sm">
                <Link href={`${base}/setup/1`}>Continue setup</Link>
              </Button>
            ) : null
          ) : (
            <>
              <Button
                type="button"
                variant="outline"
                className="h-10 px-3.5 text-sm"
                onClick={async () => {
                  const link = linkFor()
                  try {
                    await navigator.clipboard.writeText(link)
                    toast.success('Link copied')
                  } catch {
                    toast.error(`Couldn’t copy. The link is ${link}`)
                  }
                }}
              >
                <Link2 aria-hidden /> Copy registration link
              </Button>
              <Button
                type="button"
                variant="outline"
                className="h-10 px-3.5 text-sm"
                onClick={() =>
                  window.open(`https://wa.me/?text=${encodeURIComponent(`${event.title}: register at ${linkFor()}`)}`, '_blank', 'noopener')
                }
              >
                <MessageCircle aria-hidden /> Share on WhatsApp
              </Button>
            </>
          )
        }
      />

      <section aria-labelledby="phase-h" className="flex flex-col gap-4 rounded-lg border border-neutral-200 bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex flex-col gap-0.5">
            <h2 id="phase-h" className="text-[15px] font-semibold">
              Event phase
            </h2>
            <p className="max-w-2xl text-[13px] text-neutral-500">
              Each step is a deliberate switch.
              {event.phase === 'registration_open' || event.phase === 'draft'
                ? ` Closing registration keeps meal, bus and bed payments open${event.add_ons_close_at ? ` until ${formatWhen(event.add_ons_close_at)}` : ' until you close add-ons'}.`
                : ''}
              {event.phase === 'draft' && event.registration_opens_at ? ` Registration opens ${formatWhen(event.registration_opens_at)}.` : ''}
            </p>
          </div>
          {event.phase === 'draft' ? (
            isSuperAdmin ? (
              <Button asChild className="h-10 px-3.5 text-sm">
                <Link href={`${base}/setup/5`}>Publish…</Link>
              </Button>
            ) : null
          ) : next && NEXT_ACTION[event.phase] ? (
            <Button type="button" className="h-10 px-3.5 text-sm" onClick={() => setDialog({ to: next, back: false })}>
              {NEXT_ACTION[event.phase]}…
            </Button>
          ) : null}
        </div>
        <PhaseStepper event={event} />
        {canGoBack ? (
          <button
            type="button"
            className="self-start text-[13px] font-medium text-neutral-700 underline underline-offset-2 hover:text-neutral-950"
            onClick={() => setDialog({ to: prev!, back: true })}
          >
            Move back to {PHASE_LABEL[prev!]}…
          </button>
        ) : null}
      </section>

      <section aria-label="Registrations" className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <KpiTile label="Registered" value={o.active} sub={`of ${o.capacity} seats`} href={`${base}/registrations`} />
        <KpiTile
          label="Awaiting payment"
          value={awaiting}
          href={`${base}/registrations?status=awaiting_payment&sort=deadline`}
          sub={`${o.deadlines_24h} deadline${o.deadlines_24h === 1 ? '' : 's'} within 24h`}
        />
        <KpiTile
          label="PoP to review"
          value={o.proofs_waiting}
          sub={o.oldest_proof ? `Oldest waiting ${formatAge(o.oldest_proof.uploaded_at)}` : 'None waiting'}
          tone={o.proofs_waiting ? 'amber' : undefined}
          href={`${base}/review`}
        />
        <KpiTile label="Confirmed" value={confirmed} sub="Tickets issued" href={`${base}/registrations?status=confirmed`} />
        <KpiTile label="Expired" value={n('expired')} sub="Seats released" href={`${base}/registrations?status=expired`} />
      </section>

      <section aria-labelledby="seats-h" className="flex flex-col gap-3 rounded-lg border border-neutral-200 bg-white p-5">
        <div className="flex items-center justify-between">
          <h2 id="seats-h" className="text-[15px] font-semibold">
            Seats by status
          </h2>
          <span className="text-[13px] text-neutral-500">{open} open</span>
        </div>
        <div
          role="img"
          aria-label={`Seats by status: ${confirmed} confirmed, ${popSubmitted} PoP submitted, ${awaiting} awaiting payment${pendingApproval ? `, ${pendingApproval} pending approval` : ''}, ${open} open`}
          className="flex h-3 w-full overflow-hidden rounded-full bg-neutral-100"
        >
          {confirmed ? <div className="h-full bg-green-600" style={{ width: pct(confirmed) }} /> : null}
          {popSubmitted ? <div className="box-border h-full border-2 border-amber-500 bg-white" style={{ width: pct(popSubmitted) }} /> : null}
          {awaiting ? <div className="h-full bg-amber-400" style={{ width: pct(awaiting) }} /> : null}
          {pendingApproval ? <div className="h-full bg-blue-300" style={{ width: pct(pendingApproval) }} /> : null}
        </div>
        <div className="flex flex-wrap gap-x-5 gap-y-1 text-[13px] text-neutral-600">
          <Legend className="bg-green-600">Confirmed {confirmed}</Legend>
          <Legend className="border-2 border-amber-500 bg-white">PoP submitted {popSubmitted}</Legend>
          <Legend className="bg-amber-400">Awaiting payment {awaiting}</Legend>
          {pendingApproval ? <Legend className="bg-blue-300">Pending approval {pendingApproval}</Legend> : null}
          <Legend className="bg-neutral-200">Open {open}</Legend>
        </div>
      </section>

      <div className="grid gap-5 lg:grid-cols-2">
        <section aria-labelledby="attn-h" className="flex flex-col rounded-lg border border-neutral-200 bg-white">
          <h2 id="attn-h" className="border-b border-neutral-100 px-5 py-3 text-[15px] font-semibold">
            Needs attention
          </h2>
          {attention.length ? (
            <ul className="divide-y divide-neutral-100">{attention}</ul>
          ) : (
            <p className="flex items-center gap-2 px-5 py-4 text-[13px] text-neutral-600">
              <Check className="size-4 text-green-700" aria-hidden /> All clear. Nothing needs you right now.
            </p>
          )}
        </section>
        <section aria-labelledby="recent-h" className="flex flex-col rounded-lg border border-neutral-200 bg-white">
          <div className="flex items-center justify-between border-b border-neutral-100 px-5 py-3">
            <h2 id="recent-h" className="text-[15px] font-semibold">
              Recent activity
            </h2>
            {isSuperAdmin ? (
              <Link href={`/admin/audit?event=${event.id}&when=all`} className="text-[13px] font-medium">
                View all
              </Link>
            ) : null}
          </div>
          {o.recent.length ? (
            <ol className="divide-y divide-neutral-100">
              {o.recent.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-3 px-5 py-2.5 text-[13px]">
                  <span className="min-w-0">{r.text}</span>
                  <time dateTime={r.at} title={formatWhen(r.at)} className="shrink-0 text-neutral-500">
                    {formatRelative(r.at)}
                  </time>
                </li>
              ))}
            </ol>
          ) : (
            <p className="px-5 py-4 text-[13px] text-neutral-600">Nothing yet.</p>
          )}
        </section>
      </div>

      {dialog ? (
        <PhaseDialog
          event={event}
          to={dialog.to}
          back={dialog.back}
          awaiting={awaiting}
          unpaidAddOns={unpaidAddOns}
          onClose={() => setDialog(null)}
        />
      ) : null}
    </>
  )
}

function PhaseStepper({ event }: { event: EventRow }) {
  const here = PHASES.indexOf(event.phase)
  const sub: Record<EventPhase, string> = {
    draft: 'Set up',
    registration_open: event.registration_closes_at ? `Closes ${formatWhen(event.registration_closes_at)}` : 'Taking registrations',
    registration_closed: 'Meals, bus, beds still payable',
    add_ons_closed: 'Numbers final',
    event_day: 'Scanning, help desk',
    wrapped_up: 'Reports, archive',
  }
  return (
    <ol aria-label="Event phases" className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
      {PHASES.map((p, i) => (
        <li key={p} aria-current={i === here ? 'step' : undefined} className="flex flex-col gap-1">
          <span className="flex items-center gap-2">
            <span
              aria-hidden
              className={cn(
                'flex size-5 shrink-0 items-center justify-center rounded-full border text-[11px]',
                i < here && 'border-green-700 bg-green-700 text-white',
                i === here && 'border-neutral-900 bg-neutral-900 text-white',
                i > here && 'border-neutral-300 bg-white',
              )}
            >
              {i < here ? <Check className="size-3" /> : i === here ? '•' : ''}
            </span>
            <span className={cn('h-px flex-1', i < PHASES.length - 1 ? (i < here ? 'bg-green-700' : 'bg-neutral-200') : '')} />
          </span>
          <span className={cn('text-[13px]', i === here ? 'font-semibold' : 'font-medium text-neutral-700')}>
            {PHASE_LABEL[p]}
            {i < here ? <span className="sr-only"> (done)</span> : i === here ? <span className="sr-only"> (current)</span> : null}
          </span>
          <span className="text-xs text-neutral-500">{sub[p]}</span>
        </li>
      ))}
    </ol>
  )
}

function Legend({ className, children }: { className: string; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={cn('size-2.5 rounded-full', className)} aria-hidden />
      {children}
    </span>
  )
}

function Attention({ icon, title, sub, action }: { icon: ReactNode; title: string; sub: string; action: ReactNode }) {
  return (
    <li className="flex items-center gap-3 px-5 py-3">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-amber-50 text-amber-800">{icon}</span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-sm font-medium">{title}</span>
        {sub ? <span className="text-[13px] text-neutral-500">{sub}</span> : null}
      </span>
      <span className="text-[13px] font-medium">{action}</span>
    </li>
  )
}

// ---- phase change confirmation (board PhaseConfirm) ---------------------------------------------

function phaseCopy(event: EventRow, to: EventPhase, back: boolean, awaiting: number, unpaidAddOns: number) {
  const plural = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`
  if (back) {
    const bullets: Record<EventPhase, string[]> = {
      draft: ['The event page goes offline.', 'People already registered keep their registrations.', 'You publish it again from setup.'],
      registration_open: ['The event page takes new registrations again.'],
      registration_closed: [
        'Meal, bed and bus changes can be made again.',
        'Payments cancelled when add-ons closed stay cancelled.',
      ],
      add_ons_closed: ['Scanning stops.', 'Setup can be edited again.'],
      event_day: ['Scanning works again.'],
      wrapped_up: [],
    }
    return {
      title: `Move back to ${PHASE_LABEL[to]}?`,
      confirm: `Move back to ${PHASE_LABEL[to]}`,
      bullets: bullets[to],
      destructive: false,
    }
  }
  switch (to) {
    case 'registration_closed':
      return {
        title: 'Close registration?',
        confirm: 'Close registration',
        destructive: false,
        bullets: [
          'The event page stops taking new registrations.',
          awaiting
            ? `${plural(awaiting, 'person', 'people')} awaiting payment keep${awaiting === 1 ? 's' : ''} their hold${awaiting === 1 ? '' : 's'} until each deadline.`
            : 'No one is waiting to pay right now.',
          `Everyone can still pay for meals, beds and the bus until add-ons close${event.add_ons_close_at ? `, planned for ${formatWhen(event.add_ons_close_at)}` : ''}.`,
          'Proofs keep coming into the review queue.',
        ],
      }
    case 'add_ons_closed':
      return {
        title: 'Close add-ons?',
        confirm: 'Close add-ons',
        destructive: awaiting > 0 || unpaidAddOns > 0,
        bullets: [
          'Numbers become final: meals, beds and the bus can’t be changed.',
          'No more payments are taken.',
          awaiting || unpaidAddOns
            ? `Every unpaid payment is cancelled when you confirm: ${plural(awaiting, 'person', 'people')} who haven’t paid lose${awaiting === 1 ? 's' : ''} their hold, and ${plural(unpaidAddOns, 'unpaid add-on change lapses', 'unpaid add-on changes lapse')}.`
            : 'Every unpaid payment is cancelled when you confirm. There are none right now.',
          'Proofs already submitted can still be reviewed.',
        ],
      }
    case 'event_day':
      return {
        title: 'Start event day?',
        confirm: 'Start event day',
        destructive: false,
        bullets: ['Setup locks: only the help desk changes things now.', 'Scanners download the event and can start scanning.'],
      }
    case 'wrapped_up':
      return {
        title: 'Wrap up?',
        confirm: 'Wrap up',
        destructive: false,
        bullets: ['Scanning stops.', 'Reports become available.'],
      }
    default:
      return { title: `Move to ${PHASE_LABEL[to]}?`, confirm: 'Confirm', destructive: false, bullets: [] }
  }
}

function PhaseDialog({
  event,
  to,
  back,
  awaiting,
  unpaidAddOns,
  onClose,
}: {
  event: EventRow
  to: EventPhase
  back: boolean
  awaiting: number
  unpaidAddOns: number
  onClose: () => void
}) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [notify, setNotify] = useState(false)
  const c = phaseCopy(event, to, back, awaiting, unpaidAddOns)
  const canNotify = to !== 'draft' && event.phase !== 'draft'

  return (
    <AlertDialog open onOpenChange={(o) => !o && !pending && onClose()}>
      <AlertDialogContent className="max-w-[480px]">
        <AlertDialogHeader>
          <AlertDialogTitle>{c.title}</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="flex flex-col gap-3 text-sm text-neutral-700">
              <p>
                {event.title} moves {back ? 'back ' : ''}to <b>{PHASE_LABEL[to]}</b>.
              </p>
              {c.bullets.length ? (
                <ul className="flex list-disc flex-col gap-1.5 pl-5">
                  {c.bullets.map((b) => (
                    <li key={b} className={b.startsWith('Every unpaid') ? 'font-semibold text-neutral-950' : undefined}>
                      {b}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        {canNotify ? (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} />
            Tell attendees by email (the Phase change message)
          </label>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel autoFocus disabled={pending}>
            Not yet
          </AlertDialogCancel>
          <Button
            type="button"
            disabled={pending}
            className={c.destructive ? 'bg-red-700 text-white hover:bg-red-800' : undefined}
            onClick={() =>
              start(async () => {
                const r = await changePhase(event.id, to, canNotify && notify)
                if (!r.ok) return void toast.error(r.error)
                toast.success(`${event.title} is now in ${PHASE_LABEL[to]}.`)
                onClose()
                router.refresh()
              })
            }
          >
            {pending ? 'Saving…' : c.confirm}
          </Button>
        </AlertDialogFooter>
        <p className="text-xs text-neutral-500">
          {back
            ? 'Logged in the audit log.'
            : to === 'registration_closed'
              ? 'You can reopen registration from Overview. Logged in the audit log.'
              : 'You can move back one phase from Overview. Logged in the audit log.'}
        </p>
      </AlertDialogContent>
    </AlertDialog>
  )
}

function SendRemindersButton({ eventId }: { eventId: string }) {
  const [pending, start] = useTransition()
  return (
    <button
      type="button"
      className="text-[13px] font-medium underline-offset-4 hover:underline disabled:opacity-50"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const r = await sendRemindersNow(eventId)
          if (!r.ok) return void toast.error(r.error)
          toast.success(
            r.data.count
              ? `Reminder sent to ${r.data.count} ${r.data.count === 1 ? 'person' : 'people'}`
              : 'Everyone waiting has already had a reminder',
          )
        })
      }
    >
      {pending ? 'Sending…' : 'Send reminder now'}
    </button>
  )
}
