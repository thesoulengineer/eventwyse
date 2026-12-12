import Link from 'next/link'
import { Check } from 'lucide-react'
import { cn } from '@/lib/utils'

export const WIZARD_STEPS = [
  { n: 1, name: 'Basics & payment' },
  { n: 2, name: 'Registration form' },
  { n: 3, name: 'Catering', later: true },
  { n: 4, name: 'Stay & travel', later: true },
  { n: 5, name: 'Organisers & publish' },
] as const

/**
 * New-event stepper. Steps before the current one are complete; once the draft
 * exists every step is a link. Catering and Stay & travel arrive with add-ons (slice 4).
 */
export function WizardStepper({ current, eventId }: { current: number; eventId: string | null }) {
  return (
    <ol aria-label="New event steps" className="flex flex-col gap-1 max-lg:flex-row max-lg:flex-wrap">
      {WIZARD_STEPS.map((s) => {
        const done = s.n < current && !('later' in s)
        const here = s.n === current
        const body = (
          <>
            <span
              className={cn(
                'flex size-6 shrink-0 items-center justify-center rounded-full border text-xs font-semibold',
                here && 'border-neutral-900 bg-neutral-900 text-white',
                done && 'border-green-700 bg-green-700 text-white',
                !here && !done && 'border-neutral-300 bg-white text-neutral-600',
              )}
              aria-hidden
            >
              {done ? <Check className="size-3.5" /> : s.n}
            </span>
            <span className="flex flex-col">
              <span className={cn('text-sm', here ? 'font-semibold text-neutral-950' : 'font-medium text-neutral-700')}>{s.name}</span>
              {'later' in s ? <span className="text-xs text-neutral-500">Optional · coming soon</span> : null}
            </span>
            {done ? <span className="sr-only">(complete)</span> : null}
          </>
        )
        const cls = cn('flex min-h-10 items-center gap-2.5 rounded-md px-2.5 py-1.5', here && 'bg-white shadow-sm ring-1 ring-neutral-200')
        return (
          <li key={s.n}>
            {eventId && !here ? (
              <Link href={`/admin/events/${eventId}/setup/${s.n}`} className={cn(cls, 'no-underline hover:bg-neutral-100')}>
                {body}
              </Link>
            ) : (
              <div className={cls} aria-current={here ? 'step' : undefined}>
                {body}
              </div>
            )}
          </li>
        )
      })}
    </ol>
  )
}

/** Steps 3 and 4 are skipped until slice 4. */
export function nextStep(n: number) {
  return n === 2 ? 5 : n + 1
}
export function previousStep(n: number) {
  return n === 5 ? 2 : n - 1
}
