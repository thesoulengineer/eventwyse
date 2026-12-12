'use client'

import { cn } from '@/lib/utils'
import { formatClock } from '@/lib/scanning/labels'
import { scannerName } from '@/lib/scanning/device'
import type { EventCopy, ScanOutcome } from '@/lib/scanning/evaluate'
import { toneOf } from '@/lib/scanning/use-station'

type Copy = { title: string; body: string }

/** Headline and line for each result (05-event-day.md, "Scan results on screen"). */
export function resultCopy(out: ScanOutcome, mealName: string, copy: EventCopy | null): Copy {
  const name = out.full_name ?? 'This person'
  const time = out.first_scanned_at ? formatClock(out.first_scanned_at) : ''
  const pkg =
    Object.values(copy?.regs ?? {}).find((r) => r.reg_number === out.reg_number)?.meal_package ?? out.meal_marker ?? 'a different package'
  switch (out.result) {
    case 'valid':
      return { title: 'Welcome in', body: 'Confirmed ticket. Checked in now.' }
    case 'already_checked_in':
      return { title: 'Already checked in', body: `Checked in at ${time} on ${scannerName(out.first_scanner_id)}.` }
    case 'included':
      return { title: 'Enjoy your meal', body: `${mealName} is included. Marked as served.` }
    case 'already_served':
      return { title: 'Already served', body: `Served ${mealName.toLowerCase()} at ${time}.` }
    case 'boarded':
      return { title: `Seat ${out.seat ?? '?'} · welcome`, body: `${name} · marked on board` }
    case 'already_boarded':
      return { title: 'Already on board', body: `${name} · seat ${out.seat ?? '?'} · ${time}` }
    case 'not_paid':
      return { title: 'Not paid', body: 'Status: awaiting payment. Send to the help desk.' }
    case 'cancelled':
      return { title: 'Cancelled', body: 'This registration was cancelled. Send to the help desk.' }
    case 'not_found':
      return { title: 'No registration with this number', body: 'Check the number, or search by name.' }
    case 'not_in_package':
      return { title: 'Not in their package', body: `Their package is ${pkg}. Send them to the help desk to upgrade.` }
    case 'no_meals':
      return { title: 'No meal package', body: 'Send to the help desk.' }
    case 'wrong_bus':
      return { title: 'Wrong bus', body: `${name} is on ${out.bus ?? 'another bus'} · seat ${out.seat ?? '?'}` }
    case 'no_seat':
      return { title: 'No bus seat', body: 'Didn’t pay for transport. Call the organiser.' }
    default:
      return { title: 'Not allowed here', body: 'You aren’t set up for this station. Ask an organiser.' }
  }
}

const TONE = {
  ok: 'bg-[#15803D] text-white border-[#15803D]',
  already: 'bg-[#262626] text-white border-[#262626]',
  problem: 'bg-[#FEE2E2] text-red-900 border-red-200',
  warning: 'bg-[#FEF3C7] text-amber-900 border-amber-200',
}

/** The large result card shared by every station. */
export function ResultCard({ outcome, mealName = 'This meal', copy }: { outcome: ScanOutcome | null; mealName?: string; copy: EventCopy | null }) {
  if (!outcome)
    return (
      <div className="flex min-h-40 flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-neutral-300 bg-white p-6 text-center text-neutral-500">
        <span className="text-base font-medium">Ready to scan</span>
        <span className="text-[13px]">Each result shows the person’s name: check it against their badge.</span>
      </div>
    )
  const tone = toneOf(outcome.result)
  const { title, body } = resultCopy(outcome, mealName, copy)
  const reg = outcome.reg_number
  const seat = outcome.seat ?? (reg ? Object.values(copy?.regs ?? {}).find((r) => r.reg_number === reg)?.seat_number : null)
  const kicker = [reg, outcome.kind === 'board' && seat ? `seat ${seat}` : outcome.kind === 'meal' ? outcome.meal_marker : null]
    .filter(Boolean)
    .join(' · ')
  return (
    <div role="status" aria-live="polite" data-result={outcome.result} className={cn('flex min-h-40 flex-col gap-1.5 rounded-lg border p-6', TONE[tone])}>
      {kicker ? <span className="text-[13px] font-semibold tracking-wide uppercase opacity-80">{kicker}</span> : null}
      {outcome.full_name ? <span className="text-[28px] leading-tight font-bold tracking-tight">{outcome.full_name}</span> : null}
      <span className="text-lg font-semibold">{title}</span>
      <span className="text-[15px] opacity-90">{body}</span>
      {outcome.offline ? <span className="mt-1 text-xs opacity-75">Saved on this device · uploads when back online</span> : null}
    </div>
  )
}

/** Short coloured tag for "Last scans". */
export function ResultTag({ outcome }: { outcome: ScanOutcome }) {
  const label: Partial<Record<ScanOutcome['result'], string>> = {
    valid: 'In',
    already_checked_in: 'Already in',
    included: 'Served',
    already_served: 'Already served',
    boarded: 'On board',
    already_boarded: 'Already on',
    not_paid: 'Not paid',
    not_found: 'Not found',
    cancelled: 'Cancelled',
    not_in_package: 'Not in package',
    no_meals: 'No meals',
    wrong_bus: 'Wrong bus',
    no_seat: 'No seat',
  }
  const tone = toneOf(outcome.result)
  const cls = {
    ok: 'bg-green-100 text-green-800',
    already: 'bg-neutral-200 text-neutral-800',
    problem: 'bg-red-100 text-red-800',
    warning: 'bg-amber-100 text-amber-800',
  }[tone]
  return <span className={cn('rounded-full px-2 py-0.5 text-xs font-semibold', cls)}>{label[outcome.result] ?? outcome.result}</span>
}
