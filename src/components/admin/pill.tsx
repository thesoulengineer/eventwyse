import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import type { EventPhase } from '@/lib/roles'
import { PHASE_FILTER, PHASE_FILTER_LABEL } from '@/lib/roles'

const TONES = {
  neutral: 'bg-neutral-100 text-neutral-700 border-neutral-100',
  muted: 'bg-neutral-100 text-neutral-600 border-neutral-200',
  dark: 'bg-neutral-900 text-white border-neutral-900',
  green: 'bg-green-100 text-green-800 border-green-100',
  amber: 'bg-amber-100 text-amber-800 border-amber-100',
  amberBorder: 'bg-amber-100 text-amber-800 border-amber-200',
  red: 'bg-red-100 text-red-800 border-red-100',
  blue: 'bg-blue-100 text-blue-900 border-blue-200',
  draft: 'bg-white text-neutral-700 border-dashed border-neutral-400',
} as const

export type PillTone = keyof typeof TONES

/** Small rounded status label (the boards' badges). */
export function Pill({ tone = 'neutral', children, className }: { tone?: PillTone; children: ReactNode; className?: string }) {
  return (
    <span className={cn('inline-flex items-center whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium', TONES[tone], className)}>
      {children}
    </span>
  )
}

const PHASE_TONE = { open: 'blue', draft: 'draft', closed: 'amberBorder', past: 'muted' } as const

export function PhaseBadge({ phase }: { phase: EventPhase }) {
  const f = PHASE_FILTER[phase]
  return <Pill tone={PHASE_TONE[f]}>{PHASE_FILTER_LABEL[f]}</Pill>
}
