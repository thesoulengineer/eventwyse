'use client'

import { useEffect, useState } from 'react'
import { busCounts, gateCounts, mealCounts, type MealSlot } from '@/lib/scanning/evaluate'
import { formatClock, mealName } from '@/lib/scanning/labels'
import type { Station } from '@/lib/scanning/use-station'
import { CountBar, FindByName, ScanBox, StaleCopyNote } from './scan-controls'
import { ResultCard, ResultTag } from './result-card'

/** Count, scan box, result card, "Find by name" and (optionally) the last scans. */
export function StationPanel({
  station,
  slot,
  scanLabel,
  camera = false,
  recent = false,
  findLabel,
  extra,
}: {
  station: Station
  slot?: MealSlot | null
  scanLabel?: string
  camera?: boolean
  recent?: boolean
  findLabel?: string
  extra?: React.ReactNode
}) {
  const [dialog, setDialog] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(t)
  }, [])
  const kind = station.copy?.bus ? 'board' : slot ? 'meal' : 'gate'
  const copy = station.copy

  let count: React.ReactNode = null
  if (copy && kind === 'gate') {
    const c = gateCounts(copy)
    count = <CountBar count={c.checkedIn} total={c.confirmed} label="checked in" />
  } else if (copy && kind === 'meal' && slot) {
    const c = mealCounts(copy, slot.id)
    count = <CountBar count={c.served} total={c.headcount} label="served" />
  } else if (copy && kind === 'board') {
    const c = busCounts(copy)
    count = <CountBar count={c.onBoard} total={c.passengers} label="on board" />
  }

  return (
    <div className="flex flex-col gap-4">
      {count}
      <ScanBox station={station} label={scanLabel} camera={camera} paused={dialog} />
      <ResultCard outcome={station.last} copy={copy} mealName={mealName(slot)} />
      <StaleCopyNote station={station} now={now} />
      <div className="flex flex-wrap items-center gap-2">
        <FindByName station={station} trigger={findLabel} onOpenChange={setDialog} />
        {extra}
      </div>
      {recent && station.recent.length ? (
        <section aria-labelledby="last-scans" className="flex flex-col gap-1 rounded-lg border border-neutral-200 bg-white p-4">
          <h2 id="last-scans" className="font-semibold">
            Last scans
          </h2>
          <ul className="flex flex-col">
            {station.recent.map((r) => (
              <li key={r.scan_id} className="flex items-center justify-between gap-3 border-t border-neutral-100 py-2 first:border-0">
                <span className="flex flex-col">
                  <span className="font-medium">{r.full_name ?? 'Unknown code'}</span>
                  <span className="text-xs text-neutral-500">
                    {[r.reg_number, formatClock(r.scanned_at)].filter(Boolean).join(' · ')}
                  </span>
                </span>
                <ResultTag outcome={r} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  )
}
