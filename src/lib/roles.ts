import type { Database } from '@/types/supabase'

export type StaffRole = Database['public']['Enums']['staff_role']
export type EventPhase = Database['public']['Enums']['event_phase']

/** UI names differ from the database (CLAUDE.md rule 8): Volunteer = checkin. */
export const ROLE_LABEL: Record<StaffRole, string> = {
  super_admin: 'Super admin',
  organiser: 'Organiser',
  checkin: 'Volunteer',
}

export type PhaseFilter = 'open' | 'draft' | 'closed' | 'past'

export const PHASE_FILTER: Record<EventPhase, PhaseFilter> = {
  draft: 'draft',
  registration_open: 'open',
  registration_closed: 'closed',
  add_ons_closed: 'closed',
  event_day: 'closed',
  wrapped_up: 'past',
}

export const PHASE_FILTER_LABEL: Record<PhaseFilter, string> = {
  open: 'Open',
  draft: 'Draft',
  closed: 'Closed',
  past: 'Past',
}

/** Station codes on event_staff.stations. */
export function stationLabel(code: string, busNames: Record<string, string> = {}): string {
  if (code === 'gate') return 'Gate'
  if (code === 'meal') return 'Meals'
  if (code === 'board:*') return 'All buses'
  if (code.startsWith('board:')) return `${busNames[code.slice(6)] ?? 'Bus'} boarding`
  return code
}
