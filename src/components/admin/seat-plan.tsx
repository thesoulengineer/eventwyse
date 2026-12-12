'use client'

import { seatRows } from '@/lib/add-ons'
import { cn } from '@/lib/utils'

export type SeatState = 'free' | 'held' | 'taken' | 'mine'

/**
 * A bus drawn vertically: front at the top, driver at the front right
 * (right-hand drive), row numbers in the aisle. Seats number left to right,
 * front to back. `onSeat` makes seats buttons; `enabled` limits which.
 */
export function SeatPlan({
  rows,
  left,
  right,
  states,
  selected,
  onSeat,
  enabled,
  label,
}: {
  rows: number
  left: number
  right: number
  states: Record<number, SeatState>
  selected?: number | null
  onSeat?: (n: number) => void
  enabled?: (n: number, state: SeatState) => boolean
  label: string
}) {
  const plan = seatRows(rows, left, right)

  function seat(n: number) {
    const state = states[n] ?? 'free'
    const isSelected = selected === n
    const can = onSeat && (enabled ? enabled(n, state) : true)
    const desc =
      state === 'held' ? `Seat ${n}, held for leaders` : state === 'taken' || state === 'mine' ? `Seat ${n}, taken` : `Seat ${n}`
    const cls = cn(
      'flex size-8 items-center justify-center rounded-md border text-[11px] font-semibold tabular-nums',
      state === 'free' && 'border-neutral-300 bg-white text-neutral-700',
      state === 'held' && 'border-dashed border-neutral-900 bg-white text-neutral-900',
      (state === 'taken' || state === 'mine') && 'border-neutral-300 bg-neutral-300 text-neutral-600',
      isSelected && 'border-neutral-900 bg-neutral-900 text-white',
      can && 'hover:border-neutral-900',
    )
    if (!onSeat) {
      return (
        <span key={n} className={cls} role="img" aria-label={desc}>
          {n}
        </span>
      )
    }
    return (
      <button
        key={n}
        type="button"
        className={cn(cls, !can && 'cursor-not-allowed opacity-60')}
        disabled={!can}
        aria-label={desc}
        aria-pressed={state === 'held' || isSelected}
        onClick={() => onSeat(n)}
      >
        {n}
      </button>
    )
  }

  return (
    <div className="flex flex-col items-center gap-2" role="group" aria-label={label}>
      <span className="text-xs font-medium text-neutral-500">↑ Front</span>
      <div className="flex flex-col gap-1.5 rounded-[18px] border-2 border-neutral-300 bg-neutral-50 p-3">
        <div className="mb-1 flex justify-end">
          <span className="flex h-8 items-center rounded-md bg-neutral-800 px-2.5 text-[11px] font-semibold text-white" role="img" aria-label="Driver">
            Driver
          </span>
        </div>
        {plan.map((row, r) => (
          <div key={r} className="flex items-center gap-1.5">
            <div className="flex gap-1.5">{row.left.map(seat)}</div>
            <span className="w-6 text-center text-[10px] text-neutral-400" aria-hidden>
              {r + 1}
            </span>
            <div className="flex gap-1.5">{row.right.map(seat)}</div>
          </div>
        ))}
      </div>
      <span className="text-xs font-medium text-neutral-500">Back</span>
    </div>
  )
}

export function SeatLegend() {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-neutral-600" aria-label="Legend">
      <li className="flex items-center gap-1.5">
        <span className="size-3.5 rounded border border-neutral-300 bg-white" aria-hidden /> Seat
      </li>
      <li className="flex items-center gap-1.5">
        <span className="size-3.5 rounded border border-dashed border-neutral-900 bg-white" aria-hidden /> Held for leaders
      </li>
      <li className="flex items-center gap-1.5">
        <span className="size-3.5 rounded border border-neutral-300 bg-neutral-300" aria-hidden /> Taken
      </li>
      <li className="flex items-center gap-1.5">
        <span className="size-3.5 rounded bg-neutral-800" aria-hidden /> Driver (right-hand drive)
      </li>
    </ul>
  )
}
