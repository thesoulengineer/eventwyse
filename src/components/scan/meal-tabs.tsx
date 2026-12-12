'use client'

import { cn } from '@/lib/utils'
import type { MealSlot } from '@/lib/scanning/evaluate'
import { slotLabel } from '@/lib/scanning/labels'

/** One tab per meal of the event ("Fri supper", "Sat breakfast", …). */
export function MealTabs({ slots, value, onChange }: { slots: MealSlot[]; value: string | null; onChange: (id: string) => void }) {
  if (slots.length === 0) return <p className="text-neutral-500">This event has no meals set up.</p>
  return (
    <div role="tablist" aria-label="Meal" className="flex flex-wrap gap-1.5">
      {slots.map((s) => (
        <button
          key={s.id}
          type="button"
          role="tab"
          aria-selected={s.id === value}
          onClick={() => onChange(s.id)}
          className={cn(
            'h-8 rounded-md border px-3 text-[13px] font-medium',
            s.id === value ? 'border-neutral-900 bg-neutral-900 text-white' : 'border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-50',
          )}
        >
          {slotLabel(s)}
        </button>
      ))}
    </div>
  )
}
