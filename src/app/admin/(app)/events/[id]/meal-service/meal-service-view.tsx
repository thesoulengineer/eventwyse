'use client'

import { useState } from 'react'
import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { PageHeader } from '@/components/admin/page-header'
import { ConnectionPill, DeviceNameDialog } from '@/components/scan/scan-controls'
import { StationPanel } from '@/components/scan/station-panel'
import { MealTabs } from '@/components/scan/meal-tabs'
import { currentMealSlot } from '@/lib/scanning/evaluate'
import { useStation } from '@/lib/scanning/use-station'

/** MealScan: each ticket can be served once per meal. */
export function MealServiceView({ eventId, phase }: { eventId: string; phase: string }) {
  const [picked, setPicked] = useState<string | null>(null)
  const [opened] = useState(() => new Date())
  const base = useStation({ eventId, kind: 'meal' })
  const slots = base.copy?.mealSlots ?? []
  const slot = slots.find((s) => s.id === picked) ?? currentMealSlot(slots, opened)
  const station = { ...base, submit: (t: string) => base.submit(t, slot?.id ?? null) }
  return (
    <>
      <PageHeader
        title="Meal service"
        description="Works offline · each ticket can be served once per meal."
        actions={
          <>
            <ConnectionPill station={base} />
            <Link href={`/admin/events/${eventId}/catering`} className="flex h-8 items-center gap-1 text-[13px] font-medium underline">
              <ArrowLeft className="size-3.5" aria-hidden /> Back to catering
            </Link>
          </>
        }
      />
      <DeviceNameDialog station={base} />
      {phase !== 'event_day' ? (
        <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-900">
          {phase === 'wrapped_up' ? 'This event is wrapped up: scanning has stopped.' : 'Scanning starts when the event is in event day mode.'}
        </p>
      ) : null}
      <div className="flex max-w-[720px] flex-col gap-4">
        <MealTabs slots={slots} value={slot?.id ?? null} onChange={setPicked} />
        <StationPanel station={station} slot={slot} scanLabel="Scan a ticket or badge" recent />
      </div>
    </>
  )
}
