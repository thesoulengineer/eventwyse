import type { EventPhase } from '@/lib/roles'

export const PHASES: EventPhase[] = [
  'draft',
  'registration_open',
  'registration_closed',
  'add_ons_closed',
  'event_day',
  'wrapped_up',
]

export const PHASE_LABEL: Record<EventPhase, string> = {
  draft: 'Draft',
  registration_open: 'Registration open',
  registration_closed: 'Registration closed',
  add_ons_closed: 'Add-ons closed',
  event_day: 'Event day',
  wrapped_up: 'Wrapped up',
}

/** Overview phase-card button for moving forward from each phase (publishing is its own step). */
export const NEXT_ACTION: Partial<Record<EventPhase, string>> = {
  registration_open: 'Close registration',
  registration_closed: 'Close add-ons',
  add_ons_closed: 'Start event day',
  event_day: 'Wrap up',
}

export function nextPhase(p: EventPhase): EventPhase | null {
  const i = PHASES.indexOf(p)
  return i >= 0 && i < PHASES.length - 1 ? PHASES[i + 1] : null
}

export function previousPhase(p: EventPhase): EventPhase | null {
  const i = PHASES.indexOf(p)
  return i > 0 ? PHASES[i - 1] : null
}

/** Setup tables are editable until event day (the database's event_editable). */
export function isEditable(p: EventPhase): boolean {
  return PHASES.indexOf(p) < PHASES.indexOf('event_day')
}
